package com.vinylla.tv.web

import android.util.Log
import org.json.JSONObject
import java.io.OutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder

/**
 * 手机配对：电视上起一个极小 HTTP 服务，手机浏览器扫码打开，
 * 填服务端地址 / token / 默认音质，点保存就写进电视本地（加密），电视页面立刻刷新。
 *
 * 只用 ServerSocket 手写 HTTP/1.1，不引第三方节点服务；页面本身是内嵌字符串。
 */
class PairingServer(
    private val config: ConfigStore,
    private val api: ApiClient,
    private val onSaved: () -> Unit
) {

    @Volatile
    private var server: ServerSocket? = null

    @Volatile
    private var running = false

    @Volatile
    var port: Int = 0
        private set

    fun start(): Int {
        if (running) return port
        var bound: ServerSocket? = null
        for (p in PORT_FROM until PORT_FROM + 20) {
            try {
                bound = ServerSocket(p)
                port = p
                break
            } catch (t: Throwable) {
                // 端口被占，试下一个
            }
        }
        val s = bound ?: run {
            Log.w(TAG, "配对服务起不来：没有可用端口")
            return 0
        }
        server = s
        running = true
        Thread({ acceptLoop(s) }, "pair-accept").apply { isDaemon = true }.start()
        Log.i(TAG, "配对服务已启动，端口 $port")
        return port
    }

    fun stop() {
        running = false
        try {
            server?.close()
        } catch (t: Throwable) {
            // ignore
        }
        server = null
        Log.i(TAG, "配对服务已停止")
    }

    private fun acceptLoop(s: ServerSocket) {
        while (running) {
            val client = try {
                s.accept()
            } catch (t: Throwable) {
                break
            }
            Thread({ handle(client) }, "pair-conn").apply { isDaemon = true }.start()
        }
    }

    private fun handle(client: Socket) {
        client.use { c ->
            try {
                c.soTimeout = 8000
                val input = c.getInputStream().bufferedReader(Charsets.UTF_8)
                val requestLine = input.readLine() ?: return
                val head = requestLine.split(' ')
                if (head.size < 2) return
                val method = head[0].uppercase()
                val target = head[1]

                var contentLength = 0
                while (true) {
                    val line = input.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.lowercase().startsWith("content-length:")) {
                        contentLength = line.substringAfter(':').trim().toIntOrNull() ?: 0
                    }
                }
                val body = readBody(input, contentLength)

                val path = target.substringBefore('?')
                val query = if (target.contains('?')) target.substringAfter('?') else ""

                when {
                    method == "GET" && path == "/" -> html(c.getOutputStream(), 200, formPage(query))
                    method == "POST" && path == "/save" -> html(c.getOutputStream(), 200, save(body))
                    method == "GET" && path == "/test" -> json(c.getOutputStream(), 200, test(query))
                    method == "GET" && path == "/health" -> json(
                        c.getOutputStream(), 200, JSONObject().put("ok", true).put("service", "vinylla-pair")
                    )
                    else -> html(c.getOutputStream(), 404, "<html><body style='font:16px sans-serif'>404</body></html>")
                }
            } catch (t: Throwable) {
                Log.w(TAG, "配对请求失败: ${t.javaClass.simpleName}")
            }
        }
    }

    private fun readBody(input: java.io.BufferedReader, len: Int): String {
        if (len <= 0) return ""
        val buf = CharArray(len)
        var read = 0
        while (read < len) {
            val n = input.read(buf, read, len - read)
            if (n <= 0) break
            read += n
        }
        return String(buf, 0, read)
    }

    private fun parseForm(body: String): Map<String, String> =
        body.split('&').mapNotNull { pair ->
            if (pair.isBlank() || !pair.contains('=')) null
            else URLDecoder.decode(pair.substringBefore('='), "UTF-8") to
                URLDecoder.decode(pair.substringAfter('='), "UTF-8")
        }.toMap()

    private fun parseQuery(q: String): Map<String, String> = parseForm(q)

    private fun save(body: String): String {
        val form = parseForm(body)
        val server = form["server"]?.trim().orEmpty()
        if (server.isBlank()) {
            return resultPage(false, "服务端地址不能为空")
        }
        config.server = server
        config.token = form["token"]?.trim()
        config.quality = form["quality"]?.trim()?.takeIf { it.isNotBlank() } ?: "320"
        Log.i(TAG, "手机已保存配置 server=$server quality=${config.quality} token=${if (config.token.isNullOrBlank()) "无" else "已设置"}")
        onSaved()
        return resultPage(true, "已保存到电视：$server")
    }

    private fun test(query: String): JSONObject {
        val q = parseQuery(query)
        val server = q["server"]?.trim().orEmpty()
        val token = q["token"]?.trim()
        if (server.isBlank()) return JSONObject().put("ok", false).put("msg", "先填服务端地址")
        return api.health(server, token?.takeIf { it.isNotBlank() })
    }

    private fun formPage(query: String): String {
        val current = config.server ?: parseQuery(query)["server"].orEmpty()
        val quality = config.quality
        fun selected(v: String) = if (v == quality) " selected" else ""
        val addr = "http://${lanIp()}:$port"
        return """
<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>黑胶TV · 手机配对</title>
<style>
body{margin:0;padding:20px;font:16px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#F9F9FF;color:#121C2D}
h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 18px;color:#5A6478;font-size:14px}
label{display:block;font-size:14px;color:#5A6478;margin:14px 0 6px}
input,select{width:100%;box-sizing:border-box;padding:12px;border-radius:12px;border:1px solid #DFE8FF;background:#fff;font-size:16px}
button{width:100%;box-sizing:border-box;margin-top:18px;padding:14px;border:0;border-radius:12px;background:#5B6BFF;color:#fff;font-size:17px}
button.ghost{background:#EEF0FF;color:#121C2D}
#msg{margin-top:14px;font-size:14px;color:#5A6478;white-space:pre-wrap}
</style></head><body>
<h1>黑胶TV · 手机配对</h1>
<p class="sub">电视地址 ${addr}</p>
<form method="POST" action="/save">
  <label>服务端地址</label>
  <input name="server" value="${esc(current)}" placeholder="http://192.168.31.56:18090">
  <label>访问 token（可留空）</label>
  <input name="token" placeholder="留空则只用 app secret">
  <label>默认音质</label>
  <select name="quality">
    <option value="128"${selected("128")}>128k</option>
    <option value="320"${selected("320")}>320k</option>
    <option value="flac"${selected("flac")}>无损</option>
  </select>
  <button type="button" class="ghost" id="test">测试连接</button>
  <button type="submit">保存到电视</button>
  <div id="msg"></div>
</form>
<script>
document.getElementById('test').onclick = function(){
  var f = document.forms[0];
  var msg = document.getElementById('msg');
  msg.textContent = '正在测试…';
  fetch('/test?server=' + encodeURIComponent(f.server.value) + '&token=' + encodeURIComponent(f.token.value))
    .then(function(r){ return r.json(); })
    .then(function(j){ msg.textContent = (j.ok ? '连接正常' : '连接失败') + '\n' + JSON.stringify(j); })
    .catch(function(e){ msg.textContent = '测试失败: ' + e; });
};
</script>
</body></html>
""".trimIndent()
    }

    private fun resultPage(ok: Boolean, text: String): String = """
<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>黑胶TV</title>
<style>body{margin:0;padding:28px;font:18px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#F9F9FF;color:#121C2D}
.b{background:${if (ok) "#EEF0FF" else "#FFE8E8"};border-radius:16px;padding:20px}a{color:#5B6BFF}</style></head>
<body><div class="b">${if (ok) "✅" else "⚠️"} ${esc(text)}</div>
<p><a href="/">返回修改</a></p>
<p style="color:#5A6478;font-size:14px">回到电视即可看到已更新。此页面可直接关闭。</p></body></html>
""".trimIndent()

    private fun html(out: OutputStream, code: Int, body: String) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val head = "HTTP/1.1 $code OK\r\n" +
            "Content-Type: text/html; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Cache-Control: no-store\r\nConnection: close\r\n\r\n"
        out.write(head.toByteArray(Charsets.UTF_8))
        out.write(bytes)
        out.flush()
    }

    private fun json(out: OutputStream, code: Int, obj: JSONObject) {
        val bytes = obj.toString().toByteArray(Charsets.UTF_8)
        val head = "HTTP/1.1 $code OK\r\n" +
            "Content-Type: application/json; charset=utf-8\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Cache-Control: no-store\r\nConnection: close\r\n\r\n"
        out.write(head.toByteArray(Charsets.UTF_8))
        out.write(bytes)
        out.flush()
    }

    /** 电视在局域网里的 IPv4：避开回环和 p2p 接口 */
    fun lanIp(): String {
        try {
            for (nic in NetworkInterface.getNetworkInterfaces()) {
                if (!nic.isUp || nic.isLoopback) continue
                val name = nic.name.lowercase()
                if (name.startsWith("p2p") || name.startsWith("dummy")) continue
                for (addr in nic.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("169.254.")) continue
                        return ip
                    }
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "取本机 IP 失败: ${t.javaClass.simpleName}")
        }
        return "127.0.0.1"
    }

    private fun esc(s: String) = s
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;")

    companion object {
        private const val TAG = "VinyllaPair"
        private const val PORT_FROM = 18080
    }
}
