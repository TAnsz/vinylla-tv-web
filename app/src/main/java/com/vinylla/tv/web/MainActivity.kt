package com.vinylla.tv.web

import android.annotation.SuppressLint
import android.app.Activity
import android.app.SearchManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Bitmap
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.window.OnBackInvokedDispatcher
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.common.Player
import org.json.JSONObject

/**
 * 壳。只做六件事：装页面、转发按键、HTTP 代理（在 ApiClient）、ExoPlayer 兜底、
 * MediaSession/前台服务、手机配对服务。
 *
 * 壳不做：焦点移动（全在 js/nav.js）、界面渲染（全在 assets/web）、业务判断。
 */
class MainActivity : Activity() {

    lateinit var web: WebView
        private set

    private val ui = Handler(Looper.getMainLooper())
    private lateinit var config: ConfigStore
    private lateinit var api: ApiClient
    private lateinit var pairing: PairingServer

    private var backPending = false
    /** 上一次 BACK 页面无回执的时刻（elapsedRealtime）；3 秒内再按一次 BACK 才作退路 finish */
    private var lastNoReplyAt = 0L
    private var serviceAsked = false
    /** 语音 query（冷启动时等页面加载完再送） */
    private var pendingVoice: String? = null
    private lateinit var audioMgr: AudioManager
    private var voiceReceiver: BroadcastReceiver? = null
    private var mediaReceiver: BroadcastReceiver? = null

    /** 每 ~300ms 把 ExoPlayer 状态推给页面（页面切页/重载后仍能接回当前曲与进度） */
    private val stateTick = object : Runnable {
        override fun run() {
            try {
                val p = PlaybackHolder.player
                if (p != null) {
                    val err = p.playerError
                    val o = JSONObject()
                        .put("trackId", PlaybackHolder.currentId)
                        .put("url", PlaybackHolder.currentUrl)
                        .put("position", p.currentPosition.coerceAtLeast(0L))
                        .put("duration", p.duration.coerceAtLeast(0L))
                        .put("playing", p.isPlaying)
                        .put("buffering", p.playbackState == Player.STATE_BUFFERING)
                        .put("ended", p.playbackState == Player.STATE_ENDED)
                        .put("errorCode", err?.errorCode ?: 0)
                        .put("errorMsg", err?.message ?: "")
                        .put("mode", PlaybackHolder.mode)
                    val json = o.toString()
                    PlaybackHolder.stateJson = json
                    if (::web.isInitialized) {
                        web.evaluateJavascript(
                            "window.__nativePlayerState && window.__nativePlayerState(${JSONObject.quote(json)})",
                            null
                        )
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "stateTick 异常: ${t.javaClass.simpleName}")
            }
            ui.postDelayed(this, 300L)
        }
    }

    /** 页面层数（页面通过 NativeRaw.setLayer 上报，仅作为 BACK 无回执时的兜底） */
    @Volatile
    var pageLayer: String = "root"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        config = ConfigStore(this)
        api = ApiClient(config)
        audioMgr = getSystemService(AudioManager::class.java)
        pairing = PairingServer(config, api) {
            runOnUiThread {
                web.evaluateJavascript("window.__onPairSaved && window.__onPairSaved()", null)
            }
        }

        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#F9F9FF"))

        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.allowFileAccess = true
        s.allowContentAccess = true
        @Suppress("DEPRECATION")
        s.allowFileAccessFromFileURLs = true
        @Suppress("DEPRECATION")
        s.allowUniversalAccessFromFileURLs = true
        s.mediaPlaybackRequiresUserGesture = false
        s.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        s.cacheMode = WebSettings.LOAD_DEFAULT
        s.useWideViewPort = true
        s.loadWithOverviewMode = false
        s.textZoom = 100
        s.setSupportZoom(false)

        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.addJavascriptInterface(Bridge(this, config, api, pairing), Bridge.NAME)
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                Log.i(TAG, "js: ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }
        }
        // 仪器：file:///android_asset 下 history 栈与页面加载的真实行为（解冻后第一验证点）
        web.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                // 换页了：上次无回执的退路计时作废（新页面重新问）
                lastNoReplyAt = 0L
                val list = view?.copyBackForwardList()
                Log.i(
                    TAG,
                    "page-start url=$url canGoBack=${view?.canGoBack()} hist=${list?.size ?: -1} idx=${list?.currentIndex ?: -1}"
                )
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                Log.i(TAG, "page-finish url=$url canGoBack=${view?.canGoBack()}")
                // 冷启动由语音 intent 拉起时：页面就绪后再送 query
                pendingVoice?.let { q ->
                    pendingVoice = null
                    ui.post { deliverVoice(q) }
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                Log.w(TAG, "page-error url=${request?.url} code=${error?.errorCode} desc=${error?.description}")
            }
        }

