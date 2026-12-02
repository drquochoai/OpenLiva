# OpenLiva trên Android

App Android chạy **cùng server OpenLiva** như bản máy tính, ngay trong điện thoại. Trang Admin mở trong cửa sổ của app.
Khán giả vẫn quét QR để nghe/xem qua Wi-Fi như bình thường.

## Khác bản máy tính

| | Máy tính | Android |
|---|---|---|
| Nguồn âm thanh | Micro/mixer **và** tab trình duyệt | Micro **và âm thanh đang phát trên điện thoại** (YouTube, trình duyệt, app họp…; Android 10+) |
| Phụ đề nổi | Cửa sổ trong suốt trên màn hình | Đè lên app khác khi dịch âm thanh điện thoại (cần quyền "Hiển thị trên ứng dụng khác") |
| Khay hệ thống, phím tắt toàn máy | Có | Không |
| Giữ máy không ngủ khi dịch | Có (khi đang dịch) | Màn hình luôn sáng khi app đang mở |
| Lưu API key | Windows: DPAPI | Thư mục riêng của app, **chưa mã hóa** (app khác không đọc được nếu máy chưa root) |
| Bản ghi phiên | `~/OpenLiva Recordings` | Thư mục riêng của app (chưa mở ra ngoài được) |

Nguồn **micro**: tắt màn hình hoặc chuyển sang app khác thì Android có thể ngừng thu. Khi dịch bằng micro, hãy để
OpenLiva mở ở màn hình chính.

## Dịch âm thanh đang phát trên điện thoại (YouTube, trang web…)

1. Bước 2 → **Âm thanh trên điện thoại** → **Bắt đầu dịch**.
2. Android hỏi chia sẻ: chọn **Toàn bộ màn hình** (hoặc đúng app cần dịch) → **Bắt đầu**.
3. Mở YouTube / trình duyệt. Phụ đề hiện nổi bên trên. Ở chế độ **giọng dịch**, giọng dịch phát luôn trên điện thoại
   này và YouTube tự nhỏ lại khi có lời. Khán giả khác quét QR để nghe/xem như bình thường.
4. Dừng: nút **Dừng** trên thông báo "OpenLiva đang dịch…", nút Dừng trong app, hoặc nút dừng chia sẻ ở thanh trạng thái.

Lần đầu, bấm **Mở cài đặt** trong app để cho phép "Hiển thị trên ứng dụng khác" (phụ đề nổi). Không cho phép thì vẫn
dịch được, chỉ không có phụ đề đè lên app.

Cách hoạt động:
- Dịch vụ chạy nền `SystemAudioService` dùng AudioPlaybackCapture. Nó gửi PCM16 16 kHz vào `/ws/source/main`, đúng
  định dạng trang Admin vẫn gửi, nên server không phải sửa gì.
- Vì là dịch vụ chạy nền (có thông báo), việc thu vẫn chạy khi bạn đang ở YouTube.
- Âm thanh do chính OpenLiva phát (giọng dịch) bị loại khỏi bản thu, nên không bị dịch lại.
- **Giọng dịch trên cùng máy:** `VoicePlayer` (trong dịch vụ chạy nền) nghe `/ws/audio/main/<ngôn ngữ>?codec=pcm24`
  và phát bằng AudioTrack.
  - Có lời thì xin audio focus kiểu "được giảm âm" (`GAIN_TRANSIENT_MAY_DUCK`), Android tự hạ YouTube; im khoảng
    1,2 s thì trả lại.
  - Âm lượng và nút "Tự giảm âm gốc" dùng chung với mục **Nghe** trong Admin. Khi đó trang Admin không tự phát nữa,
    để khỏi nghe đôi.
  - Bộ đệm: chờ đủ 0,4 s trước khi phát; dồn quá 3 s thì bỏ phần cũ, giữ 0,8 s.
  - Chưa có giãn tốc độ nói như trình phát web, nên đuổi kịp bằng cách bỏ đoạn cũ.
- Phụ đề nổi là trang `/overlay/main?desktop=1` (trong suốt) trong một cửa sổ nổi không nhận chạm. Độ đục 80% là mức tối
  đa Android 12+ cho phép để YouTube bên dưới vẫn bấm được.
- Cầu nối JS ↔ Android: `window.OpenLivaNative` (`NativeBridge.kt`, `web/src/audio/nativeBridge.ts`). Chỉ trang của
  server trong app (`127.0.0.1`) thấy được đối tượng này.

Giới hạn:
- Cần Android 10+.
- App có thể tự chặn bị thu (thường là phim có DRM như Netflix); khi đó nghe im lặng.
- Gọi thoại (USAGE_VOICE_COMMUNICATION) không thu được.

## Cách tổ chức code

Khoảng 97% code dùng chung. Code riêng từng hệ điều hành được chọn **lúc biên dịch** (`#[cfg]`), không phải lúc chạy.

```
src-tauri/src/
├── lib.rs        điểm khởi động chung (máy tính: main.rs gọi; Android: #[mobile_entry_point])
├── main.rs       chỉ gọi openliva_lib::run()
├── server/       lõi dùng chung (dịch, phiên âm, phòng, key pool…)
├── platform/     lớp mỏng riêng từng hệ điều hành
│   ├── mod.rs        danh sách hàm bắt buộc + chọn file theo hệ điều hành
│   ├── windows.rs    DPAPI, dung lượng ổ, SetThreadExecutionState
│   ├── unix.rs       macOS/Linux
│   └── android.rs
├── desktop.rs    khay, phím tắt, phụ đề nổi — chỉ build trên máy tính (#[cfg(desktop)])
└── mobile.rs     một cửa sổ mở trang Admin — chỉ build trên Android/iOS (#[cfg(mobile)])
```

