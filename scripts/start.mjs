// Chạy server production (không giao diện desktop) từ bản đã build: `npm run build` trước.
// Tham số thêm được chuyển thẳng cho openliva, cổng/thư mục dữ liệu đặt bằng biến môi trường (OPERATOR_PORT, DATA_DIR…).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exe = path.join(root, 'src-tauri', 'target', 'release', process.platform === 'win32' ? 'openliva.exe' : 'openliva');
if (!existsSync(exe)) {
  console.error(`Không thấy ${exe}. Chạy "npm run build" trước.`);
  process.exit(1);
}
const child = spawn(exe, ['--server', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
