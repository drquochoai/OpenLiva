// Đóng gói bản Rust/Tauri vào thư mục release/ và báo kích thước.
//   node scripts/package-app.mjs              → chỉ bản portable (chép target/release/openliva[.exe])
//   node scripts/package-app.mjs --installer  → thêm bản cài do `tauri build` tạo (NSIS / DMG / AppImage / DEB)
//   node scripts/package-app.mjs --setup-only → chỉ bản cài
// Bản portable: file tên có "Portable" → dữ liệu nằm ở thư mục OpenLiva-data cạnh file .exe (chép sang USB là mang theo được).
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const win = process.platform === 'win32';
const relDir = path.join(root, 'src-tauri', 'target', 'release');
const src = path.join(relDir, win ? 'openliva.exe' : 'openliva');
if (!existsSync(src)) {
  console.error(`Không thấy ${src}. Chạy "npm run build".`);
  process.exit(1);
}
const outDir = path.join(root, 'release');
mkdirSync(outDir, { recursive: true });
const mb = (f) => (statSync(f).size / 1024 / 1024).toFixed(1);

const plat = win ? '' : `-${process.platform}-${process.arch}`;
const setupOnly = process.argv.includes('--setup-only');
const dst = path.join(outDir, `OpenLiva-Portable-${version}${plat}${win ? '.exe' : ''}`);
if (!setupOnly) {
  copyFileSync(src, dst);
  console.log(`Bản portable: ${dst} (${mb(dst)} MB)`);
}

if (setupOnly || process.argv.includes('--installer')) {
  const bundle = path.join(relDir, 'bundle');
  const wanted = /\.(exe|msi|dmg|AppImage|deb|rpm)$/;
  let n = 0;
  for (const kind of existsSync(bundle) ? readdirSync(bundle) : []) {
    const dir = path.join(bundle, kind);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) {
      if (!wanted.test(f) || !f.includes(version)) continue;
      const out = path.join(outDir, f);
      copyFileSync(path.join(dir, f), out);
      console.log(`Bản cài (${kind}): ${out} (${mb(out)} MB)`);
      n++;
    }
  }
  if (!n) {
    console.error(`Không thấy bản cài ${version} trong ${bundle}. Chạy "npm run win:setup".`);
    process.exit(1);
  }
}
