// Theo dõi câu phụ đề đang chạy để biết PHẦN NÀO VỪA ĐƯỢC THÊM (tô sáng cho mắt bám theo)
// và giữ câu trước làm ngữ cảnh khi chạy liên tục (hộp không bị trống rồi nhảy giữa hai câu).
// Hàm thuần, không phụ thuộc React — CaptionBlock gọi mỗi khi chữ đổi.

export interface LiveSeg {
  text: string;
  /** Thời điểm đoạn này xuất hiện (ms, performance.now). */
  at: number;
}

export interface LiveCaption {
  uid?: string;
  full: string;
  /** Câu hiện tại chia thành các đoạn theo lúc xuất hiện; ghép lại = full. */
  segs: LiveSeg[];
  /** Câu trước (chỉ dùng khi chạy liên tục). */
  context: string;
}

export const EMPTY_LIVE: LiveCaption = { full: '', segs: [], context: '' };

const MAX_SEGS = 24;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

export function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

export function advanceCaption(prev: LiveCaption, text: string, uid: string | undefined, now: number, continuous: boolean): LiveCaption {
  if (!text) return EMPTY_LIVE;
  if (text === prev.full && uid === prev.uid) return prev;
  const p0 = commonPrefix(prev.full, text);
  const newUtterance = prev.full !== '' && (uid !== undefined && prev.uid !== undefined ? uid !== prev.uid : p0 === 0);
  if (newUtterance || prev.full === '') {
    return { uid, full: text, segs: [{ text, at: now }], context: newUtterance && continuous ? prev.full : '' };
  }
  // Cùng câu: phần chung giữ nguyên lúc xuất hiện; phần khác (thêm mới hoặc được sửa) là chữ mới.
  // Lùi về đầu từ để không tô nửa chữ ("transl" + "ation" → tô cả "translation").
  let p = p0;
  while (p > 0 && p < text.length && !isSpace(text[p - 1]) && !isSpace(text[p])) p--;
  const segs: LiveSeg[] = [];
  let used = 0;
  for (const s of prev.segs) {
    if (used >= p) break;
    const take = Math.min(s.text.length, p - used);
    segs.push(take === s.text.length ? s : { text: s.text.slice(0, take), at: s.at });
    used += take;
  }
  if (p < text.length) segs.push({ text: text.slice(p), at: now });
  // Gộp các đoạn đầu cho gọn (câu rất dài).
  while (segs.length > MAX_SEGS) {
    const a = segs.shift()!;
    const b = segs.shift()!;
    segs.unshift({ text: a.text + b.text, at: Math.max(a.at, b.at) });
  }
  return { uid, full: text, segs, context: prev.context };
}
