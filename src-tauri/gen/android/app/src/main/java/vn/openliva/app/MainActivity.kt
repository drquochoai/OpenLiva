package vn.openliva.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Trang Admin được thiết kế cho máy tính, không tự chừa chỗ cho thanh trạng thái / thanh điều hướng
    // → chừa sẵn ở đây để nội dung không bị che (Android 15+ luôn vẽ tràn viền).
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    // Đang mở app (thường là đang phiên dịch bằng micro): không cho màn hình tắt — tắt màn hình thì Android ngừng thu micro.
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    // Xin quyền micro (cũng cần cho thu âm thanh app khác) và thông báo (thông báo "đang dịch" khi chạy nền) một lần.
    val want = buildList {
      add(Manifest.permission.RECORD_AUDIO)
      if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
    if (want.isNotEmpty()) ActivityCompat.requestPermissions(this, want.toTypedArray(), REQ_PERMS)
  }

  override fun onWebViewCreate(webView: WebView) {
    // Gọi trước khi trang Admin tải → window.OpenLivaNative có sẵn ngay từ đầu.
    NativeBridge.attach(this, webView)
  }

  override fun onResume() {
    super.onResume()
    // Quay lại từ trang cài đặt (vừa cho phép hiện trên app khác…) → báo trang Admin khả năng mới.
    NativeBridge.emitCaps(this)
  }

  override fun onDestroy() {
    NativeBridge.detach(this)
    super.onDestroy()
  }

  /** Bắt đầu thu âm thanh đang phát trên máy: quyền micro → hộp thoại "chia sẻ" của Android → dịch vụ chạy nền. */
  fun requestSystemCapture(ws: String, overlayUrl: String?) {
    runOnUiThread {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        NativeBridge.emit("capture.ended", "reason" to "Cần Android 10 trở lên để thu âm thanh của app khác.")
        return@runOnUiThread
      }
      if (SystemAudioService.running) {
        NativeBridge.emit("capture.ended", "reason" to "Đang thu âm thanh điện thoại rồi.")
        return@runOnUiThread
      }
      val go = {
        val mpm = getSystemService(MediaProjectionManager::class.java)
        launchActivityForResult(mpm.createScreenCaptureIntent()) { r ->
          val data = r?.data
          if (r?.resultCode == Activity.RESULT_OK && data != null) {
            SystemAudioService.start(this, r.resultCode, data, ws, overlayUrl)
          } else {
            NativeBridge.emit("capture.ended", "reason" to "Bạn chưa cho phép chia sẻ âm thanh.")
          }
        }
      }
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
        go()
      } else {
        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { ok ->
          if (ok == true) go() else NativeBridge.emit("capture.ended", "reason" to "Cần quyền ghi âm để thu âm thanh điện thoại.")
        }
      }
    }
  }

  /** Mở trang "Hiển thị trên ứng dụng khác" của OpenLiva (cần cho phụ đề nổi). */
  fun openOverlaySettings() {
    runOnUiThread {
      startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
    }
  }

  companion object {
    private const val REQ_PERMS = 7001
  }
}
