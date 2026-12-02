// Xuất dữ liệu tĩnh dùng chung (mẫu phụ đề, ngôn ngữ) sang JSON cho server Rust (src-tauri/data/shared.json).
// Chạy khi build app: `npm run app:build` (hoặc `npx tsx scripts/export-shared.ts`). Nguồn sự thật vẫn là src/shared/*.ts.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { PRESETS, PRESET_ORDER, DEFAULT_PRESET_ID, defaultStyle } from '../src/shared/presets.ts';
import { LANGUAGES, MAX_TARGETS } from '../src/shared/languages.ts';
import { DEFAULT_HOTKEYS, HOTKEY_ACTIONS } from '../src/shared/hotkeys.ts';
import { DEFAULT_TEXT_ROUTING } from '../src/shared/textModels.ts';

const out = {
  presets: PRESETS,
  presetOrder: PRESET_ORDER,
  defaultPresetId: DEFAULT_PRESET_ID,
  defaultStyle: defaultStyle(),
  languages: LANGUAGES,
  maxTargets: MAX_TARGETS,
  defaultHotkeys: DEFAULT_HOTKEYS,
  hotkeyActions: HOTKEY_ACTIONS.map((a) => a.id),
  defaultTextRouting: DEFAULT_TEXT_ROUTING,
};
const file = path.join(import.meta.dirname, '..', 'src-tauri', 'data', 'shared.json');
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`Đã ghi ${file} (${Object.keys(PRESETS).length} mẫu, ${LANGUAGES.length} ngôn ngữ)`);
