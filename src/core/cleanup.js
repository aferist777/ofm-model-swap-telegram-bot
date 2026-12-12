// Уборка медиа (решение владельца 2026-12-06: «автоудаление обязательно… в течение часа, чтобы не залеживалось»;
// «то, что есть в телеграм в чатах, пускай этим и пользуется пользователь»). Что бот прислал или получил, остаётся
// в Telegram; на диске бота — не дольше часа после последней работы с задачей:
//   • tmp/<раздел>/<сессия>/ — медиа (видео, картинки, звук) удаляются, когда сессию час никто не трогал
//     (s.updatedAt) и сам файл старше часа; пока идёт генерация или 1080p (s.job / s.hdJob) — не трогаются;
//     текстовые файлы (reel.json и т. п.) остаются — это килобайты;
//   • персонажи (data/characters) — не трогаются: без них нет меню и генераций;
//   • tmp/tests — проверки, не бот;
//   • R2 — объекты транзита и ссылок «скачать», срок которых вышел (src/core/files.js → sweepTransit).
// Понадобился удалённый файл — бот берёт его из Telegram (src/bot/media.js → restore), рилс без копии — заново по ссылке.
// Файлы, появившиеся ДО включения уборки (дата в data/cleanup.json → from), не трогаются, пока владелец не скажет
// (удаление насовсем — только с его «да»).
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, TMP_DIR } from './config.js';
import { SECTION_DIRS } from './paths.js';
import * as store from './store.js';
import * as files from './files.js';

export const KEEP_MS = 60 * 60 * 1000; // час
const EVERY_MS = 10 * 60 * 1000;
const MEDIA = /\.(mp4|mov|webm|mkv|m4a|mp3|wav|aac|ogg|jpe?g|png|webp|gif|heic|bin|part|ytdl)$/i;
let STATE = path.join(DATA_DIR, 'cleanup.json');

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')) || {}; } catch { return {}; } };

/** С какого времени файлы убираются (включение уборки). Первый вызов — запоминает «сейчас». */
export function since(now = Date.now()) {
  const st = readState();
  if (st.from) return Date.parse(st.from);
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ ...st, from: new Date(now).toISOString() }, null, 1));
  return now;
}

const busy = (s) => !!(s?.job || s?.hdJob);
const lastTouch = (s) => Math.max(Date.parse(s?.updatedAt || 0) || 0, Date.parse(s?.createdAt || 0) || 0);

function walk(dir, out = []) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out); else out.push(f);
  }
  return out;
}

/**
 * Один проход. Возвращает { files, bytes, r2 } — сколько удалено.
 * opts (для проверок): root — папка tmp, now, from — с какого времени файлы убираются, load — сессия по id.
 */
export async function sweep({ root = TMP_DIR, now = Date.now(), from = since(now), load = store.load } = {}) {
  let n = 0;
  let bytes = 0;
  for (const section of Object.values(SECTION_DIRS)) {
    const base = path.join(root, section);
    let ids = [];
    try { ids = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
    for (const id of ids) {
      let s = null;
      try { s = load(id); } catch { s = null; }
      if (busy(s) || now - lastTouch(s) < KEEP_MS) continue;
      for (const f of walk(path.join(base, id))) {
        if (!MEDIA.test(f)) continue;
        let st;
        try { st = fs.statSync(f); } catch { continue; }
        if (st.mtimeMs < from || now - st.mtimeMs < KEEP_MS) continue;
        try { fs.unlinkSync(f); n++; bytes += st.size; } catch (e) { console.warn(`[cleanup] ${f}: ${e.message}`); }
      }
    }
  }
  let r2 = 0;
  try { r2 = await files.sweepTransit(now); } catch (e) { console.warn('[cleanup] R2:', e.message); }
  if (n || r2) console.log(`[cleanup] удалено с диска: ${n} (${(bytes / 1048576).toFixed(1)} МБ)${r2 ? `, из R2: ${r2}` : ''}`);
  return { files: n, bytes, r2 };
}

/** Уборка при запуске бота и каждые 10 минут. */
export function startCleanup() {
  since();
  const run = () => sweep().catch((e) => console.warn('[cleanup]', e.message));
  setTimeout(run, 60_000).unref?.();
  setInterval(run, EVERY_MS).unref?.();
}
