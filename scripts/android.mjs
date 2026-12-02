#!/usr/bin/env node
// Build app Android KHÔNG cần symbolic link (Windows chưa bật Developer Mode thì `tauri android build` báo
// "Creation symbolic link is not allowed"). Làm đúng các bước Tauri làm, nhưng CHÉP file .so thay vì symlink:
//   1. build giao diện web (nhúng vào thư viện Rust)
//   2. cargo build thư viện cho từng kiến trúc bằng NDK
//   3. chép libopenliva_lib.so vào gen/android/app/src/main/jniLibs/<abi>/
//   4. Gradle đóng gói APK, bỏ qua bước build Rust của Gradle (đã làm ở bước 2)
//   5. (--run) cài lên máy ảo / điện thoại đang cắm và mở app
//
// Dùng:  node scripts/android.mjs [--target x86_64|aarch64|armv7|i686|all] [--release] [--run] [--check]
//   --check: chỉ `cargo check` thư viện Rust cho Android (nhanh, không cần JDK/Gradle/máy ảo).
//   Mặc định: --target x86_64 (máy ảo trên PC), bản debug.
//   Điện thoại thật gần như luôn là aarch64.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const tauriDir = join(root, 'src-tauri');
const androidDir = join(tauriDir, 'gen', 'android');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

// target Gradle (targetList) → triple Rust, ABI Android, tên biến thể Gradle (archList), tiền tố clang của NDK
const TARGETS = {
  aarch64: { triple: 'aarch64-linux-android', abi: 'arm64-v8a', arch: 'arm64', clang: 'aarch64-linux-android' },
  armv7: { triple: 'armv7-linux-androideabi', abi: 'armeabi-v7a', arch: 'arm', clang: 'armv7a-linux-androideabi' },
  i686: { triple: 'i686-linux-android', abi: 'x86', arch: 'x86', clang: 'i686-linux-android' },
  x86_64: { triple: 'x86_64-linux-android', abi: 'x86_64', arch: 'x86_64', clang: 'x86_64-linux-android' },
};
const MIN_SDK = 24; // khớp minSdk trong gen/android/app/build.gradle.kts

const release = flag('--release');
const profile = release ? 'release' : 'debug';
const want = opt('--target', 'x86_64');
const targets = want === 'all' ? Object.keys(TARGETS) : want.split(',');
for (const t of targets) if (!TARGETS[t]) fail(`Không biết target "${t}". Chọn: ${Object.keys(TARGETS).join(', ')}, all`);

const win = process.platform === 'win32';
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (win ? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : join(homedir(), 'Android', 'Sdk'));
const ndk = process.env.NDK_HOME || newestNdk(sdk);
if (!existsSync(sdk)) fail(`Không thấy Android SDK ở ${sdk}. Đặt biến ANDROID_HOME.`);
if (!ndk || !existsSync(ndk)) fail('Không thấy Android NDK. Đặt biến NDK_HOME hoặc cài "ndk/<phiên bản>" bằng sdkmanager.');
const checkOnly = flag('--check');
if (!checkOnly && !process.env.JAVA_HOME) fail('Chưa đặt JAVA_HOME (cần JDK 17).');

const host = win ? 'windows-x86_64' : process.platform === 'darwin' ? 'darwin-x86_64' : 'linux-x86_64';
const toolchain = join(ndk, 'toolchains', 'llvm', 'prebuilt', host, 'bin');
const ext = win ? '.cmd' : '';
const exe = win ? '.exe' : '';

function newestNdk(sdkDir) {
  const d = join(sdkDir, 'ndk');
  if (!existsSync(d)) return null;
  const v = readdirSync(d).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return v.length ? join(d, v[v.length - 1]) : null;
}

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

