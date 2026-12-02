import { STAGE_HEIGHT, STAGE_WIDTH, type OverlayStyle, type Sides } from './events.ts';

// Preset theo đặc tả G4, O2 (Noto Sans/Arial, chữ trắng đậm, nền đen mờ, lower third hai dòng).
// Mọi số đo px tính trên khung 1920×1080.

export const FONT_STACK = '"Noto Sans", "Be Vietnam Pro", Arial, "Segoe UI", sans-serif';

const sides = (top: number, right = top, bottom = top, left = right): Sides => ({ top, right, bottom, left });

const BASE: OverlayStyle = {
  version: 2,
  presetId: 'conference-lower-third',
  fontFamily: FONT_STACK,
  fontSizePx: 48,
  fontWeight: 700,
  italic: false,
  textColor: '#ffffff',
  lineHeight: 1.3,
  letterSpacingPx: 0,
  wordSpacingPx: 0,
  maxLines: 2,
  textAlign: 'center',
  outlineWidthPx: 0,
  outlineColor: '#000000',
  textShadow: true,
  highlightNew: true,
  highlightColor: '#ffe066',
  highlightMs: 1500,
  olderOpacity: 0.7,
  captionFlow: 'continuous',
  smoothScroll: true,
  backgroundColor: '#000000',
  backgroundOpacity: 0.6,
  borderRadiusPx: 12,
  padding: sides(18, 26),
  margin: sides(54, 134),
  vAlign: 'bottom',
  pageBackground: 'transparent',
};

export const PRESETS: Record<string, OverlayStyle> = {
  'conference-lower-third': { ...BASE },
  'led-high-contrast': {
    ...BASE,
    presetId: 'led-high-contrast',
    fontSizePx: 64,
    fontWeight: 800,
    textColor: '#ffeb3b',
    highlightColor: '#ffffff',
    lineHeight: 1.25,
    letterSpacingPx: 0.5,
    textShadow: false,
    backgroundOpacity: 0.85,
    borderRadiusPx: 0,
    padding: sides(20, 28),
    margin: sides(32, 38),
  },
  'subtitle-band': {
    ...BASE,
    presetId: 'subtitle-band',
    fontSizePx: 44,
    fontWeight: 600,
    lineHeight: 1.35,
    textShadow: false,
    backgroundOpacity: 1,
    borderRadiusPx: 0,
    padding: sides(16, 48),
    margin: sides(0),
    pageBackground: 'black',
  },
  'minimal-floating': {
    ...BASE,
    presetId: 'minimal-floating',
    fontSizePx: 40,
    fontWeight: 600,
    maxLines: 2,
    outlineWidthPx: 0,
    backgroundOpacity: 0.45,
    borderRadiusPx: 16,
    padding: sides(12, 22),
    margin: sides(48, 480, 64, 480),
  },
};

PRESETS['cinema-outline'] = {
  ...BASE,
  presetId: 'cinema-outline',
  fontSizePx: 52,
  fontWeight: 600,
  textColor: '#ffffff',
  outlineWidthPx: 3,
  outlineColor: '#000000',
  textShadow: true,
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(8, 16),
  margin: sides(54, 160, 64, 160),
};
PRESETS['news-left'] = {
  ...BASE,
  presetId: 'news-left',
  fontSizePx: 44,
  fontWeight: 700,
  textAlign: 'left',
  textColor: '#ffffff',
  textShadow: false,
  backgroundColor: '#0b3d91',
  backgroundOpacity: 0.92,
  borderRadiusPx: 6,
  padding: sides(16, 30),
  margin: sides(54, 520, 72, 96),
};
PRESETS['glass-light'] = {
  ...BASE,
  presetId: 'glass-light',
  fontSizePx: 44,
  fontWeight: 600,
  textColor: '#111827',
  highlightColor: '#1d4ed8',
  textShadow: false,
  backgroundColor: '#ffffff',
  backgroundOpacity: 0.86,
  borderRadiusPx: 22,
  padding: sides(16, 30),
  margin: sides(54, 260, 60, 260),
};
PRESETS['top-banner'] = {
  ...BASE,
  presetId: 'top-banner',
  fontSizePx: 42,
  fontWeight: 600,
  vAlign: 'top',
  textShadow: false,
  backgroundColor: '#111827',
  backgroundOpacity: 0.88,
  borderRadiusPx: 0,
  padding: sides(14, 40),
  margin: sides(0),
};
PRESETS['large-print'] = {
  ...BASE,
  presetId: 'large-print',
  fontSizePx: 76,
  fontWeight: 800,
  lineHeight: 1.2,
  textColor: '#ffffff',
  outlineWidthPx: 0,
  textShadow: false,
  backgroundColor: '#000000',
  backgroundOpacity: 0.92,
  borderRadiusPx: 8,
  padding: sides(18, 30),
  margin: sides(40, 60, 40, 60),
};

