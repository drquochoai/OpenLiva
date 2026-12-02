import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminPage } from './pages/Admin.tsx';
import { OverlayPage } from './pages/Overlay.tsx';
import { AudiencePage } from './pages/Audience.tsx';
import { PinPage } from './pages/Pin.tsx';
import { AboutPage } from './admin/tabs/GuideTab.tsx';
// Font đóng gói sẵn (có bộ ký tự tiếng Việt) để overlay hiển thị đúng dấu cả khi không có Internet.
import '@fontsource/noto-sans/400.css';
import '@fontsource/noto-sans/500.css';
import '@fontsource/noto-sans/600.css';
import '@fontsource/noto-sans/700.css';
import '@fontsource/noto-sans/800.css';
import './styles.css';
import './styles-v2.css';
import { useUiLang } from './i18n.tsx';
import { applyTheme } from './admin/theme.tsx';

// Định tuyến tối giản: trang Admin là SPA để chuyển mục không làm dừng việc thu âm (đặc tả O6).
function App() {
  useUiLang(); // đổi VI/EN → vẽ lại toàn bộ (không remount)
  const p = location.pathname;
  if (p.startsWith('/overlay')) return <OverlayPage />;
  // Một trang khán giả, hai tab (Nghe / Đọc). Đường dẫn cũ /watch, /listen vẫn dùng được (mở sẵn tab tương ứng).
  if (p.startsWith('/watch')) return <AudiencePage initial="read" />;
  if (p.startsWith('/listen')) return <AudiencePage initial="listen" />;
  // Phương án B: máy diễn giả nối máy chiếu → phụ đề nổi (Picture-in-Picture) lấy chữ từ máy Admin.
  if (p.startsWith('/pin')) return <PinPage />;
  // Giới thiệu + hướng dẫn người nghe + tác giả — công khai, mở được qua LAN.
  if (p.startsWith('/about')) return <AboutPage />;
  if (p.startsWith('/join')) return <AudiencePage initial={null} />;
  return <AdminPage />;
}

if (location.pathname.startsWith('/overlay')) document.body.classList.add('is-overlay');
// Theme (sáng/tối, màu nhấn) chỉ áp cho trang Admin — màn chiếu và trang khán giả giữ nguyên.
if (!/^\/(overlay|watch|listen|pin|about|join)/.test(location.pathname)) applyTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
