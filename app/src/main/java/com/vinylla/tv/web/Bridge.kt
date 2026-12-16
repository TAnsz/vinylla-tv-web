package com.vinylla.tv.web

import android.util.Log
import android.webkit.JavascriptInterface
import androidx.media3.common.Player
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONObject

/**
 * JS bridge 的**原生半边**。注入名是 `NativeRaw`，页面侧 `js/native-bridge.js`
 * 把它包装成契约里的 `window.Native`（带 Promise）。
 *
 * 责任边界：这一层只做 IO —— 发请求、读写配置、控播放、开关配对服务。
 * 任何业务判断（哪首歌能播、要不要降级、该显示什么）都不在这里。
 */
class Bridge(
    private val activity: MainActivity,
    private val config: ConfigStore,
    private val api: ApiClient,
    private val pairing: PairingServer
) {

    /** 跨页状态落盘的降级通道（file:// 下 sessionStorage 若不共享，就改走这里） */
    private val kv: android.content.SharedPreferences by lazy {
        activity.getSharedPreferences("vinylla_kv", android.content.Context.MODE_PRIVATE)
    }

    @JavascriptInterface
    fun kvSet(key: String, value: String) {
        kv.edit().putString(key, value).apply()
        Log.i(TAG, "kv-set key=$key len=${value.length}")
    }

    /** 命中与否必须打出来：判断 file:// 下会话状态是否真丢，全靠这行 */
    @JavascriptInterface
    fun kvGet(key: String): String {
        val v = kv.getString(key, null)
        Log.i(TAG, "kv-get key=$key hit=${v != null} len=${v?.length ?: 0}")
        return v ?: ""
    }

    // ---------------- HTTP 代理 ----------------

    /** 异步请求：完成后回调 `window.__nativeResolve(id, jsonText)` */
    @JavascriptInterface
    fun _api(id: String, path: String, paramsJson: String) {
        val params = try {
            if (paramsJson.isBlank()) null else JSONObject(paramsJson)
        } catch (t: Throwable) {
            null
        }
        val text = api.call(path, params)
        resolve(id, text)
    }

    // ---------------- 配置 ----------------

    /** 同步返回；**不含 token** */
    @JavascriptInterface
    fun configJson(): String = JSONObject()
        .put("server", config.server ?: "")
        .put("configured", config.configured)
        .put("quality", config.quality)
        .put("version", BuildConfig.VERSION_NAME)
        .put("versionCode", BuildConfig.VERSION_CODE)
        .toString()

    @JavascriptInterface
    fun _saveConfig(id: String, json: String) {
        try {
            val obj = JSONObject(json)
            if (obj.has("server")) config.server = obj.optString("server")
            if (obj.has("token")) config.token = obj.optString("token")
            if (obj.has("quality")) config.quality = obj.optString("quality")
            Log.i(TAG, "配置已保存 configured=${config.configured} quality=${config.quality}")
            resolve(
                id,
                JSONObject().put("code", 0)
                    .put("data", JSONObject().put("configured", config.configured).put("server", config.server ?: ""))
                    .put("msg", "ok").toString()
            )
        } catch (t: Throwable) {
            resolve(id, JSONObject().put("code", -1).put("data", JSONObject.NULL).put("msg", "保存失败").toString())
        }
    }

    // ---------------- 播放 ----------------

    @JavascriptInterface
    fun play(url: String) {
        activity.withPlayer { player ->
            player.setMediaItem(MediaItem.fromUri(url))
            player.prepare()
            player.play()
            Log.i(TAG, "exo: play")
        }
    }

    /** 页面侧唯一播放入口：播放一首（含真实 URL 与曲目信息） */
    @JavascriptInterface
    fun playItem(json: String) {
        try {
            val o = JSONObject(json)
            val url = o.optString("url", "")
            if (url.isBlank()) return
            PlaybackHolder.currentId = o.optString("id", "")
            PlaybackHolder.currentUrl = url
            PlaybackHolder.mode = o.optString("mode", PlaybackHolder.mode)
            activity.withPlayer { player ->
                player.setMediaItem(MediaItem.fromUri(url))
                player.prepare()
                player.play()
                Log.i(TAG, "exo: playItem id=${PlaybackHolder.currentId}")
            }
        } catch (t: Throwable) {
            Log.w(TAG, "playItem 失败: ${t.javaClass.simpleName}")
        }
    }

    @JavascriptInterface
    fun resume() {
        activity.withPlayer { it.play() }
    }

    /** 队列/模式仅存壳内状态，资源 URL 仍由页面按契约换源 */
    @JavascriptInterface
    fun setQueue(json: String) {
        // 状态推送里不需要回传完整队列；保留接口约定即可（日志只记长度）
        Log.i(TAG, "setQueue len=${json.length}")
    }

    @JavascriptInterface
    fun setMode(mode: String) {
        PlaybackHolder.mode = mode
        activity.withPlayer { p ->
            p.repeatMode = if (mode == "one") Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            p.shuffleModeEnabled = mode == "shuffle"
        }
        Log.i(TAG, "mode=$mode")
    }

    @JavascriptInterface
    fun setBackgroundPlay(enabled: Boolean) {
        activity.getSharedPreferences("vinylla_ui", android.content.Context.MODE_PRIVATE)
            .edit().putBoolean("bgplay", enabled).apply()
        Log.i(TAG, "bgplay=$enabled")
    }

    @JavascriptInterface
    fun getBackgroundPlay(): Boolean =
        activity.getSharedPreferences("vinylla_ui", android.content.Context.MODE_PRIVATE)
            .getBoolean("bgplay", true)

    @JavascriptInterface
    fun playerState(): String = PlaybackHolder.stateJson

    @JavascriptInterface
    fun pause() {
        activity.withPlayer { it.pause() }
    }

    @JavascriptInterface
    fun stop() {
        activity.withPlayer { it.stop() }
    }

    @JavascriptInterface
    fun seek(ms: Long) {
        activity.withPlayer { it.seekTo(ms) }
    }

    @JavascriptInterface
    fun _position(id: String) {
        activity.withPlayer { player ->
            resolve(
                id,
                JSONObject().put("code", 0)
                    .put("data", JSONObject().put("position", player.currentPosition).put("playing", player.isPlaying))
                    .put("msg", "ok").toString()
            )
        }
    }

    // ---------------- 手机配对 ----------------

    /**
     * 同步返回 `{ok, url, port}`（**不含**二维码位图，编码要几十毫秒以上，不能阻塞按键）；
     * 二维码在后台线程编好后推给页面：`window.__onPairQr(dataUrl)`。
     */
    @JavascriptInterface
    fun showPair(): String {
        val port = pairing.start()
        if (port <= 0) {
            return JSONObject().put("ok", false).put("msg", "配对服务启动失败").toString()
        }
        val ip = pairing.lanIp()
        // 没连 WiFi 时 lanIp() 只能给出回环/链路本地地址，那种 URL 手机扫了也用不了
        if (ip.startsWith("127.") || ip.startsWith("169.254.")) {
            Log.w(TAG, "配对：没有局域网地址，拒绝给出不可用的二维码")
            pairing.stop()
            return JSONObject().put("ok", false)
                .put("msg", "电视未联网，拿不到局域网地址；请先让电视连上 WiFi 再扫码")
                .toString()
        }
        val url = "http://$ip:$port"
        Thread {
            val started = System.currentTimeMillis()
            val qr = QrCode.pngDataUrl(url)
            val cost = System.currentTimeMillis() - started
            Log.i(TAG, "二维码已生成 ${cost}ms")
            val script = "window.__onPairQr && window.__onPairQr(${JSONObject.quote(qr)})"
            activity.runOnUiThread { activity.web.evaluateJavascript(script, null) }
        }.apply { isDaemon = true }.start()
        return JSONObject()
            .put("ok", true)
            .put("url", url)
            .put("port", port)
            .toString()
    }

    @JavascriptInterface
    fun closePair() {
        pairing.stop()
    }

    // ---------------- 诊断 ----------------

    @JavascriptInterface
    fun log(level: String, msg: String) {
        Log.i(TAG, "page[$level]: $msg")
    }

    /** 内部：页面层数，仅用于 BACK 无回执时的兜底 */
    @JavascriptInterface
    fun setLayer(layer: String) {
        activity.pageLayer = layer
    }

    private fun resolve(id: String, text: String) {
        val script = "window.__nativeResolve && window.__nativeResolve(${JSONObject.quote(id)}, ${JSONObject.quote(text)})"
        activity.runOnUiThread {
            activity.web.evaluateJavascript(script, null)
        }
    }

    companion object {
        private const val TAG = "VinyllaBridge"
        const val NAME = "NativeRaw"
    }
}