// ---- Bộ mẫu mở rộng (v0.4.1) — theo các chuẩn phụ đề phổ biến ----
// • Phát sóng (kiểu BBC/EBU): tối đa 2 dòng, nằm trong vùng an toàn ~10 % hai bên, không tô màu chữ mới.
// • Phim trực tuyến: không hộp nền, chữ trắng viền mảnh + bóng — đọc được trên mọi cảnh mà che ít nhất.
// • Tiếp cận (WCAG 2.x): tương phản ≥ 7:1, chữ to, giãn chữ/giãn từ cho người khó đọc, nền ấm giảm chói.

PRESETS['broadcast-standard'] = {
  ...BASE,
  presetId: 'broadcast-standard',
  fontSizePx: 46,
  fontWeight: 600,
  lineHeight: 1.25,
  textShadow: false,
  highlightNew: false,
  backgroundOpacity: 0.8,
  borderRadiusPx: 4,
  padding: sides(10, 22),
  margin: sides(54, 192, 60, 192),
};
PRESETS['streaming-clean'] = {
  ...BASE,
  presetId: 'streaming-clean',
  fontSizePx: 50,
  fontWeight: 500,
  outlineWidthPx: 2,
  outlineColor: '#000000',
  textShadow: true,
  highlightColor: '#fde68a',
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(6, 12),
  margin: sides(54, 240, 80, 240),
};
PRESETS['max-contrast'] = {
  ...BASE,
  presetId: 'max-contrast',
  fontSizePx: 58,
  fontWeight: 800,
  textColor: '#ffeb3b',
  highlightColor: '#ffffff',
  lineHeight: 1.22,
  textShadow: false,
  backgroundColor: '#000000',
  backgroundOpacity: 1,
  borderRadiusPx: 0,
  padding: sides(18, 28),
  margin: sides(40, 80, 40, 80),
};
PRESETS['easy-read'] = {
  ...BASE,
  presetId: 'easy-read',
  fontFamily: 'Verdana, "Noto Sans", sans-serif',
  fontSizePx: 46,
  fontWeight: 500,
  textColor: '#1f2937',
  lineHeight: 1.55,
  letterSpacingPx: 1,
  wordSpacingPx: 6,
  textShadow: false,
  highlightColor: '#b45309',
  highlightMs: 2000,
  olderOpacity: 0.6,
  backgroundColor: '#fdf6e3',
  backgroundOpacity: 0.96,
  borderRadiusPx: 14,
  padding: sides(18, 30),
  margin: sides(54, 200, 56, 200),
};
PRESETS['night-soft'] = {
  ...BASE,
  presetId: 'night-soft',
  fontSizePx: 46,
  fontWeight: 500,
  textColor: '#e5e7eb',
  highlightColor: '#93c5fd',
  olderOpacity: 0.55,
  textShadow: false,
  backgroundColor: '#0f172a',
  backgroundOpacity: 0.72,
  borderRadiusPx: 14,
  padding: sides(16, 28),
  margin: sides(54, 220, 56, 220),
};
PRESETS['brand-accent'] = {
  ...BASE,
  presetId: 'brand-accent',
  fontSizePx: 46,
  fontWeight: 700,
  textShadow: false,
  highlightColor: '#fcd34d',
  backgroundColor: '#4c1d95',
  backgroundOpacity: 0.9,
  borderRadiusPx: 18,
  padding: sides(16, 30),
  margin: sides(54, 220, 60, 220),
};
PRESETS['side-screen'] = {
  ...BASE,
  presetId: 'side-screen',
  fontSizePx: 68,
  fontWeight: 700,
  maxLines: 4,
  textAlign: 'left',
  lineHeight: 1.28,
  olderOpacity: 0.5,
  textShadow: false,
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(0),
  margin: sides(80, 110, 80, 110),
  vAlign: 'middle',
  pageBackground: 'black',
};
PRESETS['chroma-key'] = {
  ...BASE,
  presetId: 'chroma-key',
  fontSizePx: 52,
  fontWeight: 700,
  outlineWidthPx: 3,
  outlineColor: '#000000',
  textShadow: false,
  highlightNew: false,
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(8, 16),
  margin: sides(54, 160, 64, 160),
  pageBackground: 'chroma-green',
};
PRESETS['ticker-one-line'] = {
  ...BASE,
  presetId: 'ticker-one-line',
  fontSizePx: 40,
  fontWeight: 600,
  maxLines: 1,
  textAlign: 'left',
  textShadow: false,
  backgroundColor: '#000000',
  backgroundOpacity: 0.85,
  borderRadiusPx: 0,
  padding: sides(12, 32),
  margin: sides(0),
};
PRESETS['webinar-corner'] = {
  ...BASE,
  presetId: 'webinar-corner',
  fontSizePx: 34,
  fontWeight: 600,
  maxLines: 3,
  textAlign: 'left',
  lineHeight: 1.35,
  textShadow: false,
  backgroundColor: '#111827',
  backgroundOpacity: 0.82,
  borderRadiusPx: 14,
  padding: sides(14, 20),
  margin: sides(40, 48, 48, 1000),
};