        setContentView(web)
        registerShellReceivers()
        // 首启路由：服务端地址未保存过时用 BuildConfig.DEFAULT_SERVER，所以首启直接进 home；
        // 只有用户显式把地址清空（configured=false）才回设置页兜底
        val landing = if (config.configured) "m3/home.html" else "m3/settings.html"
        web.loadUrl("file:///android_asset/web/$landing")
        web.requestFocus()
        ui.post(stateTick)
        Log.i(TAG, "landing=$landing")

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) { handleBack() }
        }

        Log.i(
            TAG,
            "boot configured=${config.configured} serverDefault=${config.serverIsDefault}" +
                " appSecret=${if (BuildConfig.APP_SECRET.isBlank()) "未注入" else "已注入"}"
        )
        handleVoiceIntent(intent)
    }

    override fun onDestroy() {
        ui.removeCallbacks(stateTick)
        voiceReceiver?.let { try { unregisterReceiver(it) } catch (e: Throwable) {} }
        mediaReceiver?.let { try { unregisterReceiver(it) } catch (e: Throwable) {} }
        voiceReceiver = null; mediaReceiver = null
        pairing.stop()
        web.destroy()
        super.onDestroy()
    }

    override fun onStop() {
        super.onStop()
        try {
            if (!getSharedPreferences("vinylla_ui", MODE_PRIVATE).getBoolean("bgplay", true)) {
                PlaybackHolder.player?.pause()
                Log.i(TAG, "onStop bgplay=false -> pause")
            }
        } catch (t: Throwable) { /* 忽略 */ }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleVoiceIntent(intent)
    }

    // ---------------- 语音（小爱 MEDIA_PLAY_FROM_SEARCH intent）+ 调试广播 ----------------

    private fun registerShellReceivers() {
        val rx = object : BroadcastReceiver() {
            override fun onReceive(c: Context?, i: Intent?) {
                val q = i?.getStringExtra("query") ?: i?.getStringExtra(SearchManager.QUERY)
                if (!q.isNullOrBlank()) {
                    Log.i(TAG, "voice via debug broadcast q=$q")
                    deliverVoice(q)
                }
            }
        }
        val f = IntentFilter("com.vinylla.tv.web.PLAY_FROM_SEARCH")
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(rx, f, Context.RECEIVER_EXPORTED) else registerReceiver(rx, f)
        voiceReceiver = rx

        val mr = object : BroadcastReceiver() {
            override fun onReceive(c: Context?, i: Intent?) {
                val cmd = i?.getStringExtra("cmd") ?: return
                web.evaluateJavascript("window.__vinyllaMedia && window.__vinyllaMedia(${JSONObject.quote(cmd)})", null)
            }
        }
        val mf = IntentFilter("com.vinylla.tv.web.MEDIA_CMD")
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(mr, mf, Context.RECEIVER_EXPORTED) else registerReceiver(mr, mf)
        mediaReceiver = mr
    }

    private fun handleVoiceIntent(intent: Intent?) {
        if (intent == null) return
        if (intent.action == "android.media.action.MEDIA_PLAY_FROM_SEARCH") {
            val q = intent.getStringExtra(SearchManager.QUERY)
            if (!q.isNullOrBlank()) {
                Log.i(TAG, "voice intent q=$q")
                pendingVoice = q
                if (::web.isInitialized) {
                    pendingVoice = null
                    deliverVoice(q)
                }
            }
        }
    }

    private fun deliverVoice(q: String) {
        if (!::web.isInitialized) { pendingVoice = q; return }
        web.evaluateJavascript("window.__nativeVoiceQuery && window.__nativeVoiceQuery(${JSONObject.quote(q)})", null)
    }

    // ---------------- 播放器出口 ----------------

    /**
     * service 首次创建后写入 PlaybackHolder；轮询等它就绪（最多 ~1.5s）。
     * 注意参数顺序：action 必须放最后，否则页面侧的尾随 lambda 会被绑到 attempts 上。
     */
    fun withPlayer(attempts: Int = 15, action: (ExoPlayer) -> Unit) {
        runOnUiThread {
            val p = PlaybackHolder.player
            if (p != null) {
                action(p)
                return@runOnUiThread
            }
            if (!serviceAsked) {
                serviceAsked = true
                try {
                    startService(Intent(this, PlaybackService::class.java))
                } catch (t: Throwable) {
                    Log.w(TAG, "起播放服务失败: ${t.javaClass.simpleName}")
                }
            }
            if (attempts > 0) {
                ui.postDelayed({ withPlayer(attempts - 1, action) }, 100)
            } else {
                Log.w(TAG, "player 未就绪，放弃本次操作")
            }
        }
    }

    // ---------------- 按键：原样转发，壳不移动焦点 ----------------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        // 音量键：壳调系统媒体音量并把档位发给页面显示 OSD（不打断播放）
        if (event.keyCode == KeyEvent.KEYCODE_VOLUME_UP || event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                val dir = if (event.keyCode == KeyEvent.KEYCODE_VOLUME_UP) AudioManager.ADJUST_RAISE else AudioManager.ADJUST_LOWER
                try { audioMgr.adjustStreamVolume(AudioManager.STREAM_MUSIC, dir, 0) } catch (t: Throwable) {}
                val cur = try { audioMgr.getStreamVolume(AudioManager.STREAM_MUSIC) } catch (t: Throwable) { 0 }
                val max = try { audioMgr.getStreamMaxVolume(AudioManager.STREAM_MUSIC) } catch (t: Throwable) { 1 }
                web.evaluateJavascript("window.__showVolume && window.__showVolume($cur,$max)", null)
            }
            return true
        }
        val name = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> "up"
            KeyEvent.KEYCODE_DPAD_DOWN -> "down"
            KeyEvent.KEYCODE_DPAD_LEFT -> "left"
            KeyEvent.KEYCODE_DPAD_RIGHT -> "right"
            KeyEvent.KEYCODE_MENU -> "menu"
            KeyEvent.KEYCODE_BACK -> "back"
            in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> "digit" + (event.keyCode - KeyEvent.KEYCODE_0)
            in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 -> "digit" + (event.keyCode - KeyEvent.KEYCODE_NUMPAD_0)
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_ENTER,
            KeyEvent.KEYCODE_NUMPAD_ENTER -> "ok"
            else -> null
        } ?: return super.dispatchKeyEvent(event)

        if (name == "ok") {
            // OK 必须区分按下/抬起：nav 只在「抬起且按压始于同一元素」时触发
            val payload = if (event.action == KeyEvent.ACTION_DOWN) "okdown" else "okup"
            forward(payload)
            return true
        }

        if (event.action != KeyEvent.ACTION_UP) return true

        if (name == "back") {
            handleBack()
        } else {
            forward(name)
        }
        return true
    }

    private fun forward(key: String) {
        web.evaluateJavascript("window.__vinyllaKey && window.__vinyllaKey('$key')", null)
    }

    /**
     * BACK 分级：先问页面（页面回 true 表示自己接住了；**只有页面明确回 false 才退壳**）。
     * 600ms 无回执只打日志、不动作（不再按 layer==root 兜底 finish —— 那会让一按 BACK 就退桌面）。
     * 防 JS 真挂死的退路：上一次无回执后 **3 秒内再按一次 BACK** 才 finish()。
     */
    private fun handleBack() {
        if (backPending) return
        // 退路：连续两次 BACK（间隔 ≤3s）且上一次页面没回执 → 退出
        if (lastNoReplyAt > 0L && SystemClock.elapsedRealtime() - lastNoReplyAt <= 3000L) {
            Log.w(TAG, "back: 3 秒内再次 BACK 且上次无回执 → 退路退出")
            lastNoReplyAt = 0L
            finish()
            return
        }
        backPending = true
        val layer = pageLayer
        Log.i(TAG, "back: layer=$layer")
        ui.postDelayed({
            if (backPending) {
                backPending = false
                lastNoReplyAt = SystemClock.elapsedRealtime()
                // 超时只打日志、不动作
                Log.w(TAG, "back: 页面 600ms 无回执 layer=${pageLayer}，不退出（3 秒内再按一次 BACK 才作退路）")
            }
        }, 600)
        web.evaluateJavascript("window.__vinyllaKey && window.__vinyllaKey('back')") { r ->
            if (!backPending) return@evaluateJavascript
            backPending = false
            val v = r?.trim()?.trim('"')
            val handled = v == "true"
            val explicitFalse = v == "false"
            Log.i(TAG, "back: page=$r handled=$handled explicitFalse=$explicitFalse")
            when {
                handled -> lastNoReplyAt = 0L
                // 页面明确回 false（已到最外层 / 自己要求退壳）→ 退出，这是唯一依据
                explicitFalse -> { lastNoReplyAt = 0L; finish() }
                // null / undefined（__vinyllaKey 不存在或 JS 没回）→ 视为无回执，不退出
                else -> {
                    lastNoReplyAt = SystemClock.elapsedRealtime()
                    Log.w(TAG, "back: 页面未明确回执 page=$r，不退出（3 秒内再按一次 BACK 才作退路）")
                }
            }
        }
    }

    companion object {
        private const val TAG = "VinyllaShell"
    }
}
