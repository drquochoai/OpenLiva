package vn.openliva.app

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Thu âm thanh ĐANG PHÁT trên điện thoại (YouTube, trình duyệt, app họp…) bằng AudioPlaybackCapture (Android 10+)
 * rồi gửi vào server OpenLiva trong app qua /ws/source — đúng định dạng của trang Admin (pcm-worklet.js):
 * PCM16LE mono 16 kHz, khung 40 ms, kèm {type:"source.state"} mỗi 250 ms. Phần còn lại (dịch, giọng cabin,
 * phụ đề cho khán giả) do server lo như với micro.
 *
 * Là dịch vụ chạy nền (có thông báo) để vẫn thu khi bạn đang ở app khác. Không thu âm thanh do CHÍNH OpenLiva phát
 * (excludeUid) → giọng dịch không bị dịch lại. App nào tự chặn thu (nhiều app phim có DRM) thì nghe im lặng.
 */
class SystemAudioService : Service() {
  companion object {
    private const val ACTION_START = "vn.openliva.capture.START"
    private const val ACTION_STOP = "vn.openliva.capture.STOP"
    private const val ACTION_OVERLAY = "vn.openliva.capture.OVERLAY"
    private const val ACTION_VOICE = "vn.openliva.capture.VOICE"
    private const val EXTRA_VOICE_URL = "voiceUrl"
    private const val EXTRA_VOLUME = "volume"
    private const val EXTRA_DUCK = "duck"
    private const val EXTRA_CODE = "code"
    private const val EXTRA_DATA = "data"
    private const val EXTRA_WS = "ws"
    private const val EXTRA_OVERLAY_URL = "overlayUrl"
    private const val EXTRA_SHOW = "show"
    private const val CHANNEL = "capture"
    private const val NOTIF_ID = 4201

    private const val RATE = 16000
    private const val FRAME = 640 // 40 ms @ 16 kHz, như pcm-worklet.js
    private const val MAX_QUEUE = 256_000L // như ws.bufferedAmount ở trang Admin: nghẽn thì bỏ khung

    @Volatile var running = false
      private set
    @Volatile var overlayVisible = false
      private set

    fun start(ctx: Context, resultCode: Int, data: Intent, ws: String, overlayUrl: String?) {
      val i = Intent(ctx, SystemAudioService::class.java).setAction(ACTION_START)
        .putExtra(EXTRA_CODE, resultCode).putExtra(EXTRA_DATA, data).putExtra(EXTRA_WS, ws).putExtra(EXTRA_OVERLAY_URL, overlayUrl)
      ContextCompat.startForegroundService(ctx, i)
    }

    fun stop(ctx: Context) {
      if (running) ctx.startService(Intent(ctx, SystemAudioService::class.java).setAction(ACTION_STOP))
      else NativeBridge.emit("capture.ended", "reason" to "stopped")
    }

    /** Giọng dịch phát ngay trên máy này. url = null → tắt; volume/duck = null → giữ nguyên. */
    fun setVoice(ctx: Context, url: String?, volume: Float?, duck: Boolean?) {
      if (!running) {
        NativeBridge.emit("voice", "playing" to false)
        return
      }
      val i = Intent(ctx, SystemAudioService::class.java).setAction(ACTION_VOICE).putExtra(EXTRA_VOICE_URL, url)
      if (volume != null) i.putExtra(EXTRA_VOLUME, volume)
      if (duck != null) i.putExtra(EXTRA_DUCK, duck)
      ctx.startService(i)
    }

    fun setOverlay(ctx: Context, show: Boolean) {
      if (!running) {
        NativeBridge.emit("overlay", "visible" to false, "error" to "Phụ đề nổi chỉ có khi đang dịch âm thanh điện thoại")
        return
      }
      ctx.startService(Intent(ctx, SystemAudioService::class.java).setAction(ACTION_OVERLAY).putExtra(EXTRA_SHOW, show))
    }
  }

