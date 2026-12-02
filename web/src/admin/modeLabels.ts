// Tên các kiểu dịch, dùng chung cho mọi chỗ trong Admin (menu, Bắt đầu, Dịch, Thống kê…) để không lệch nhau.

import type { Mode } from '../../../src/shared/events.ts';
import { L } from '../i18n.tsx';

/** Tên đầy đủ của kiểu dịch. */
export function modeLabel(m: Mode | null | undefined): string {
  switch (m) {
    case 'VOICE':
      return L('Giọng dịch + phụ đề', 'Translated voice + captions');
    case 'CAPTION':
      return L('Chỉ chữ (dịch thẳng)', 'Text only (direct)');
    case 'TEXT':
      return L('AI 1 chép lời + Sau đó AI 2 dịch', 'AI 1 transcribes, then AI 2 translates');
    case 'MOCK':
      return L('Chạy thử', 'Test run');
    default:
      return '';
  }
}

/** Tên ngắn (thanh bên, bảng thống kê). */
export function modeShort(m: Mode | null | undefined): string {
  switch (m) {
    case 'VOICE':
      return L('Giọng + chữ', 'Voice + text');
    case 'CAPTION':
      return L('Chỉ chữ', 'Text only');
    case 'TEXT':
      return L('AI 1 chép + AI 2 dịch', 'AI 1 + AI 2');
    case 'MOCK':
      return L('Chạy thử', 'Test run');
    default:
      return '';
  }
}