// ---- Bộ mẫu theo tình huống (v0.5) ----
// Họp online / video trên web: dùng với app desktop (phụ đề nổi trong suốt trên mọi cửa sổ) hoặc OBS.
// Lề dưới chừa chỗ cho thanh công cụ Zoom/Meet/Teams (~120–150 px) và thanh điều khiển trình phát video (~90–130 px).

// Hội nghị lớn: hội trường hàng nghìn chỗ, người ngồi cuối phải đọc được.
PRESETS['grand-hall'] = {
  ...BASE,
  presetId: 'grand-hall',
  fontSizePx: 70,
  fontWeight: 800,
  lineHeight: 1.22,
  textShadow: false,
  highlightColor: '#ffd166',
  backgroundColor: '#05070d',
  backgroundOpacity: 0.84,
  borderRadiusPx: 10,
  padding: sides(18, 34),
  margin: sides(40, 110, 44, 110),
};
// Hội nghị khoa học / y khoa: slide dày biểu đồ — dải mảnh sát đáy, che ít.
PRESETS['scientific-slim'] = {
  ...BASE,
  presetId: 'scientific-slim',
  fontSizePx: 40,
  fontWeight: 600,
  textShadow: false,
  highlightColor: '#7dd3fc',
  backgroundColor: '#0b1f3a',
  backgroundOpacity: 0.8,
  borderRadiusPx: 10,
  padding: sides(12, 24),
  margin: sides(54, 300, 24, 300),
};
// Tọa đàm / panel: nhiều người nói xen nhau — 3 dòng canh trái để đọc lại câu trước.
PRESETS['panel-discussion'] = {
  ...BASE,
  presetId: 'panel-discussion',
  fontSizePx: 42,
  fontWeight: 600,
  maxLines: 3,
  textAlign: 'left',
  olderOpacity: 0.55,
  textShadow: false,
  backgroundColor: '#111827',
  backgroundOpacity: 0.8,
  borderRadiusPx: 14,
  padding: sides(16, 28),
  margin: sides(54, 240, 48, 240),
};
// Zoom / Google Meet / Teams: nằm trên thanh công cụ cuộc họp.
PRESETS['zoom-meeting'] = {
  ...BASE,
  presetId: 'zoom-meeting',
  fontSizePx: 38,
  fontWeight: 600,
  textShadow: false,
  highlightColor: '#93c5fd',
  backgroundColor: '#1f2937',
  backgroundOpacity: 0.86,
  borderRadiusPx: 14,
  padding: sides(12, 24),
  margin: sides(54, 360, 150, 360),
};
// Họp nhiều người (lưới camera): dải mảnh trên cùng, không che hàng mặt người phía dưới.
PRESETS['meeting-top-strip'] = {
  ...BASE,
  presetId: 'meeting-top-strip',
  fontSizePx: 34,
  fontWeight: 600,
  vAlign: 'top',
  textShadow: false,
  highlightColor: '#93c5fd',
  backgroundColor: '#0f172a',
  backgroundOpacity: 0.82,
  borderRadiusPx: 12,
  padding: sides(10, 22),
  margin: sides(18, 420, 54, 420),
};
// Phòng họp công ty: hộp trắng gọn, chữ xanh đen — hợp slide doanh nghiệp nền sáng.
PRESETS['corporate-clean'] = {
  ...BASE,
  presetId: 'corporate-clean',
  fontSizePx: 44,
  fontWeight: 600,
  textColor: '#0f172a',
  highlightColor: '#1f6feb',
  textShadow: false,
  backgroundColor: '#ffffff',
  backgroundOpacity: 0.93,
  borderRadiusPx: 12,
  padding: sides(16, 30),
  margin: sides(54, 240, 56, 240),
};
// Chia sẻ màn hình: cột bên phải 4 dòng, chừa trọn phần tài liệu đang trình bày.
PRESETS['screen-share-side'] = {
  ...BASE,
  presetId: 'screen-share-side',
  fontSizePx: 36,
  fontWeight: 600,
  maxLines: 4,
  textAlign: 'left',
  lineHeight: 1.35,
  olderOpacity: 0.6,
  textShadow: false,
  backgroundColor: '#111827',
  backgroundOpacity: 0.88,
  borderRadiusPx: 16,
  padding: sides(18, 22),
  margin: sides(120, 28, 120, 1000),
  vAlign: 'middle',
};
// Giao ban / hội chẩn bệnh viện: góc trên trái, chừa giữa màn cho phim X-quang, CT, hình ảnh.
PRESETS['medical-rounds'] = {
  ...BASE,
  presetId: 'medical-rounds',
  fontSizePx: 34,
  fontWeight: 600,
  maxLines: 3,
  textAlign: 'left',
  vAlign: 'top',
  textShadow: false,
  highlightColor: '#fde68a',
  backgroundColor: '#000000',
  backgroundOpacity: 0.78,
  borderRadiusPx: 10,
  padding: sides(12, 20),
  margin: sides(24, 900, 54, 40),
};
// Lớp học (máy chiếu, đèn sáng): chữ đen trên hộp trắng — đọc rõ nhất khi phòng không tắt đèn.
PRESETS['classroom-projector'] = {
  ...BASE,
  presetId: 'classroom-projector',
  fontSizePx: 56,
  fontWeight: 700,
  lineHeight: 1.28,
  textColor: '#111827',
  highlightColor: '#c2410c',
  textShadow: false,
  backgroundColor: '#ffffff',
  backgroundOpacity: 0.96,
  borderRadiusPx: 10,
  padding: sides(16, 30),
  margin: sides(36, 140, 40, 140),
};
// Khóa học online (Coursera, Udemy, edX…): từng câu như phụ đề video, nằm trên thanh điều khiển trình phát.
PRESETS['online-course'] = {
  ...BASE,
  presetId: 'online-course',
  fontSizePx: 44,
  fontWeight: 500,
  captionFlow: 'sentence',
  highlightNew: false,
  textShadow: false,
  backgroundOpacity: 0.6,
  borderRadiusPx: 6,
  padding: sides(8, 18),
  margin: sides(54, 300, 130, 300),
};
// Video trên web (YouTube, Vimeo, trang học…): nền đen sát chữ, gọn như phụ đề trình phát.
PRESETS['web-video'] = {
  ...BASE,
  presetId: 'web-video',
  fontSizePx: 42,
  fontWeight: 500,
  captionFlow: 'sentence',
  highlightNew: false,
  textShadow: false,
  backgroundColor: '#080808',
  backgroundOpacity: 0.75,
  borderRadiusPx: 4,
  padding: sides(6, 14),
  margin: sides(54, 320, 96, 320),
};
// Học ngoại ngữ: 4 dòng, câu cũ vẫn rõ để đọc lại, chữ mới sáng lâu hơn.
PRESETS['language-learning'] = {
  ...BASE,
  presetId: 'language-learning',
  fontSizePx: 44,
  fontWeight: 500,
  maxLines: 4,
  lineHeight: 1.45,
  olderOpacity: 0.85,
  highlightColor: '#fbbf24',
  highlightMs: 3000,
  textShadow: false,
  backgroundColor: '#0c2d48',
  backgroundOpacity: 0.88,
  borderRadiusPx: 16,
  padding: sides(16, 28),
  margin: sides(54, 220, 48, 220),
};
// Lớp thiếu nhi: chữ to, hộp vàng kem bo tròn, chữ mới màu cam.
PRESETS['kids-class'] = {
  ...BASE,
  presetId: 'kids-class',
  fontSizePx: 58,
  fontWeight: 800,
  lineHeight: 1.3,
  textColor: '#1f2937',
  highlightColor: '#ea580c',
  highlightMs: 2500,
  textShadow: false,
  backgroundColor: '#fef3c7',
  backgroundOpacity: 0.97,
  borderRadiusPx: 28,
  padding: sides(18, 32),
  margin: sides(40, 160, 44, 160),
};
// Lễ, thánh lễ, buổi giảng pháp: màn riêng nền đen, chữ ấm dịu giữa màn, không chói khi phòng tối.
PRESETS['worship-service'] = {
  ...BASE,
  presetId: 'worship-service',
  fontSizePx: 62,
  fontWeight: 600,
  maxLines: 3,
  lineHeight: 1.35,
  textColor: '#fdf6e3',
  highlightColor: '#fcd34d',
  olderOpacity: 0.5,
  textShadow: false,
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(0),
  margin: sides(100, 160, 100, 160),
  vAlign: 'middle',
  pageBackground: 'black',
};
// Sân khấu / biểu diễn (surtitle): màn trên sân khấu, từng câu một, không tô màu.
PRESETS['theatre-surtitles'] = {
  ...BASE,
  presetId: 'theatre-surtitles',
  fontSizePx: 58,
  fontWeight: 600,
  textColor: '#fff8e1',
  captionFlow: 'sentence',
  highlightNew: false,
  textShadow: false,
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(0),
  margin: sides(40, 80, 40, 80),
  vAlign: 'middle',
  pageBackground: 'black',
};
// Livestream game / giải trí: chữ viền dày ở trên giữa, tránh HUD ở các góc và đáy.
PRESETS['game-stream'] = {
  ...BASE,
  presetId: 'game-stream',
  fontSizePx: 38,
  fontWeight: 700,
  outlineWidthPx: 3,
  outlineColor: '#000000',
  textShadow: true,
  highlightColor: '#a5f3fc',
  backgroundOpacity: 0,
  borderRadiusPx: 0,
  padding: sides(6, 12),
  margin: sides(24, 420, 54, 420),
  vAlign: 'top',
};

