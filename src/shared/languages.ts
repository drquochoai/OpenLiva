// Ngôn ngữ đích mà Gemini Live Translate hỗ trợ (mã BCP-47 theo tài liệu live-translate, đối chiếu 2026-11-07).
// Chế độ Tiết kiệm (Transcribe + dịch văn bản) dùng cùng danh sách để giao diện thống nhất.

export interface LanguageInfo {
  code: string;
  /** Tên tiếng Việt cho giao diện. */
  vi: string;
  /** Tên tiếng Anh, dùng trong câu lệnh cho model dịch văn bản. */
  en: string;
}

export const LANGUAGES: LanguageInfo[] = [
  { code: 'vi', vi: 'Tiếng Việt', en: 'Vietnamese' },
  { code: 'en', vi: 'Tiếng Anh', en: 'English' },
  { code: 'zh-Hans', vi: 'Tiếng Trung (giản thể)', en: 'Chinese (Simplified)' },
  { code: 'zh-Hant', vi: 'Tiếng Trung (phồn thể)', en: 'Chinese (Traditional)' },
  { code: 'ja', vi: 'Tiếng Nhật', en: 'Japanese' },
  { code: 'ko', vi: 'Tiếng Hàn', en: 'Korean' },
  { code: 'fr', vi: 'Tiếng Pháp', en: 'French' },
  { code: 'de', vi: 'Tiếng Đức', en: 'German' },
  { code: 'es', vi: 'Tiếng Tây Ban Nha', en: 'Spanish' },
  { code: 'ru', vi: 'Tiếng Nga', en: 'Russian' },
  { code: 'th', vi: 'Tiếng Thái', en: 'Thai' },
  { code: 'lo', vi: 'Tiếng Lào', en: 'Lao' },
  { code: 'km', vi: 'Tiếng Khmer', en: 'Khmer' },
  { code: 'id', vi: 'Tiếng Indonesia', en: 'Indonesian' },
  { code: 'ms', vi: 'Tiếng Mã Lai', en: 'Malay' },
  { code: 'fil', vi: 'Tiếng Philippines', en: 'Filipino' },
  { code: 'my', vi: 'Tiếng Miến Điện', en: 'Burmese' },
  { code: 'hi', vi: 'Tiếng Hindi', en: 'Hindi' },
  { code: 'ar', vi: 'Tiếng Ả Rập', en: 'Arabic' },
  { code: 'pt-BR', vi: 'Tiếng Bồ Đào Nha (Brazil)', en: 'Portuguese (Brazil)' },
  { code: 'pt-PT', vi: 'Tiếng Bồ Đào Nha (Bồ Đào Nha)', en: 'Portuguese (Portugal)' },
  { code: 'it', vi: 'Tiếng Ý', en: 'Italian' },
  { code: 'nl', vi: 'Tiếng Hà Lan', en: 'Dutch' },
  { code: 'pl', vi: 'Tiếng Ba Lan', en: 'Polish' },
  { code: 'tr', vi: 'Tiếng Thổ Nhĩ Kỳ', en: 'Turkish' },
  { code: 'uk', vi: 'Tiếng Ukraina', en: 'Ukrainian' },
  { code: 'af', vi: 'Tiếng Afrikaans', en: 'Afrikaans' },
  { code: 'ak', vi: 'Tiếng Akan', en: 'Akan' },
  { code: 'sq', vi: 'Tiếng Albania', en: 'Albanian' },
  { code: 'am', vi: 'Tiếng Amharic', en: 'Amharic' },
  { code: 'hy', vi: 'Tiếng Armenia', en: 'Armenian' },
  { code: 'az', vi: 'Tiếng Azerbaijan', en: 'Azerbaijani' },
  { code: 'eu', vi: 'Tiếng Basque', en: 'Basque' },
  { code: 'be', vi: 'Tiếng Belarus', en: 'Belarusian' },
  { code: 'bn', vi: 'Tiếng Bengal', en: 'Bengali' },
  { code: 'bg', vi: 'Tiếng Bulgaria', en: 'Bulgarian' },
  { code: 'ca', vi: 'Tiếng Catalan', en: 'Catalan' },
  { code: 'hr', vi: 'Tiếng Croatia', en: 'Croatian' },
  { code: 'cs', vi: 'Tiếng Séc', en: 'Czech' },
  { code: 'da', vi: 'Tiếng Đan Mạch', en: 'Danish' },
  { code: 'et', vi: 'Tiếng Estonia', en: 'Estonian' },
  { code: 'fi', vi: 'Tiếng Phần Lan', en: 'Finnish' },
  { code: 'gl', vi: 'Tiếng Galicia', en: 'Galician' },
  { code: 'ka', vi: 'Tiếng Gruzia', en: 'Georgian' },
  { code: 'el', vi: 'Tiếng Hy Lạp', en: 'Greek' },
  { code: 'gu', vi: 'Tiếng Gujarat', en: 'Gujarati' },
  { code: 'ha', vi: 'Tiếng Hausa', en: 'Hausa' },
  { code: 'he', vi: 'Tiếng Do Thái', en: 'Hebrew' },
  { code: 'hu', vi: 'Tiếng Hungary', en: 'Hungarian' },
  { code: 'is', vi: 'Tiếng Iceland', en: 'Icelandic' },
  { code: 'jv', vi: 'Tiếng Java', en: 'Javanese' },
  { code: 'kn', vi: 'Tiếng Kannada', en: 'Kannada' },
  { code: 'kk', vi: 'Tiếng Kazakh', en: 'Kazakh' },
  { code: 'rw', vi: 'Tiếng Kinyarwanda', en: 'Kinyarwanda' },
  { code: 'lv', vi: 'Tiếng Latvia', en: 'Latvian' },
  { code: 'lt', vi: 'Tiếng Litva', en: 'Lithuanian' },
  { code: 'mk', vi: 'Tiếng Macedonia', en: 'Macedonian' },
  { code: 'ml', vi: 'Tiếng Malayalam', en: 'Malayalam' },
  { code: 'mr', vi: 'Tiếng Marathi', en: 'Marathi' },
  { code: 'mn', vi: 'Tiếng Mông Cổ', en: 'Mongolian' },
  { code: 'ne', vi: 'Tiếng Nepal', en: 'Nepali' },
  { code: 'no', vi: 'Tiếng Na Uy', en: 'Norwegian' },
  { code: 'fa', vi: 'Tiếng Ba Tư', en: 'Persian' },
  { code: 'pa', vi: 'Tiếng Punjab', en: 'Punjabi' },
  { code: 'ro', vi: 'Tiếng Romania', en: 'Romanian' },
  { code: 'sr', vi: 'Tiếng Serbia', en: 'Serbian' },
  { code: 'sd', vi: 'Tiếng Sindh', en: 'Sindhi' },
  { code: 'si', vi: 'Tiếng Sinhala', en: 'Sinhala' },
  { code: 'sk', vi: 'Tiếng Slovakia', en: 'Slovak' },
  { code: 'sl', vi: 'Tiếng Slovenia', en: 'Slovenian' },
  { code: 'su', vi: 'Tiếng Sunda', en: 'Sundanese' },
  { code: 'sw', vi: 'Tiếng Swahili', en: 'Swahili' },
  { code: 'sv', vi: 'Tiếng Thụy Điển', en: 'Swedish' },
  { code: 'ta', vi: 'Tiếng Tamil', en: 'Tamil' },
  { code: 'te', vi: 'Tiếng Telugu', en: 'Telugu' },
  { code: 'ur', vi: 'Tiếng Urdu', en: 'Urdu' },
  { code: 'uz', vi: 'Tiếng Uzbek', en: 'Uzbek' },
  { code: 'zu', vi: 'Tiếng Zulu', en: 'Zulu' },
];

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code.toLowerCase(), l]));

