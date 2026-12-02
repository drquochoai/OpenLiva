import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// Giao diện web (Admin / Overlay / Watch). Khi dev: Vite ở cổng 5173 chuyển tiếp API/WS về server 8787.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    // Cờ SVG luôn là file riêng (chỉ tải khi hiện), không nhúng base64 vào JS.
    assetsInlineLimit: (file) => (file.includes('flag-icons') ? false : undefined),
  },
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      // changeOrigin: đổi Host thành 127.0.0.1:8787. Server chặn Host sai cổng (chống DNS rebinding),
      // thiếu dòng này thì WS bị 403 và Vite báo "ws proxy error: write ECONNABORTED".
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true, changeOrigin: true },
    },
  },
});
