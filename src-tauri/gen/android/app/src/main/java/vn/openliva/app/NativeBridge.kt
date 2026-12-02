package vn.openliva.app

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONException
import org.json.JSONObject

/**
 * Cầu nối trang Admin (JS) ↔ phần Android, qua `window.OpenLivaNative` (WebMessageListener).
 * CHỈ trang của server OpenLiva trong app (http://127.0.0.1:<cổng>) thấy được đối tượng này — trang ngoài thì không.
 *
 * JS → Android (JSON, trường "cmd"):
 *   caps                                    hỏi khả năng → {type:"caps", systemAudio, overlayPermission, running, overlayVisible}
 *   capture.start {ws, overlay?}            xin quyền chia sẻ âm thanh rồi thu âm thanh hệ thống, gửi vào ws (/ws/source/…)
 *   capture.stop
 *   overlay.show / overlay.hide             phụ đề nổi đè lên app khác (chỉ khi đang thu âm thanh hệ thống)
 *   overlay.permission                      mở trang cài đặt "Hiển thị trên ứng dụng khác"
 *   voice.start {url, volume, duck}         phát giọng dịch (/ws/audio/…) ngay trên máy này, tự giảm âm app khác
 *   voice.set {volume?, duck?}  voice.stop
 * Android → JS (trường "type"): capture.started, capture.level, capture.link, capture.ended, overlay, voice, caps.
 */
object NativeBridge {
  /** Các cổng server thử lần lượt (khớp mobile.rs). */
  private val ORIGINS = setOf(8787, 8797, 8807, 8817).flatMap { listOf("http://127.0.0.1:$it", "http://localhost:$it") }.toSet()

  private val main = Handler(Looper.getMainLooper())
  @Volatile private var proxy: JavaScriptReplyProxy? = null
  private var activity: MainActivity? = null

  fun attach(act: MainActivity, webView: WebView) {
    activity = act
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    WebViewCompat.addWebMessageListener(webView, "OpenLivaNative", ORIGINS) { _, message, _, isMainFrame, replyProxy ->
      if (!isMainFrame) return@addWebMessageListener
      proxy = replyProxy
      val m = try {
        JSONObject(message.data ?: return@addWebMessageListener)
      } catch (_: JSONException) {
        return@addWebMessageListener
      }
      handle(m)
    }
  }

  fun detach(act: MainActivity) {
    if (activity === act) activity = null
  }

  /** Gửi sự kiện cho trang Admin. Gọi được từ mọi luồng. */
  fun emit(o: JSONObject) {
    main.post {
      try {
        proxy?.postMessage(o.toString())
      } catch (_: Exception) {
        // Trang đang tải lại: bỏ qua, trang mới sẽ hỏi lại "caps".
      }
    }
  }

  fun emit(type: String, vararg kv: Pair<String, Any?>) {
    val o = JSONObject().put("type", type)
    for ((k, v) in kv) o.put(k, v ?: JSONObject.NULL)
    emit(o)
  }

  private fun handle(m: JSONObject) {
    val act = activity ?: return
    when (m.optString("cmd")) {
      "caps" -> emitCaps(act)
      "capture.start" -> {
        val ws = m.optString("ws")
        if (!ws.startsWith("ws://127.0.0.1:") && !ws.startsWith("ws://localhost:")) {
          emit("capture.ended", "reason" to "Địa chỉ nguồn không hợp lệ")
          return
        }
        val overlay = m.optString("overlay").takeIf { it.startsWith("http://127.0.0.1:") || it.startsWith("http://localhost:") }
        act.requestSystemCapture(ws, overlay)
      }
      "capture.stop" -> SystemAudioService.stop(act)
      "overlay.show" -> SystemAudioService.setOverlay(act, true)
      "overlay.hide" -> SystemAudioService.setOverlay(act, false)
      "overlay.permission" -> act.openOverlaySettings()
      "voice.start" -> {
        val url = m.optString("url")
        if (!url.startsWith("ws://127.0.0.1:") && !url.startsWith("ws://localhost:")) return
        SystemAudioService.setVoice(act, url, m.optDouble("volume", 1.0).toFloat(), m.optBoolean("duck", true))
      }
      "voice.set" -> SystemAudioService.setVoice(
        act,
        null,
        if (m.has("volume")) m.getDouble("volume").toFloat() else null,
        if (m.has("duck")) m.getBoolean("duck") else null,
      )
      "voice.stop" -> SystemAudioService.setVoice(act, null, null, null)
    }
  }

  fun emitCaps(act: MainActivity) {
    emit(
      "caps",
      "systemAudio" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q),
      "overlayPermission" to Settings.canDrawOverlays(act),
      "running" to SystemAudioService.running,
      "overlayVisible" to SystemAudioService.overlayVisible,
    )
  }
}
