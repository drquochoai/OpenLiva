import { STAGE_WIDTH, type OverlayStyle } from '../../../../src/shared/events.ts';

// Chữ mẫu cho khung xem trước: đủ dài để LẤP ĐẦY đúng "Số dòng tối đa" đang chọn,
// để người dùng thấy hộp phụ đề thật sự trông thế nào khi chạy 2–4 dòng.

const SENTENCES = {
  vi: [
    'Tỷ lệ tử vong trong 30 ngày là 1,6%; rung nhĩ sau mổ gặp ở 18% bệnh nhân được sửa van hai lá.',
    'Thời gian nằm viện trung bình giảm từ bảy xuống còn bốn ngày so với mổ mở kinh điển.',
    'Nhóm nghiên cứu khuyến nghị theo dõi điện tim liên tục trong ít nhất bốn mươi tám giờ đầu.',
    'Kết quả này cần được xác nhận thêm trong các thử nghiệm ngẫu nhiên có đối chứng lớn hơn.',
    'Xin cảm ơn quý vị đã lắng nghe, chúng ta sẽ dành mười phút cho phần hỏi đáp ngay sau đây.',
  ],
  en: [
    'Thirty-day mortality was 1.6%, and postoperative atrial fibrillation occurred in 18% of patients.',
    'Mean hospital stay fell from seven to four days compared with conventional open surgery.',
    'The team recommends continuous ECG monitoring for at least the first forty-eight hours.',
    'These results need confirmation in larger randomised controlled trials.',
    'Thank you for listening; we will now take ten minutes for questions and answers.',
  ],
};

/** Ước lượng số ký tự trên một dòng của hộp phụ đề (khung 1920 px). */
export function charsPerLine(style: OverlayStyle): number {
  const boxW = STAGE_WIDTH - style.margin.left - style.margin.right - style.padding.left - style.padding.right;
  const charW = style.fontSizePx * (style.fontWeight >= 700 ? 0.56 : 0.52) + style.letterSpacingPx + style.wordSpacingPx * 0.18;
  return Math.max(8, Math.floor(boxW / Math.max(4, charW)));
}

/** Chữ mẫu dài vừa đủ cho `maxLines` dòng (dư một chút — hộp tự giữ các dòng cuối). */
export function sampleText(lang: 'vi' | 'en', style: OverlayStyle): string {
  const need = charsPerLine(style) * (style.maxLines - 0.35);
  const pool = SENTENCES[lang];
  let out = pool[0]!;
  for (let i = 1; out.length < need && i < 40; i++) out += ' ' + pool[i % pool.length];
  return out;
}

/** Câu ngắn cho ảnh thu nhỏ của mẫu. */
export const SHORT_SAMPLE = { vi: SENTENCES.vi[0]!, en: SENTENCES.en[0]! };