function run(cmd, cmdArgs, opts = {}) {
  console.log(`\n▶ ${cmd} ${cmdArgs.join(' ')}`);
  // Windows: npm/gradlew là file .cmd/.bat nên cần shell; ghép sẵn thành MỘT chuỗi (có ngoặc kép khi có dấu cách)
  // thay vì truyền mảng kèm shell:true (Node cảnh báo DEP0190 vì mảng không được thoát ký tự).
  const quote = (x) => (/[\s"]/.test(x) ? `"${x.replace(/"/g, '\\"')}"` : x);
  const r = win
    ? spawnSync([cmd, ...cmdArgs].map(quote).join(' '), { stdio: 'inherit', shell: true, ...opts })
    : spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
  if (r.status !== 0) fail(`Lệnh thất bại (mã ${r.status}): ${cmd}`);
}

// 1. Giao diện web (nhúng vào thư viện Rust; --check không cần)
if (!checkOnly) run('npm', ['run', 'build:web'], { cwd: root });

// 2–3. Thư viện Rust cho từng kiến trúc
for (const t of targets) {
  const { triple, abi, clang } = TARGETS[t];
  const key = triple.replace(/-/g, '_');
  const cc = join(toolchain, `${clang}${MIN_SDK}-clang${ext}`);
  const env = {
    ...process.env,
    [`CC_${key}`]: cc,
    [`CXX_${key}`]: join(toolchain, `${clang}${MIN_SDK}-clang++${ext}`),
    [`AR_${key}`]: join(toolchain, `llvm-ar${exe}`),
    [`RANLIB_${key}`]: join(toolchain, `llvm-ranlib${exe}`),
    [`CARGO_TARGET_${key.toUpperCase()}_LINKER`]: cc,
    // wry sinh các file Kotlin cầu nối WebView vào project (giống khi chạy qua `tauri android build`).
    WRY_ANDROID_PACKAGE: 'vn.openliva.app',
    WRY_ANDROID_LIBRARY: 'openliva_lib',
    WRY_ANDROID_KOTLIN_FILES_OUT_DIR: join(androidDir, 'app', 'src', 'main', 'java', 'vn', 'openliva', 'app', 'generated'),
  };
  const cargoArgs = [checkOnly ? 'check' : 'build', '--manifest-path', join(tauriDir, 'Cargo.toml'), '--lib', '--target', triple];
  if (release) cargoArgs.push('--release', '--features', 'custom-protocol');
  run('cargo', cargoArgs, { cwd: root, env });
  if (checkOnly) continue;

  const so = join(tauriDir, 'target', triple, profile, 'libopenliva_lib.so');
  const destDir = join(androidDir, 'app', 'src', 'main', 'jniLibs', abi);
  mkdirSync(destDir, { recursive: true });
  copyFileSync(so, join(destDir, 'libopenliva_lib.so'));
  console.log(`  ↳ đã chép ${so} → ${destDir}`);
}

if (checkOnly) {
  console.log(`
✔ Rust biên dịch được cho: ${targets.join(', ')}`);
  process.exit(0);
}

// Phiên bản APK lấy từ package.json (bình thường do `tauri android build` ghi, nhưng script này không gọi lệnh đó).
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const [major, minor, patch] = version.split('.').map(Number);
writeFileSync(
  join(androidDir, 'app', 'tauri.properties'),
  `// THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\ntauri.android.versionName=${version}\ntauri.android.versionCode=${major * 1000000 + minor * 1000 + patch}`,
);

// 4. Gradle. Một kiến trúc → biến thể riêng (APK nhỏ); nhiều kiến trúc → biến thể "universal".
const P = profile[0].toUpperCase() + profile.slice(1);
const single = targets.length === 1 ? TARGETS[targets[0]] : null;
const variant = single ? single.arch.replace(/^./, (c) => c.toUpperCase()) : 'Universal';
const gradleArgs = [
  `assemble${variant}${P}`,
  `-PtargetList=${targets.join(',')}`,
  `-ParchList=${targets.map((t) => TARGETS[t].arch).join(',')}`,
  `-PabiList=${targets.map((t) => TARGETS[t].abi).join(',')}`,
  ...targets.flatMap((t) => ['-x', `rustBuild${TARGETS[t].arch.replace(/^./, (c) => c.toUpperCase())}${P}`]),
];
run(join(androidDir, win ? 'gradlew.bat' : 'gradlew'), gradleArgs, { cwd: androidDir });

const flavor = single ? single.arch : 'universal';
const apkDir = join(androidDir, 'app', 'build', 'outputs', 'apk', flavor, profile);
const apk = readdirSync(apkDir).find((f) => f.endsWith('.apk'));
const apkPath = join(apkDir, apk);
console.log(`\n✔ APK: ${apkPath}`);
if (release) {
  mkdirSync(join(root, 'release'), { recursive: true });
  const out = join(root, 'release', `OpenLiva-${version}-${flavor}.apk`);
  copyFileSync(apkPath, out);
  console.log(`✔ Đã chép ra: ${out}`);
}
if (release && !existsSync(join(androidDir, 'keystore.properties'))) {
  console.log('  (Chưa có gen/android/keystore.properties → APK được ký TẠM bằng key debug: cài thử được, KHÔNG dùng để phát hành. Xem docs/android.md.)');
}

// 5. Cài và mở
if (flag('--run')) {
  const adb = join(sdk, 'platform-tools', `adb${exe}`);
  run(adb, ['install', '-r', apkPath]);
  run(adb, ['shell', 'am', 'start', '-n', 'vn.openliva.app/.MainActivity']);
}