type Bi = { vi: string; en: string };
/** Nhóm tình huống để lọc trong Overlay Studio. */
export type PresetCategory = 'conference' | 'meeting' | 'learning' | 'broadcast' | 'access' | 'screen' | 'stream' | 'community';
export const PRESET_CATEGORIES: { id: PresetCategory; name: Bi; hint: Bi }[] = [
  { id: 'conference', name: { vi: 'Hội nghị', en: 'Conference' }, hint: { vi: 'Phụ đề đè lên slide của diễn giả.', en: 'Captions over the speaker’s slides.' } },
  {
    id: 'meeting',
    name: { vi: 'Họp & họp online', en: 'Meetings & calls' },
    hint: {
      vi: 'Phòng họp công ty, Zoom, Google Meet, Teams, giao ban. Với họp online: dùng app OpenLiva cho Windows để phụ đề nổi trên cửa sổ cuộc họp.',
      en: 'Company meeting rooms, Zoom, Google Meet, Teams, ward rounds. For online calls use the OpenLiva Windows app to float captions over the call window.',
    },
  },
  {
    id: 'learning',
    name: { vi: 'Học tập', en: 'Learning' },
    hint: {
      vi: 'Lớp học, giảng đường, khóa học online (Coursera, Udemy, edX), YouTube và trang học trên web, học ngoại ngữ.',
      en: 'Classrooms, lecture halls, online courses (Coursera, Udemy, edX), YouTube and learning sites, language study.',
    },
  },
  { id: 'screen', name: { vi: 'Màn riêng / LED', en: 'Own screen / LED' }, hint: { vi: 'Màn hình chỉ để chiếu phụ đề, hoặc màn LED hội trường.', en: 'A screen just for captions, or a hall LED wall.' } },
  { id: 'broadcast', name: { vi: 'Phát sóng & video', en: 'Broadcast & video' }, hint: { vi: 'Ghi hình, truyền hình, dựng video sau sự kiện.', en: 'Recording, TV, post-event video.' } },
  { id: 'stream', name: { vi: 'Livestream & OBS', en: 'Livestream & OBS' }, hint: { vi: 'Webinar, livestream, bàn trộn hình.', en: 'Webinars, livestreams, vision mixers.' } },
  {
    id: 'community',
    name: { vi: 'Lễ & sân khấu', en: 'Ceremony & stage' },
    hint: { vi: 'Nhà thờ, chùa, lễ cưới, nhà hát, biểu diễn — màn riêng, phòng tối.', en: 'Churches, temples, weddings, theatres, performances — own screen, dark room.' },
  },
  { id: 'access', name: { vi: 'Dễ đọc & tiếp cận', en: 'Readability & access' }, hint: { vi: 'Người lớn tuổi, thị lực kém, khó đọc chữ.', en: 'Older viewers, low vision, reading difficulties.' } },
];

