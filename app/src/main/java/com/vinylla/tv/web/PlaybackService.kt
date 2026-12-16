package com.vinylla.tv.web

import android.content.Context
import android.content.Intent
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/**
 * 播放服务：ExoPlayer + MediaSession + 前台通知（后台播放、媒体键都靠它）。
 * 页面里的 HTML5 <audio> 播不了或连续 stall 三次时，由 bridge 调到这里接管。
 */
class PlaybackService : MediaSessionService() {

    private var player: ExoPlayer? = null
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val p = ExoPlayer.Builder(this).build()
        player = p
        session = MediaSession.Builder(this, p).build()
        PlaybackHolder.player = p
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        // 后台播放开关：开（默认）=划掉任务也继续；关=暂停。
        val bg = getSharedPreferences("vinylla_ui", Context.MODE_PRIVATE).getBoolean("bgplay", true)
        if (bg) return
        player?.pause()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        session?.release()
        session = null
        player?.release()
        player = null
        PlaybackHolder.player = null
        super.onDestroy()
    }
}

/** 壳内唯一的播放器出口：service 创建后写入，销毁时清空 */
object PlaybackHolder {
    @Volatile
    var player: ExoPlayer? = null
    @Volatile
    var currentId: String = ""
    @Volatile
    var currentUrl: String = ""
    @Volatile
    var mode: String = "order"
    /** MainActivity 每 ~300ms 写入的最新状态 JSON；Bridge.playerState() 同步取它 */
    @Volatile
    var stateJson: String = "{}"
}
