// Где лежат файлы бота (решение владельца 2026-11-26).
//  tmp/ — рабочие файлы по разделам, названия как в R2:
//    reels/<сессия>      рилс: скачанное и подготовленное видео, анализ, готовые видео, фото новых персонажей из рилса
//    characters/<сессия> «Добавить персонажа»: присланные фото
//    wardrobe/<сессия>   раздевалка: присланные фото и новые листы
//    photos/<сессия>     фотосессии: референс, фото, старые видео по фото
//    anims/<сессия>      анимации образа
//    tests/…             всё, что делают проверочные скрипты (scripts/), не бот
//  Несмотря на имя, tmp — не мусор: 1080p и повторная отправка берут файлы отсюда.
//  data/ — сессии, база персонажей (с листами), настройки, кэш file_id.
// В JSON пути хранятся относительно папки бота («tmp/…», «data/…») — проект можно переносить в другую папку.
// Папка бота (2026-12-03, src/core/config.js → HOME): у бота владельца — папка проекта, у бота пользователя — bots/<бот>.
import path from 'node:path';
import { HOME, TMP_DIR } from './config.js';

export const SECTION_DIRS = { reel: 'reels', post: 'posts', addchar: 'characters', wardrobe: 'wardrobe', photo: 'photos', anim: 'anims' };

/** Папка сессии в tmp/ по её разделу. */
export const sessionDir = (kind, id) => path.join(TMP_DIR, SECTION_DIRS[kind || 'reel'] || 'other', id);

/** Папка для проверочных скриптов: tmp/tests/<…>. */
export const testDir = (...parts) => path.join(TMP_DIR, 'tests', ...parts);

const HOME_LOW = (HOME + path.sep).toLowerCase();
const STORED_RE = /^(tmp|data)\/[^\s"'<>|]+$/;

/** Абсолютный путь внутри папки бота → «tmp/…» / «data/…» (для записи в JSON). Остальное — как есть. */
export const toRel = (p) => path.relative(HOME, p).split(path.sep).join('/');

function mapStrings(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStrings(x, fn)]));
  return v;
}

/** Копия объекта для записи в JSON: пути внутри папки бота — относительные. */
export const toStored = (obj) => mapStrings(obj, (s) => (path.isAbsolute(s) && s.toLowerCase().startsWith(HOME_LOW) ? toRel(s) : s));

/** Объект из JSON: относительные пути «tmp/…» / «data/…» — снова абсолютные. */
export const fromStored = (obj) => mapStrings(obj, (s) => (STORED_RE.test(s) ? path.join(HOME, ...s.split('/')) : s));