export const PRESET_META: Record<string, { name: Bi; description: Bi; tags: Bi[]; category: PresetCategory }> = {
  'conference-lower-third': {
    name: { vi: 'Hội nghị — dải dưới', en: 'Conference lower third' },
    description: { vi: 'Chữ trắng, nền đen mờ ở đáy slide. Lựa chọn an toàn.', en: 'White text on a soft dark box at the bottom. Safe default.' },
    tags: [{ vi: 'Mặc định', en: 'Default' }],
    category: 'conference',
  },
  'cinema-outline': {
    name: { vi: 'Điện ảnh — viền chữ', en: 'Cinema outline' },
    description: { vi: 'Không nền, chữ có viền đen. Che slide ít nhất.', en: 'No box, outlined letters. Covers the least of the slide.' },
    tags: [{ vi: 'Trong suốt', en: 'Clear' }],
    category: 'broadcast',
  },
  'led-high-contrast': {
    name: { vi: 'Màn LED tương phản cao', en: 'LED high contrast' },
    description: { vi: 'Chữ vàng lớn, nền gần đặc, cho hội trường sáng.', en: 'Large yellow text, near-solid box, for bright halls.' },
    tags: [{ vi: 'Phòng sáng', en: 'Bright room' }],
    category: 'screen',
  },
  'glass-light': {
    name: { vi: 'Kính sáng', en: 'Light glass' },
    description: { vi: 'Hộp trắng bo tròn, chữ đậm tối. Hợp slide nền sáng.', en: 'Rounded white box, dark text. Suits light slides.' },
    tags: [{ vi: 'Slide sáng', en: 'Light slides' }],
    category: 'conference',
  },
  'news-left': {
    name: { vi: 'Bản tin — góc trái', en: 'Newsroom left' },
    description: { vi: 'Hộp xanh đậm canh trái như truyền hình.', en: 'Left-aligned deep-blue box, broadcast style.' },
    tags: [{ vi: 'Truyền hình', en: 'Broadcast' }],
    category: 'broadcast',
  },
  'subtitle-band': {
    name: { vi: 'Dải phụ đề nền đen', en: 'Black subtitle band' },
    description: { vi: 'Dải tràn ngang ở đáy, dùng cho màn hình riêng.', en: 'Full-width band at the bottom, for a dedicated screen.' },
    tags: [{ vi: 'Màn riêng', en: 'Own screen' }],
    category: 'screen',
  },
  'top-banner': {
    name: { vi: 'Dải trên cùng', en: 'Top banner' },
    description: { vi: 'Dải tràn ngang ở đỉnh, nhường đáy cho tên diễn giả.', en: 'Full-width band at the top, leaves the bottom free.' },
    tags: [{ vi: 'Phía trên', en: 'Top' }],
    category: 'conference',
  },
  'minimal-floating': {
    name: { vi: 'Gọn nhẹ', en: 'Minimal floating' },
    description: { vi: 'Hộp nhỏ, nền mờ nhẹ, ít che slide.', en: 'Small, light box that barely covers the slide.' },
    tags: [{ vi: 'Nhỏ gọn', en: 'Compact' }],
    category: 'conference',
  },
  'large-print': {
    name: { vi: 'Chữ lớn dễ đọc', en: 'Large print' },
    description: { vi: 'Chữ rất to cho người xem ở xa hoặc thị lực kém.', en: 'Very large text for distant or low-vision viewers.' },
    tags: [{ vi: 'Tiếp cận', en: 'Accessible' }],
    category: 'access',
  },
  'night-soft': {
    name: { vi: 'Hội trường tối — dịu mắt', en: 'Dark hall — soft' },
    description: { vi: 'Chữ xám sáng trên nền xanh đen mờ: không chói khi đèn phòng tắt.', en: 'Light-grey text on a soft navy box: no glare with the lights down.' },
    tags: [{ vi: 'Phòng tối', en: 'Dark room' }],
    category: 'conference',
  },
  'brand-accent': {
    name: { vi: 'Màu thương hiệu sự kiện', en: 'Event brand colour' },
    description: { vi: 'Hộp tím đậm bo tròn, chữ mới màu vàng. Đổi màu nền theo nhận diện sự kiện.', en: 'Rounded deep-purple box, new words in gold. Swap the box colour for your brand.' },
    tags: [{ vi: 'Thương hiệu', en: 'Brand' }],
    category: 'conference',
  },
  'side-screen': {
    name: { vi: 'Màn phụ cạnh sân khấu', en: 'Stage side screen' },
    description: { vi: 'Nền đen, 4 dòng chữ rất to giữa màn, câu cũ mờ dần. Cho TV/LED đặt riêng.', en: 'Black page, 4 very large lines centred, older lines fade. For a dedicated TV/LED.' },
    tags: [{ vi: 'Màn riêng', en: 'Own screen' }],
    category: 'screen',
  },
  'max-contrast': {
    name: { vi: 'Tương phản tối đa', en: 'Maximum contrast' },
    description: { vi: 'Vàng trên đen đặc (vượt chuẩn WCAG AAA 7:1). Hợp màn LED và hội trường sáng.', en: 'Yellow on solid black (beyond WCAG AAA 7:1). For LED walls and bright halls.' },
    tags: [{ vi: 'WCAG AAA', en: 'WCAG AAA' }],
    category: 'screen',
  },
  'broadcast-standard': {
    name: { vi: 'Chuẩn phát sóng', en: 'Broadcast standard' },
    description: { vi: 'Theo thói quen phụ đề truyền hình: 2 dòng, trong vùng an toàn 10 %, không tô màu chữ.', en: 'TV subtitle conventions: 2 lines, inside the 10 % safe area, no highlight.' },
    tags: [{ vi: 'Truyền hình', en: 'TV' }],
    category: 'broadcast',
  },
  'streaming-clean': {
    name: { vi: 'Phim trực tuyến', en: 'Streaming clean' },
    description: { vi: 'Không hộp, chữ trắng viền mảnh + bóng như phụ đề phim. Hợp ghi hình rồi đăng lại.', en: 'No box, white text with a thin outline and shadow, film-style. Great for recorded video.' },
    tags: [{ vi: 'Video', en: 'Video' }],
    category: 'broadcast',
  },
  'webinar-corner': {
    name: { vi: 'Góc màn hình (webinar)', en: 'Webinar corner' },
    description: { vi: 'Hộp nhỏ 3 dòng ở góc phải dưới, chừa chỗ cho slide và khung camera.', en: 'Small 3-line box bottom right, leaving room for slides and the camera.' },
    tags: [{ vi: 'Webinar', en: 'Webinar' }],
    category: 'stream',
  },
  'ticker-one-line': {
    name: { vi: 'Một dòng chạy chữ', en: 'One-line ticker' },
    description: { vi: 'Dải 1 dòng sát đáy, chữ chạy liên tục. Che ít nhất cho livestream.', en: 'A single line at the very bottom, rolling continuously. Minimal cover for streams.' },
    tags: [{ vi: '1 dòng', en: '1 line' }],
    category: 'stream',
  },
  'chroma-key': {
    name: { vi: 'Phông xanh (bàn trộn hình)', en: 'Chroma key' },
    description: { vi: 'Nền xanh lá để tách nền trên bàn trộn hình không nhận alpha; chữ trắng viền đen.', en: 'Green page for vision mixers without alpha; white text with a black outline.' },
    tags: [{ vi: 'Chroma', en: 'Chroma' }],
    category: 'stream',
  },
  'easy-read': {
    name: { vi: 'Dễ đọc — chữ thoáng', en: 'Easy read' },
    description: { vi: 'Verdana giãn chữ và giãn từ, nền kem ấm giảm chói. Cho người khó đọc, người lớn tuổi.', en: 'Verdana with wider letter and word spacing on a warm cream box. For dyslexic and older readers.' },
    tags: [{ vi: 'Dễ đọc', en: 'Easy read' }],
    category: 'access',
  },
  // ---- v0.5: theo tình huống ----
  'grand-hall': {
    name: { vi: 'Hội nghị lớn — nghìn chỗ', en: 'Grand hall — 1,000+ seats' },
    description: { vi: 'Chữ rất to, đậm, nền gần đặc: hàng ghế cuối vẫn đọc được trên màn chính.', en: 'Very large bold text on a near-solid box: readable from the back row.' },
    tags: [{ vi: 'Hội trường lớn', en: 'Large hall' }],
    category: 'conference',
  },
  'scientific-slim': {
    name: { vi: 'Hội nghị khoa học / y khoa', en: 'Scientific / medical congress' },
    description: { vi: 'Dải xanh đậm mảnh sát đáy, che ít biểu đồ và bảng số liệu trên slide.', en: 'Slim navy band at the very bottom; leaves charts and tables visible.' },
    tags: [{ vi: 'Slide dày chữ', en: 'Dense slides' }],
    category: 'conference',
  },
  'panel-discussion': {
    name: { vi: 'Tọa đàm / panel', en: 'Panel discussion' },
    description: { vi: '3 dòng canh trái, câu trước mờ dần: theo kịp khi nhiều người nói xen nhau.', en: '3 left-aligned lines, older lines fade: easy to follow when speakers overlap.' },
    tags: [{ vi: 'Nhiều diễn giả', en: 'Many speakers' }],
    category: 'conference',
  },
  'zoom-meeting': {
    name: { vi: 'Zoom / Google Meet / Teams', en: 'Zoom / Google Meet / Teams' },
    description: { vi: 'Hộp gọn nằm ngay trên thanh công cụ cuộc họp. Dùng với app desktop (phụ đề nổi) hoặc OBS.', en: 'Compact box just above the call toolbar. Use with the desktop app (floating captions) or OBS.' },
    tags: [{ vi: 'Họp online', en: 'Online call' }],
    category: 'meeting',
  },
  'meeting-top-strip': {
    name: { vi: 'Họp nhiều người — dải trên', en: 'Gallery view — top strip' },
    description: { vi: 'Dải mảnh trên cùng, không che lưới camera và tên người tham dự.', en: 'Slim strip at the top, clear of the camera grid and names.' },
    tags: [{ vi: 'Lưới camera', en: 'Camera grid' }],
    category: 'meeting',
  },
  'corporate-clean': {
    name: { vi: 'Phòng họp công ty', en: 'Company boardroom' },
    description: { vi: 'Hộp trắng gọn, chữ xanh đen, chữ mới xanh dương. Hợp TV phòng họp và slide nền sáng.', en: 'Clean white box, navy text, new words in blue. For meeting-room TVs and light slides.' },
    tags: [{ vi: 'Doanh nghiệp', en: 'Business' }],
    category: 'meeting',
  },
  'screen-share-side': {
    name: { vi: 'Chia sẻ màn hình — cột phải', en: 'Screen share — right column' },
    description: { vi: 'Cột 4 dòng bên phải, chừa trọn tài liệu, bảng tính, code đang trình bày.', en: '4-line column on the right, leaving documents, sheets and code in view.' },
    tags: [{ vi: 'Trình bày', en: 'Presenting' }],
    category: 'meeting',
  },
  'medical-rounds': {
    name: { vi: 'Giao ban / hội chẩn', en: 'Ward rounds / case review' },
    description: { vi: 'Góc trên trái, chừa giữa màn cho phim X-quang, CT, hình ảnh nội soi.', en: 'Top-left corner, leaving the centre free for X-ray, CT and scope images.' },
    tags: [{ vi: 'Bệnh viện', en: 'Hospital' }],
    category: 'meeting',
  },
  'classroom-projector': {
    name: { vi: 'Lớp học — máy chiếu', en: 'Classroom projector' },
    description: { vi: 'Chữ đen to trên hộp trắng: rõ nhất khi lớp không tắt đèn. Chữ mới màu cam.', en: 'Large black text on white: clearest with the room lights on. New words in orange.' },
    tags: [{ vi: 'Phòng sáng', en: 'Lights on' }],
    category: 'learning',
  },
  'online-course': {
    name: { vi: 'Khóa học online', en: 'Online course' },
    description: { vi: 'Coursera, Udemy, edX…: từng câu như phụ đề video, nằm trên thanh điều khiển trình phát.', en: 'Coursera, Udemy, edX…: one sentence at a time like video subtitles, above the player controls.' },
    tags: [{ vi: 'Tự học', en: 'Self-study' }],
    category: 'learning',
  },
  'web-video': {
    name: { vi: 'YouTube / video trên web', en: 'YouTube / web video' },
    description: { vi: 'Nền đen sát chữ, gọn như phụ đề của trình phát video. Hợp YouTube, Vimeo, trang học.', en: 'Tight black backing like a video player’s captions. For YouTube, Vimeo, learning sites.' },
    tags: [{ vi: 'Video web', en: 'Web video' }],
    category: 'learning',
  },
  'language-learning': {
    name: { vi: 'Học ngoại ngữ', en: 'Language learning' },
    description: { vi: '4 dòng, câu cũ vẫn rõ để đọc lại, chữ mới sáng lâu hơn để kịp ghi nhớ.', en: '4 lines, older lines stay clear for re-reading, new words glow longer.' },
    tags: [{ vi: 'Đọc lại', en: 'Re-read' }],
    category: 'learning',
  },
  'kids-class': {
    name: { vi: 'Lớp thiếu nhi', en: 'Kids’ class' },
    description: { vi: 'Chữ to đậm trên hộp vàng kem bo tròn, chữ mới màu cam vui mắt.', en: 'Big bold text on a rounded cream box, new words in cheerful orange.' },
    tags: [{ vi: 'Thiếu nhi', en: 'Kids' }],
    category: 'learning',
  },
  'game-stream': {
    name: { vi: 'Livestream game / giải trí', en: 'Gaming / entertainment stream' },
    description: { vi: 'Chữ viền dày ở trên giữa, tránh HUD ở các góc và thanh máu ở đáy.', en: 'Thick-outlined text top centre, clear of corner HUDs and bottom health bars.' },
    tags: [{ vi: 'Game', en: 'Gaming' }],
    category: 'stream',
  },
  'worship-service': {
    name: { vi: 'Lễ — nhà thờ, chùa', en: 'Worship service' },
    description: { vi: 'Màn riêng nền đen, 3 dòng chữ ấm dịu giữa màn: không chói khi phòng tối.', en: 'Own black screen, 3 warm lines centred: no glare in a dim room.' },
    tags: [{ vi: 'Phòng tối', en: 'Dim room' }],
    category: 'community',
  },
  'theatre-surtitles': {
    name: { vi: 'Sân khấu — phụ đề trên cao', en: 'Theatre surtitles' },
    description: { vi: 'Màn đen trên sân khấu, từng câu một, chữ kem không tô màu. Hợp kịch, nhạc kịch, biểu diễn.', en: 'Black screen above the stage, one sentence at a time in cream. For plays, musicals, performances.' },
    tags: [{ vi: 'Biểu diễn', en: 'Performance' }],
    category: 'community',
  },
};