  private val main = Handler(Looper.getMainLooper())
  private val http = OkHttpClient()
  private var projection: MediaProjection? = null
  private var record: AudioRecord? = null
  private var reader: Thread? = null
  @Volatile private var ws: WebSocket? = null
  @Volatile private var wsOpen = false
  @Volatile private var stopped = false
  private var everOpened = false
  private var attempt = 0
  private var wsUrl = ""
  private var overlayUrl: String? = null
  private var overlayView: WebView? = null
  private val voice by lazy { VoicePlayer(this) }
  private var voiceUrl: String? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_START -> begin(intent)
      ACTION_STOP -> finish("stopped")
      ACTION_OVERLAY -> if (intent.getBooleanExtra(EXTRA_SHOW, true)) showOverlay() else hideOverlay()
      ACTION_VOICE -> onVoice(intent)
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    finish("stopped")
    super.onDestroy()
  }

  // ---------------- Bắt đầu / kết thúc ----------------

  @SuppressLint("MissingPermission") // RECORD_AUDIO đã được MainActivity xin trước khi khởi động dịch vụ
  private fun begin(intent: Intent) {
    if (running) return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return fail("Cần Android 10 trở lên để thu âm thanh của app khác")
    // Android 14+: PHẢI vào chế độ chạy nền (foreground) loại mediaProjection TRƯỚC khi lấy MediaProjection.
    val types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
    try {
      ServiceCompat.startForeground(this, NOTIF_ID, notification(), types)
    } catch (e: Exception) {
      return fail("Không chạy nền được: ${e.message}")
    }
    running = true
    stopped = false
    wsUrl = intent.getStringExtra(EXTRA_WS) ?: return fail("Thiếu địa chỉ nguồn")
    overlayUrl = intent.getStringExtra(EXTRA_OVERLAY_URL)
    val code = intent.getIntExtra(EXTRA_CODE, 0)
    @Suppress("DEPRECATION")
    val data: Intent = (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(EXTRA_DATA, Intent::class.java) else intent.getParcelableExtra(EXTRA_DATA))
      ?: return fail("Thiếu quyền chia sẻ")

    val mpm = getSystemService(MediaProjectionManager::class.java)
    val mp = try {
      mpm.getMediaProjection(code, data)
    } catch (e: Exception) {
      null
    } ?: return fail("Android không cho chia sẻ âm thanh (quyền đã hết hạn — bấm Bắt đầu lại)")
    projection = mp
    // Người dùng bấm "Dừng chia sẻ" ở thanh trạng thái / màn hình khóa → dừng luôn (chia sẻ và dịch là MỘT việc).
    mp.registerCallback(object : MediaProjection.Callback() {
      override fun onStop() {
        main.post { finish("Đã dừng chia sẻ âm thanh điện thoại.") }
      }
    }, main)

    val cfg = AudioPlaybackCaptureConfiguration.Builder(mp)
      .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
      .addMatchingUsage(AudioAttributes.USAGE_GAME)
      .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
      .excludeUid(Process.myUid())
      .build()
    val fmt = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
    val minBuf = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val rec = try {
      AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(maxOf(minBuf, FRAME * 2 * 8)).setAudioPlaybackCaptureConfig(cfg).build()
    } catch (e: Exception) {
      return fail("Không mở được bộ thu âm thanh: ${e.message}")
    }
    if (rec.state != AudioRecord.STATE_INITIALIZED) {
      rec.release()
      return fail("Không mở được bộ thu âm thanh")
    }
    record = rec
    rec.startRecording()
    connect()
    reader = Thread({ readLoop(rec) }, "openliva-system-audio").also { it.start() }
  }

  private fun fail(reason: String) {
    NativeBridge.emit("capture.ended", "reason" to reason)
    finish(reason, emit = false)
  }

  private fun finish(reason: String, emit: Boolean = true) {
    if (stopped && !running) return
    val wasRunning = running
    stopped = true
    running = false
    try {
      ws?.send(JSONObject().put("type", "source.state").put("rms", 0).put("clipping", false).put("track", "ended").toString())
      ws?.close(1000, null)
    } catch (_: Exception) {
    }
    ws = null
    wsOpen = false
    try {
      record?.stop()
    } catch (_: Exception) {
    }
    reader?.join(500)
    record?.release()
    record = null
    reader = null
    val mp = projection
    projection = null
    try {
      mp?.stop() // gọi onStop() ở trên → finish() lần nữa, đã chặn bằng cờ
    } catch (_: Exception) {
    }
    hideOverlay()
    voice.stop()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
    if (emit && wasRunning) NativeBridge.emit("capture.ended", "reason" to reason)
  }

  // ---------------- WebSocket tới server trong app ----------------

  private fun connect() {
    if (stopped) return
    ws = http.newWebSocket(Request.Builder().url(wsUrl).build(), object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        if (webSocket !== ws) return
        wsOpen = true
        attempt = 0
        if (!everOpened) {
          everOpened = true
          NativeBridge.emit("capture.started", "label" to "Âm thanh điện thoại")
          if (overlayUrl != null) main.post { showOverlay() }
        } else {
          NativeBridge.emit("capture.link", "state" to "open", "attempt" to 0)
        }
      }

      override fun onMessage(webSocket: WebSocket, text: String) {}
      override fun onMessage(webSocket: WebSocket, bytes: ByteString) {}

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(code, null)
        onDown(webSocket, code)
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = onDown(webSocket, code)

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = onDown(webSocket, -1)
    })
  }

  /** Rớt kết nối: GIỮ việc thu, tự nối lại (lùi dần tới 5 s) — như trang Admin. 4409 = đã có nguồn khác. */
  private fun onDown(socket: WebSocket, code: Int) {
    main.post {
      if (socket !== ws || stopped) return@post
      wsOpen = false
      when {
        code == 4409 -> finish("Đã có một nguồn khác đang phát.")
        !everOpened -> finish("Không kết nối được tới server OpenLiva trong app")
        else -> {
          attempt++
          NativeBridge.emit("capture.link", "state" to "reconnecting", "attempt" to attempt)
          main.postDelayed({ connect() }, min(5000L, 300L shl min(attempt, 5)))
        }
      }
    }
  }

  // ---------------- Đọc âm thanh ----------------

  private fun readLoop(rec: AudioRecord) {
    val pcm = ShortArray(FRAME)
    val bytes = ByteArray(FRAME * 2)
    var frames = 0L
    var lastState = 0L
    var lastLevel = 0L
    var levelRms = 0.0
    var levelClip = false
    while (!stopped) {
      var n = 0
      while (n < FRAME && !stopped) {
        val r = rec.read(pcm, n, FRAME - n)
        if (r < 0) {
          main.post { finish("Bộ thu âm thanh bị lỗi ($r)") }
          return
        }
        n += r
      }
      if (n < FRAME) break
      var sumSq = 0.0
      var peak = 0
      for (i in 0 until FRAME) {
        val s = pcm[i].toInt()
        bytes[2 * i] = (s and 0xff).toByte()
        bytes[2 * i + 1] = ((s shr 8) and 0xff).toByte()
        val v = s / 32768.0
        sumSq += v * v
        if (abs(s) > peak) peak = abs(s)
      }
      val rms = sqrt(sumSq / FRAME)
      val clipping = peak >= 32440 // ≥ 0.99 như pcm-worklet.js
      levelRms = maxOf(levelRms, rms)
      levelClip = levelClip || clipping

      val sock = ws
      if (sock != null && wsOpen) {
        if (sock.queueSize() < MAX_QUEUE && sock.send(bytes.toByteString())) frames++
        val now = SystemClock.elapsedRealtime()
        if (now - lastState > 250) {
          lastState = now
          sock.send(JSONObject().put("type", "source.state").put("rms", rms).put("clipping", clipping).put("track", "live").toString())
        }
      }
      val now = SystemClock.elapsedRealtime()
      if (now - lastLevel >= 100) {
        lastLevel = now
        NativeBridge.emit("capture.level", "rms" to levelRms, "clipping" to levelClip, "frames" to frames)
        levelRms = 0.0
        levelClip = false
      }
    }
  }

  // ---------------- Giọng dịch trên chính máy này ----------------

  private fun onVoice(intent: Intent) {
    if (!running) return
    val url = intent.getStringExtra(EXTRA_VOICE_URL)
    val vol = if (intent.hasExtra(EXTRA_VOLUME)) intent.getFloatExtra(EXTRA_VOLUME, 1f) else null
    val duck = if (intent.hasExtra(EXTRA_DUCK)) intent.getBooleanExtra(EXTRA_DUCK, true) else null
    if (url == null) {
      if (intent.hasExtra(EXTRA_VOLUME) || intent.hasExtra(EXTRA_DUCK)) {
        // Chỉ chỉnh âm lượng / tự giảm âm, không đổi luồng.
        vol?.let { voice.setVolume(it) }
        duck?.let { voice.duck = it }
      } else {
        voiceUrl = null
        voice.stop()
      }
      return
    }
    voiceUrl = url
    voice.start(url, vol ?: 1f, duck ?: true)
  }

  // ---------------- Phụ đề nổi đè lên app khác ----------------

  private fun showOverlay() {
    if (!running || overlayView != null) return
    val url = overlayUrl ?: return
    if (!Settings.canDrawOverlays(this)) {
      NativeBridge.emit("overlay", "visible" to false, "needPermission" to true)
      return
    }
    val wv = WebView(this)
    wv.settings.javaScriptEnabled = true
    wv.settings.domStorageEnabled = true
    wv.setBackgroundColor(Color.TRANSPARENT)
    wv.loadUrl(url)
    val type = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    val lp = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      type,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    )
    // Android 12+ chỉ cho chạm XUYÊN QUA cửa sổ nổi khi độ đục ≤ 0,8 → để YouTube bên dưới vẫn bấm được.
    lp.alpha = 0.8f
    try {
      getSystemService(WindowManager::class.java).addView(wv, lp)
    } catch (e: Exception) {
      wv.destroy()
      NativeBridge.emit("overlay", "visible" to false, "error" to (e.message ?: "Không hiện được phụ đề nổi"))
      return
    }
    overlayView = wv
    overlayVisible = true
    NativeBridge.emit("overlay", "visible" to true)
  }

  private fun hideOverlay() {
    val wv = overlayView ?: return
    overlayView = null
    overlayVisible = false
    try {
      getSystemService(WindowManager::class.java).removeView(wv)
    } catch (_: Exception) {
    }
    wv.destroy()
    NativeBridge.emit("overlay", "visible" to false)
  }

  // ---------------- Thông báo (bắt buộc khi chạy nền) ----------------

  private fun notification(): Notification {
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Đang dịch âm thanh điện thoại", NotificationManager.IMPORTANCE_LOW))
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val stop = PendingIntent.getService(this, 1, Intent(this, SystemAudioService::class.java).setAction(ACTION_STOP), flags)
    val open = PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags)
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.presence_audio_online)
      .setContentTitle("OpenLiva đang dịch âm thanh điện thoại")
      .setContentText("Mở YouTube/trang web cần dịch. Bấm Dừng để kết thúc.")
      .setOngoing(true)
      .setContentIntent(open)
      .addAction(0, "Dừng", stop)
      .build()
  }
}
