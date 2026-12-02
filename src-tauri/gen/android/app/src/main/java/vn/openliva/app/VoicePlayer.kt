package vn.openliva.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.ArrayDeque
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Phát giọng dịch (cabin) ngay trên điện thoại đang xem YouTube — chạy trong SystemAudioService nên không bị dừng
 * khi OpenLiva ở nền (trang Admin trong WebView thì có).
 *
 * Nhận PCM16LE 24 kHz mono từ /ws/audio/<phòng>/<ngôn ngữ>?codec=pcm24 (như "Nghe trong Admin" trên máy tính).
 * Bộ đệm chống giật đơn giản: hụt hàng → chờ đủ TARGET_MS rồi mới phát tiếp; dồn quá MAX_MS → bỏ phần cũ, chỉ giữ
 * KEEP_MS (đuổi kịp diễn giả). Trình phát web còn giãn tốc độ nói (WSOLA); ở đây chưa có.
 *
 * Tự giảm âm app khác: có lời dịch → xin audio focus "GAIN_TRANSIENT_MAY_DUCK" → Android tự hạ YouTube; im lặng
 * DUCK_RELEASE_MS → trả focus, YouTube to lại. Âm thanh này do OpenLiva phát nên bản thu (excludeUid) không thu lại.
 */
class VoicePlayer(private val ctx: Context) {
  companion object {
    private const val RATE = 24000
    private const val CHUNK = 480 // 20 ms
    private const val TARGET_MS = 400
    private const val MAX_MS = 3000
    private const val KEEP_MS = 800
    private const val SILENCE_RMS = 0.004 // như pcmPlayer.ts (≈ -48 dBFS)
    private const val DUCK_RELEASE_MS = 1200L
  }

  private val main = Handler(Looper.getMainLooper())
  private val http = OkHttpClient()
  private val am = ctx.getSystemService(AudioManager::class.java)
  private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
  private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
    .setAudioAttributes(attrs)
    .setWillPauseWhenDucked(false)
    .setOnAudioFocusChangeListener { }
    .build()

  private val lock = Object()
  private val queue = ArrayDeque<ShortArray>()
  private var queued = 0 // số mẫu đang chờ
  private var leftover: ShortArray? = null

  @Volatile private var running = false
  @Volatile private var volume = 1f
  @Volatile var duck = true
    set(v) {
      field = v
      if (!v) releaseFocus()
    }
  private var url = ""
  private var ws: WebSocket? = null
  private var attempt = 0
  private var track: AudioTrack? = null
  private var thread: Thread? = null
  @Volatile private var focused = false
  private var lastVoiceAt = 0L

  val isRunning get() = running

  fun start(url: String, volume: Float, duck: Boolean) {
    if (running && url == this.url) {
      setVolume(volume)
      this.duck = duck
      return
    }
    stop()
    this.url = url
    this.volume = volume
    this.duck = duck
    running = true
    val t = AudioTrack.Builder()
      .setAudioAttributes(attrs)
      .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
      .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), CHUNK * 2 * 4))
      .setTransferMode(AudioTrack.MODE_STREAM)
      .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
      .build()
    t.setVolume(volume)
    t.play()
    track = t
    thread = Thread({ playLoop(t) }, "openliva-voice").also { it.start() }
    connect()
    NativeBridge.emit("voice", "playing" to true)
  }

  fun setVolume(v: Float) {
    volume = v.coerceIn(0f, 1f)
    track?.setVolume(volume)
  }

  fun stop() {
    if (!running) return
    running = false
    main.removeCallbacksAndMessages(null)
    ws?.close(1000, null)
    ws = null
    thread?.join(300)
    thread = null
    track?.let {
      try {
        it.stop()
      } catch (_: Exception) {
      }
      it.release()
    }
    track = null
    synchronized(lock) {
      queue.clear()
      queued = 0
      leftover = null
    }
    releaseFocus()
    NativeBridge.emit("voice", "playing" to false)
  }

  // ---------------- Mạng ----------------

  private fun connect() {
    if (!running) return
    ws = http.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        attempt = 0
      }

      override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        if (webSocket !== ws) return
        val b = bytes.toByteArray()
        val s = ShortArray(b.size / 2)
        for (i in s.indices) s[i] = ((b[2 * i].toInt() and 0xff) or (b[2 * i + 1].toInt() shl 8)).toShort()
        enqueue(s)
      }

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(code, null)
        retry(webSocket)
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = retry(webSocket)
    })
  }

  private fun retry(socket: WebSocket) {
    main.post {
      if (socket !== ws || !running) return@post
      attempt++
      main.postDelayed({ if (running) connect() }, min(5000L, 300L shl min(attempt, 5)))
    }
  }

  private fun enqueue(s: ShortArray) {
    synchronized(lock) {
      queue.addLast(s)
      queued += s.size
      // Dồn quá xa (model trả một lèo, mạng nghẽn rồi thông) → bỏ phần cũ nhất, đuổi kịp diễn giả.
      if (queued > RATE * MAX_MS / 1000) {
        while (queued > RATE * KEEP_MS / 1000 && queue.isNotEmpty()) queued -= queue.removeFirst().size
        leftover = null
      }
      lock.notifyAll()
    }
  }

  // ---------------- Phát ----------------

  private fun playLoop(t: AudioTrack) {
    val out = ShortArray(CHUNK)
    var buffering = true
    while (running) {
      var n = 0
      synchronized(lock) {
        if (buffering) {
          // Chờ đủ đệm (hoặc tối đa 300 ms) trước khi phát tiếp — tránh lời bị vỡ vụn khi mạng/ model chập chờn.
          val until = SystemClock.elapsedRealtime() + 300
          while (running && queued < RATE * TARGET_MS / 1000 && SystemClock.elapsedRealtime() < until) lock.wait(50)
          if (queued > 0) buffering = false
        }
        while (n < CHUNK) {
          val cur = leftover ?: queue.pollFirst() ?: break
          leftover = null
          val take = min(CHUNK - n, cur.size)
          System.arraycopy(cur, 0, out, n, take)
          n += take
          queued -= take
          if (take < cur.size) leftover = cur.copyOfRange(take, cur.size)
        }
      }
      if (n < CHUNK) {
        if (n == 0) buffering = true
        java.util.Arrays.fill(out, n, CHUNK, 0) // hụt hàng: chèn im lặng để AudioTrack không tự dừng
      }
      updateDuck(out, n)
      if (t.write(out, 0, CHUNK) < 0) break
    }
  }

  private fun updateDuck(out: ShortArray, n: Int) {
    if (!duck) return
    var sumSq = 0.0
    for (i in 0 until n) {
      val v = out[i] / 32768.0
      sumSq += v * v
    }
    val now = SystemClock.elapsedRealtime()
    if (n > 0 && sqrt(sumSq / n) > SILENCE_RMS) {
      lastVoiceAt = now
      if (!focused) main.post { requestFocus() }
    } else if (focused && now - lastVoiceAt > DUCK_RELEASE_MS) {
      main.post { releaseFocus() }
    }
  }

  private fun requestFocus() {
    if (focused || !running || !duck) return
    focused = am.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
  }

  private fun releaseFocus() {
    if (!focused) return
    am.abandonAudioFocusRequest(focus)
    focused = false
  }
}