/** Mẫu hiện ở trang Bắt đầu: mỗi tình huống hay gặp một mẫu. Overlay Studio hiện tất cả. */
export const FEATURED_PRESETS = ['conference-lower-third', 'grand-hall', 'zoom-meeting', 'classroom-projector', 'web-video', 'side-screen'];

/** Thứ tự hiển thị mẫu có sẵn: theo nhóm tình huống, trong nhóm giữ thứ tự khai báo (mẫu mặc định đứng đầu). */
export const PRESET_ORDER = PRESET_CATEGORIES.flatMap((c) => Object.keys(PRESET_META).filter((id) => PRESET_META[id]!.category === c.id));

export const DEFAULT_PRESET_ID = 'conference-lower-third';

export function defaultStyle(): OverlayStyle {
  return structuredClone(PRESETS[DEFAULT_PRESET_ID]!);
}

const num = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : def);

/**
 * Chuyển style đã lưu (kể cả dạng v1: paddingPx/bottomOffsetPct/widthPct) sang dạng v2 đầy đủ trường.
 * Không kiểm tra miền giá trị — server vẫn validate bằng zod sau bước này.
 */
export function migrateStyle(input: unknown): OverlayStyle {
  const base = defaultStyle();
  if (!input || typeof input !== 'object') return base;
  const s = input as Record<string, unknown>;
  if (s.version === 2) {
    return {
      ...base,
      ...(s as Partial<OverlayStyle>),
      padding: { ...base.padding, ...(s.padding as Partial<Sides> | undefined) },
      margin: { ...base.margin, ...(s.margin as Partial<Sides> | undefined) },
      version: 2,
    };
  }
  // v1 → v2
  const { paddingPx, bottomOffsetPct, widthPct, ...rest } = s;
  const p = num(paddingPx, 18);
  const side = Math.round(((100 - num(widthPct, 86)) / 2 / 100) * STAGE_WIDTH);
  const bottom = Math.round((num(bottomOffsetPct, 5) / 100) * STAGE_HEIGHT);
  return {
    ...base,
    ...(rest as Partial<OverlayStyle>),
    version: 2,
    padding: sides(p, Math.round(p * 1.4)),
    margin: { top: 54, right: side, bottom, left: side },
    vAlign: 'bottom',
  };
}