export function isSupportedLanguage(code: string): boolean {
  return BY_CODE.has(code.toLowerCase());
}

export function languageInfo(code: string | undefined): LanguageInfo | undefined {
  if (!code) return undefined;
  return BY_CODE.get(code.toLowerCase()) ?? BY_CODE.get(baseLang(code));
}

export function languageNameVi(code: string | undefined): string {
  return languageInfo(code)?.vi ?? code ?? '?';
}

export function languageNameEn(code: string): string {
  return languageInfo(code)?.en ?? code;
}

/** Phần ngôn ngữ chính của mã BCP-47: "vi-VN" → "vi", "zh-Hans" → "zh", "pt-BR" → "pt". */
export function baseLang(code: string): string {
  return code.toLowerCase().split(/[-_]/)[0] ?? '';
}

/**
 * Hai mã có cùng ngôn ngữ không (để nhận ra diễn giả đang nói đúng ngôn ngữ đích).
 * zh-Hans/zh-Hant và pt-BR/pt-PT coi là cùng ngôn ngữ nói.
 */
export function sameLanguage(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = baseLang(a);
  const y = baseLang(b);
  if (x === y) return true;
  const nb = new Set(['no', 'nb', 'nn']);
  return nb.has(x) && nb.has(y);
}

/** Số ngôn ngữ đích tối đa mỗi phiên (mỗi ngôn ngữ ở chế độ VOICE là một phiên Google tính phí riêng). */
export const MAX_TARGETS = 4;