Giao diện web hỏi **tính năng** chứ không hỏi hệ điều hành: `canCaptureTab` trong `web/src/audio/capture.ts`.

Thêm việc cần làm khác nhau giữa các hệ điều hành → thêm hàm vào **cả ba** file trong `platform/` (cùng chữ ký), ghi
vào danh sách ở `platform/mod.rs`. Thiếu một file là build nền tảng đó báo lỗi ngay.

Project Android (Gradle, Kotlin) nằm ở `src-tauri/gen/android/` — **nên đưa vào git**. Riêng các file đã có trong
`.gitignore` của nó thì không (được sinh lại khi build).

## Cài công cụ (một lần)

1. **JDK 17**: `winget install Microsoft.OpenJDK.17`
2. **Android command-line tools** vào `%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest`, rồi chạy:
   ```
   sdkmanager --licenses
   sdkmanager --install "platform-tools" "emulator" "platforms/android-36" "build-tools/36.0.0" "ndk/29.0.14206865" "system-images/android-36/google_apis/x86_64"
   ```
   Trên Windows dùng dấu `/` trong tên gói như trên. Dạng cũ có dấu `;` bị cmd cắt mất khi gọi file `.bat`.
3. **Biến môi trường** (User):
   - `JAVA_HOME` = `C:\Program Files\Microsoft\jdk-17…`
   - `ANDROID_HOME` = `%LOCALAPPDATA%\Android\Sdk`
   - `NDK_HOME` = `%ANDROID_HOME%\ndk\29.0.14206865`
4. **Rust targets**: `rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android`
5. **Máy ảo**:
   - Tạo: `avdmanager create avd -n OpenLiva_API36 -k "system-images;android-36;google_apis;x86_64" -d pixel_7`
     (gọi từ PowerShell/cmd)
   - Chạy: `emulator -avd OpenLiva_API36 -allow-host-audio`. Cờ `-allow-host-audio` cho máy ảo dùng micro của PC.

## Build và chạy

| Lệnh | Làm gì |
|---|---|
| `npm run android:check` | Chỉ kiểm tra Rust biên dịch được cho Android (vài giây, không cần máy ảo) |
| `npm run android` | Build APK debug x86_64 (cho máy ảo) |
| `npm run android:run` | Như trên + cài và mở trên máy ảo đang chạy |
| `npm run android:phone` | Build arm64 + cài và mở trên **điện thoại cắm USB** (bật "Gỡ lỗi USB" trong Tùy chọn nhà phát triển) |
| `npm run apk` | Bản release cho điện thoại, chép ra `release/` (nhanh hơn nhiều so với debug) |
| `node scripts/android.mjs --target all --release` | Một APK chạy mọi loại máy |

APK nằm ở `src-tauri/gen/android/app/build/outputs/apk/<kiến trúc>/<debug|release>/`. Có thể gửi file APK qua
Zalo/USB rồi cài trên điện thoại (cần cho phép "Cài ứng dụng không rõ nguồn gốc").

**Vì sao có `scripts/android.mjs` thay vì `tauri android build`?** Lệnh của Tauri tạo symbolic link tới file `.so`.
Windows chỉ cho phép việc này khi bật **Developer Mode** (Cài đặt → Hệ thống → Dành cho nhà phát triển). Script làm
đúng các bước đó nhưng **chép** file, nên chạy được cả khi chưa bật. Đã bật Developer Mode thì dùng
`npx tauri android dev` cũng được (tự tải lại khi sửa code).

**Gỡ lỗi giao diện trong app (bản debug)**: mở `chrome://inspect` trên Chrome máy tính khi máy ảo/điện thoại đang
chạy app, rồi bấm **inspect** ở trang `127.0.0.1:8787/admin`.

## Ký bản release

Chưa có key thì bản release được **ký tạm bằng key debug**: cài thử được, nhưng không dùng để phát hành hay đưa lên
Google Play. Để ký bằng key thật:

1. Tạo key (giữ file và mật khẩu cẩn thận; mất là không cập nhật được app đã phát hành):
   ```
   keytool -genkey -v -keystore openliva-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias openliva
   ```
2. Tạo `src-tauri/gen/android/keystore.properties` (đã nằm trong `.gitignore`, **không** đưa lên git):
   ```
   storeFile=../../../../openliva-release.jks
   storePassword=...
   keyAlias=openliva
   keyPassword=...
   ```
   `storeFile` tính từ thư mục `src-tauri/gen/android/`.

## Chưa làm

- **Mã hóa API key bằng Android Keystore.** Hiện key nằm dạng thường trong thư mục riêng của app.
- **Giọng dịch trên máy: giãn tốc độ nói (WSOLA) và đo độ trễ (EVS) như trình phát web.** Hiện chỉ đệm cố định và
  bỏ phần cũ khi dồn.
- **Một số app tự dừng phát** khi mất audio focus, thay vì nhỏ lại. Gặp app như vậy thì tắt "Tự giảm âm gốc" ở mục Nghe.
- **Chạy nền khi tắt màn hình với nguồn micro**: cần Foreground Service loại `microphone` cho micro.
- **Mở thư mục bản ghi** ra ứng dụng Tệp, chia sẻ file SRT/âm thanh.
- **Giao diện Admin cho màn hình nhỏ.** Hiện dùng được nhưng là bố cục máy tính co lại; vài dòng nhắc còn nói tới phím
  tắt Ctrl+Alt+T.
- **iOS.** Code đã sẵn đường cho mobile (`#[cfg(mobile)]`), nhưng chưa thử build.
