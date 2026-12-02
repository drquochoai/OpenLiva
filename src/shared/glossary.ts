// Thuật ngữ chuyên ngành — HAI bảng riêng vì hai loại model dùng thuật ngữ theo cách khác nhau:
//
//  ① GỢI Ý NHẬN DẠNG (model chép lời, vd gemini-3.5-transcribe-live)
//     Dùng ở đâu : gửi MỘT LẦN khi mở phiên chép lời, trong inputAudioTranscription.customVocabulary.
//     Tác dụng   : model "nghe" ưu tiên các cụm này → viết đúng chính tả tên thuốc, tên riêng, viết tắt
//                  ("EuroSCORE II" thay vì "euro score two"). Không dịch gì cả.
//     Hiệu lực   : từ lần bắt đầu phiên kế tiếp (hoặc lần xoay/nối lại phiên ASR).
//
//  ② BẢNG DỊCH ÉP (model dịch chữ, vd gemma-4-26b-a4b-it, gemini-3.5-flash-lite)
//     Dùng ở đâu : chèn vào câu lệnh hệ thống của TỪNG yêu cầu dịch — nhưng CHỈ các mục có vế nguồn xuất hiện
//                  trong câu đang dịch (lọc theo câu) → 5 000 thuật ngữ vẫn chỉ tốn vài chục token mỗi câu.
//     Tác dụng   : ép model dịch đúng như bảng ("mitral valve repair" → "sửa van hai lá"), thống nhất suốt hội nghị.
//     Hiệu lực   : ngay từ câu kế tiếp sau khi lưu.
//
//  VOICE (Gemini Live Translate) hiện không nhận thuật ngữ → cả hai bảng đều không áp dụng.

export interface GlossaryTerm {
  /** Vế nguồn (như diễn giả nói). */
  src: string;
  /** Bản dịch bắt buộc. */
  tgt: string;
  /** Mã ngôn ngữ đích áp dụng ('' = mọi ngôn ngữ đích). */
  lang: string;
}

export interface Glossary {
  /** ① Gợi ý nhận dạng cho model chép lời. */
  asr: string[];
  /** ② Bảng dịch ép cho model dịch chữ. */
  terms: GlossaryTerm[];
  /** Tự thêm vế nguồn của bảng ② vào gợi ý ① (thường nên bật). */
  asrFromTerms: boolean;
}

export const EMPTY_GLOSSARY: Glossary = { asr: [], terms: [], asrFromTerms: true };
export const MAX_ASR_HINTS = 1000;
export const MAX_TERMS = 20_000;
/** Số mục bảng ② tối đa chèn vào một yêu cầu dịch (sau khi lọc theo câu). */
export const MAX_TERMS_PER_REQUEST = 60;

/** Danh sách gửi cho model chép lời. */
export function asrVocabulary(g: Glossary): string[] {
  const out = new Map<string, string>();
  const add = (s: string) => {
    const t = s.trim();
    if (t && !out.has(t.toLowerCase())) out.set(t.toLowerCase(), t);
  };
  g.asr.forEach(add);
  if (g.asrFromTerms) g.terms.forEach((t) => add(t.src));
  return [...out.values()].slice(0, MAX_ASR_HINTS);
}

const norm = (s: string) => ` ${s.toLowerCase().normalize('NFC').replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim()} `;

/**
 * Các mục bảng ② liên quan tới câu đang dịch: vế nguồn xuất hiện nguyên cụm (không phân biệt hoa thường, bỏ dấu câu),
 * đúng ngôn ngữ đích. Cụm dài ưu tiên trước ("mitral valve repair" trước "mitral valve").
 */
export function relevantTerms(g: Glossary, text: string, target: string, max = MAX_TERMS_PER_REQUEST): GlossaryTerm[] {
  const hay = norm(text);
  const tgt = target.toLowerCase();
  return g.terms
    .filter((t) => (!t.lang || t.lang.toLowerCase() === tgt || tgt.startsWith(`${t.lang.toLowerCase()}-`)) && hay.includes(norm(t.src)))
    .sort((a, b) => b.src.length - a.src.length)
    .slice(0, max);
}

// ---------------- Dạng văn bản để sửa tay ----------------
// Bảng ②: mỗi dòng "nguồn => dịch", thêm " @ja" ở cuối để chỉ áp dụng cho một ngôn ngữ đích.

export function termsToText(terms: GlossaryTerm[]): string {
  return terms.map((t) => `${t.src} => ${t.tgt}${t.lang ? ` @${t.lang}` : ''}`).join('\n');
}

export function textToTerms(text: string): { terms: GlossaryTerm[]; bad: string[] } {
  const terms: GlossaryTerm[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const t = parseTermLine(line);
    if (t) terms.push(t);
    else bad.push(line);
  }
  return { terms: dedupeTerms(terms), bad };
}