/**
 * Cờ đại diện (mã quốc gia ISO 3166-1, chữ thường, theo bộ `flag-icons`) và tên bản địa — chỉ để hiển thị/tìm kiếm.
 * Một ngôn ngữ nói ở nhiều nước thì chọn nước gắn với biến thể/khán giả phổ biến nhất (en → gb, ar → sa, es → es).
 */
export const LANGUAGE_FLAG: Record<string, [country: string, native: string]> = {
  vi: ['vn', 'Tiếng Việt'], en: ['gb', 'English'], 'zh-Hans': ['cn', '简体中文'], 'zh-Hant': ['tw', '繁體中文'],
  ja: ['jp', '日本語'], ko: ['kr', '한국어'], fr: ['fr', 'Français'], de: ['de', 'Deutsch'], es: ['es', 'Español'],
  ru: ['ru', 'Русский'], th: ['th', 'ไทย'], lo: ['la', 'ລາວ'], km: ['kh', 'ខ្មែរ'], id: ['id', 'Bahasa Indonesia'],
  ms: ['my', 'Bahasa Melayu'], fil: ['ph', 'Filipino'], my: ['mm', 'မြန်မာ'], hi: ['in', 'हिन्दी'], ar: ['sa', 'العربية'],
  'pt-BR': ['br', 'Português (Brasil)'], 'pt-PT': ['pt', 'Português'], it: ['it', 'Italiano'], nl: ['nl', 'Nederlands'],
  pl: ['pl', 'Polski'], tr: ['tr', 'Türkçe'], uk: ['ua', 'Українська'], af: ['za', 'Afrikaans'], ak: ['gh', 'Akan'],
  sq: ['al', 'Shqip'], am: ['et', 'አማርኛ'], hy: ['am', 'Հայերեն'], az: ['az', 'Azərbaycanca'], eu: ['es-pv', 'Euskara'],
  be: ['by', 'Беларуская'], bn: ['bd', 'বাংলা'], bg: ['bg', 'Български'], ca: ['es-ct', 'Català'], hr: ['hr', 'Hrvatski'],
  cs: ['cz', 'Čeština'], da: ['dk', 'Dansk'], et: ['ee', 'Eesti'], fi: ['fi', 'Suomi'], gl: ['es-ga', 'Galego'],
  ka: ['ge', 'ქართული'], el: ['gr', 'Ελληνικά'], gu: ['in', 'ગુજરાતી'], ha: ['ng', 'Hausa'], he: ['il', 'עברית'],
  hu: ['hu', 'Magyar'], is: ['is', 'Íslenska'], jv: ['id', 'Basa Jawa'], kn: ['in', 'ಕನ್ನಡ'], kk: ['kz', 'Қазақша'],
  rw: ['rw', 'Kinyarwanda'], lv: ['lv', 'Latviešu'], lt: ['lt', 'Lietuvių'], mk: ['mk', 'Македонски'], ml: ['in', 'മലയാളം'],
  mr: ['in', 'मराठी'], mn: ['mn', 'Монгол'], ne: ['np', 'नेपाली'], no: ['no', 'Norsk'], fa: ['ir', 'فارسی'],
  pa: ['in', 'ਪੰਜਾਬੀ'], ro: ['ro', 'Română'], sr: ['rs', 'Српски'], sd: ['pk', 'سنڌي'], si: ['lk', 'සිංහල'],
  sk: ['sk', 'Slovenčina'], sl: ['si', 'Slovenščina'], su: ['id', 'Basa Sunda'], sw: ['ke', 'Kiswahili'], sv: ['se', 'Svenska'],
  ta: ['in', 'தமிழ்'], te: ['in', 'తెలుగు'], ur: ['pk', 'اردو'], uz: ['uz', 'Oʻzbekcha'], zu: ['za', 'isiZulu'],
};

export function languageFlag(code: string): string | undefined {
  return LANGUAGE_FLAG[code]?.[0];
}

export function languageNative(code: string): string | undefined {
  return LANGUAGE_FLAG[code]?.[1];
}

/** Tên ngôn ngữ theo ngôn ngữ giao diện (vi | en). */
export function languageName(code: string, ui: 'vi' | 'en'): string {
  const info = languageInfo(code);
  if (!info) return code;
  return ui === 'vi' ? info.vi : info.en;
}
