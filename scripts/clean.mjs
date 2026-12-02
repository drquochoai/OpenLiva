// Xoá các thứ build sinh ra (tạo lại được): dist/, src-tauri/gen/schemas, và thư mục build Rust.
//   node scripts/clean.mjs        → dist/ + gen/ + target/debug (giữ bản release để khỏi build lại 5 phút)
//   node scripts/clean.mjs --all  → xoá cả src-tauri/target (cargo clean)
// KHÔNG đụng tới release/ (bản phát hành + OpenLiva-data chứa key/bản ghi của bản portable) và data/.
import { rmSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const all = process.argv.includes('--all');
const targets = ['dist', 'src-tauri/gen/schemas', all ? 'src-tauri/target' : 'src-tauri/target/debug'];
for (const rel of targets) {
  const p = path.join(root, rel);
  if (!existsSync(p)) continue;
  rmSync(p, { recursive: true, force: true });
  console.log(`Đã xoá ${rel}`);
}