function parseTermLine(line: string): GlossaryTerm | null {
  let lang = '';
  const m = /\s@([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?)\s*$/.exec(line);
  if (m) {
    lang = m[1]!;
    line = line.slice(0, m.index).trim();
  }
  const sep = line.includes('=>') ? '=>' : line.includes('\t') ? '\t' : null;
  if (!sep) return null;
  const i = line.indexOf(sep);
  const src = line.slice(0, i).trim();
  const tgt = line.slice(i + sep.length).trim();
  return src && tgt ? { src, tgt, lang } : null;
}

export function dedupeTerms(terms: GlossaryTerm[]): GlossaryTerm[] {
  const m = new Map<string, GlossaryTerm>();
  for (const t of terms) m.set(`${t.src.toLowerCase()}|${t.lang.toLowerCase()}`, t); // mục sau ghi đè mục trước
  return [...m.values()];
}

// ---------------- Nhập file (CSV / TSV / TXT; XLSX được web đổi thành bảng trước) ----------------

export interface ImportResult {
  terms: GlossaryTerm[];
  asr: string[];
  skipped: number;
}

/** Tách CSV có ngoặc kép (RFC 4180), tự nhận dấu phân cách , ; hoặc tab. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

const HEAD = {
  src: /^(source|src|term|english|en|nguồn|nguon|thuật ngữ|thuat ngu|gốc|goc|từ gốc|original)$/i,
  tgt: /^(target|tgt|translation|dịch|dich|bản dịch|ban dich|nghĩa|nghia|việt|viet|vi|vietnamese)$/i,
  lang: /^(lang|language|ngôn ngữ|ngon ngu|target_lang|đích|dich_lang)$/i,
  type: /^(type|loại|loai|kind|dùng cho|dung cho)$/i,
};

/**
 * Bảng (từ CSV hoặc trang tính XLSX) → thuật ngữ.
 *  - Có dòng tiêu đề: nhận cột nguồn / dịch / ngôn ngữ / loại (loại = "asr" → chỉ là gợi ý nhận dạng).
 *  - Không tiêu đề: cột 1 = nguồn, cột 2 = dịch, cột 3 = ngôn ngữ. Dòng chỉ có 1 cột → gợi ý nhận dạng.
 */
export function rowsToGlossary(rows: string[][]): ImportResult {
  const out: ImportResult = { terms: [], asr: [], skipped: 0 };
  if (!rows.length) return out;
  const h = rows[0]!.map((c) => c.trim());
  const find = (re: RegExp) => h.findIndex((c) => re.test(c));
  const hasHead = find(HEAD.src) >= 0 || find(HEAD.tgt) >= 0;
  const ci = hasHead
    ? { src: Math.max(0, find(HEAD.src)), tgt: find(HEAD.tgt), lang: find(HEAD.lang), type: find(HEAD.type) }
    : { src: 0, tgt: 1, lang: 2, type: -1 };
  for (const r of hasHead ? rows.slice(1) : rows) {
    const src = (r[ci.src] ?? '').trim();
    const tgt = ci.tgt >= 0 ? (r[ci.tgt] ?? '').trim() : '';
    const type = ci.type >= 0 ? (r[ci.type] ?? '').trim().toLowerCase() : '';
    const lang = ci.lang >= 0 ? (r[ci.lang] ?? '').trim() : '';
    if (!src) {
      out.skipped++;
      continue;
    }
    if (!tgt || type === 'asr' || type === 'nhận dạng' || type === 'nhan dang') out.asr.push(src);
    else out.terms.push({ src, tgt, lang: /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(lang) ? lang : '' });
  }
  out.terms = dedupeTerms(out.terms);
  return out;
}

/** File chữ: dòng có "=>" hoặc tab là bảng dịch, dòng trơn là gợi ý nhận dạng; nếu trông như CSV thì đọc như CSV. */
export function importText(text: string, fileName = ''): ImportResult {
  if (/\.(csv|tsv)$/i.test(fileName)) return rowsToGlossary(parseCsv(text));
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length && !lines.some((l) => l.includes('=>')) && lines.filter((l) => l.includes(',') || l.includes(';')).length > lines.length * 0.6) {
    return rowsToGlossary(parseCsv(text));
  }
  const out: ImportResult = { terms: [], asr: [], skipped: 0 };
  for (const l of lines) {
    const t = parseTermLine(l);
    if (t) out.terms.push(t);
    else out.asr.push(l);
  }
  out.terms = dedupeTerms(out.terms);
  return out;
}

/** Chuyển dạng cũ (mảng dòng, trước 2026-11-08): "a => b" → bảng dịch, dòng trơn → gợi ý nhận dạng. */
export function migrateLegacyGlossary(lines: string[]): Glossary {
  const r = importText(lines.join('\n'));
  return { asr: r.asr, terms: r.terms, asrFromTerms: true };
}

export function glossaryToCsv(g: Glossary): string {
  const esc = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = [['source', 'target', 'lang', 'type']];
  for (const t of g.terms) rows.push([t.src, t.tgt, t.lang, 'translate']);
  for (const a of g.asr) rows.push([a, '', '', 'asr']);
  return `﻿${rows.map((r) => r.map(esc).join(',')).join('\r\n')}\r\n`;
}
