// Настройки владельца — экран «Настройки» в главном меню. Хранятся в data/settings.json, переживают перезапуск.
//  ladders.google — лесенка Google Gemini API (бесплатно), ladders.kie — лесенка kie.ai (платно).
//  Обе включены — сначала Google, потом kie.ai. Выключить обе нельзя: видео рилса смотрят только они.
//  ladders.claude — Claude Sonnet 5.5 первым для текстов (2026-11-28); работает, только когда задан ключ Claude.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

let FILE = path.join(DATA_DIR, 'settings.json');
/** Только для проверок: настройки — в другом файле. */
export const useFile = (f) => { FILE = f; };
const DEFAULTS = { ladders: { google: true, kie: true, claude: true } };
// Лесенки, которые смотрят видео: хотя бы одна из них должна оставаться включённой.
const VIDEO_LADDERS = ['google', 'kie'];

export function get() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { ...DEFAULTS, ...j, ladders: { ...DEFAULTS.ladders, ...(j.ladders || {}) } };
  } catch { return structuredClone(DEFAULTS); }
}

function save(s) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(s, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
  return s;
}

/**
 * Язык бота, выбранный в «Настройки» → «Язык» (владелец 2026-12-04): 'ru' | 'en' | null (не выбран — BOT_LANG).
 * null — убрать выбор.
 */
export function setLang(lang) {
  const s = get();
  if (lang) s.lang = lang; else delete s.lang;
  return save(s);
}

/** Записать простые поля настроек. */
export function set(patch) {
  return save({ ...get(), ...patch });
}

/** Переключить лесенку. Последнюю включённую выключить нельзя — бросает ошибку с понятным текстом. */
export function toggleLadder(name) {
  const s = get();
  if (!(name in s.ladders)) throw new Error('Нет такой лесенки');
  const next = !s.ladders[name];
  if (!next && VIDEO_LADDERS.includes(name) && !VIDEO_LADDERS.some((k) => k !== name && s.ladders[k])) {
    // i18n.js сам читает настройки при загрузке — сюда его не импортируем; текст на обоих языках, выбирает обработчик.
    const texts = { ru: 'Google или kie.ai должна остаться включённой — иначе некому смотреть видео рилса.',
      en: 'Google or kie.ai must stay on — otherwise nothing can watch the reel video.' };
    throw Object.assign(new Error(texts.ru), { texts });
  }
  s.ladders[name] = next;
  return save(s);
}
