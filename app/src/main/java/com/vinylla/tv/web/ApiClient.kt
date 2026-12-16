package com.vinylla.tv.web

import android.util.Log
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * 后端调用全部在壳里发（服务端没有 CORS 头，页面 fetch 会被拦；顺带把 token 挡在壳里）。
 *
 * 鉴权双通路：
 *  - 已配 token → `Authorization: Bearer <token>`
 *  - 另外若 BuildConfig.APP_SECRET 非空 → `X-App-Secret: <secret>`（来自 gitignored local.properties）
 */
class ApiClient(private val config: ConfigStore) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.SECONDS)
        .build()

    /**
     * @param path 形如 `/api/search`、`/health`
     * @param params GET 走 query；带 `__method:"POST"` 时整包作为 JSON body（`__method` 会被剔除）
     * @return 服务端原始 JSON 文本；网络/协议错误返回 `{"code":-1,"data":null,"msg":"..."}`
     */
    fun call(path: String, params: JSONObject?): String {
        val base = config.server
        if (base.isNullOrBlank()) return errorJson(-2, "未配置服务端地址")

        val method = params?.optString("__method")?.uppercase() ?: "GET"
        val url = try {
            (base.trimEnd('/') + path).toHttpUrlBuilder()
        } catch (t: Throwable) {
            return errorJson(-3, "服务端地址无法解析")
        }

        val body = if (method == "POST") {
            val copy = JSONObject(params.toString()).apply { remove("__method") }
            copy.toString().toRequestBody(JSON)
        } else {
            params?.let { p ->
                for (key in p.keys()) {
                    if (key == "__method") continue
                    val v = p.opt(key)
                    if (v != null && v != JSONObject.NULL) url.addQueryParameter(key, v.toString())
                }
            }
            null
        }

        val builder = Request.Builder().url(url.build())
        config.token?.takeIf { it.isNotBlank() }?.let { builder.header("Authorization", "Bearer $it") }
        if (BuildConfig.APP_SECRET.isNotBlank()) builder.header("X-App-Secret", BuildConfig.APP_SECRET)
        // 鉴权诊断（绝不打印值）：装一次机就能从 logcat 看出密钥有没有进 BuildConfig
        val secretState = if (BuildConfig.APP_SECRET.isBlank()) "absent" else "present len=${BuildConfig.APP_SECRET.length}"
        val bearerState = if (config.token.isNullOrBlank()) "no" else "yes"
        Log.i(TAG, "api auth path=$path method=$method x-app-secret=$secretState bearer=$bearerState")
        if (body != null) builder.post(body) else builder.get()

        return try {
            client.newCall(builder.build()).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (resp.code == 401 || text.contains("\"code\":1002")) {
                    Log.w(TAG, "api 鉴权被拒 path=$path http=${resp.code} x-app-secret=$secretState bearer=$bearerState")
                }
                if (text.isBlank()) {
                    errorJson(-4, "空响应 HTTP ${resp.code}")
                } else {
                    text
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "请求失败 $path: ${t.javaClass.simpleName}")
            errorJson(-1, t.message ?: "网络错误")
        }
    }

    /** 手机配对页的「测试连接」用：直接打 /health */
    fun health(server: String, token: String?): JSONObject {
        val url = try {
            (server.trim().trimEnd('/') + "/health").toHttpUrlBuilder().build()
        } catch (t: Throwable) {
            return JSONObject().put("ok", false).put("msg", "地址无法解析")
        }
        val builder = Request.Builder().url(url)
        token?.takeIf { it.isNotBlank() }?.let { builder.header("Authorization", "Bearer $it") }
        if (BuildConfig.APP_SECRET.isNotBlank()) builder.header("X-App-Secret", BuildConfig.APP_SECRET)
        return try {
            client.newCall(builder.build()).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                JSONObject()
                    .put("ok", resp.isSuccessful)
                    .put("status", resp.code)
                    .put("body", text.take(400))
            }
        } catch (t: Throwable) {
            JSONObject().put("ok", false).put("msg", t.message ?: "连不上")
        }
    }

    private fun String.toHttpUrlBuilder() =
        this.toHttpUrlOrNull()?.newBuilder() ?: throw IllegalArgumentException("bad url")

    private fun errorJson(code: Int, msg: String) = JSONObject()
        .put("code", code)
        .put("data", JSONObject.NULL)
        .put("msg", msg)
        .toString()

    companion object {
        private const val TAG = "VinyllaApi"
        private val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
