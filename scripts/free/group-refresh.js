// Довести уже выложенное в группе до новых правил (решение владельца 2026-12-02), один раз и бесплатно (только Telegram):
//   — под рилсами в «Рилсах» — «Новая замена», под листами в «Персонажах» — быстрые действия;
//   — у листов раздевалки — подпись без описания (хэштег, кто и во что переодет);
//   — отпечатки файлов (file_unique_id) рилсов, листов и видео — по ним бот узнаёт пересланное из тем.
// Отпечаток берётся по file_id из data/fileids.json (getFile). Повторный запуск ничего не ломает.
// Групп несколько (2026-12-03) — какую: --chat=<id>; одна — она.
// npm run group-refresh [-- --dry] [-- --chat=<id группы>]
import fs from 'node:fs';
import path from 'node:path';
import { Api } from 'grammy';
import { config } from '../../src/core/config.js';
import * as store from '../../src/core/store.js';
import * as chars from '../../src/core/characters.js';
import { sessionDir } from '../../src/core/paths.js';
import * as group from '../../src/bot/group.js';
import { cachedFileId } from '../../src/bot/media.js';

const dry = process.argv.includes('--dry');
let g;
try { g = group.pickForScript(); } catch (e) { console.error(`${e.message} Нечего доводить.`); process.exit(1); }
const api = new Api(config.telegramToken);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FILE = group.groupFile(g.chatId);
const sessions = store.all();
const byReelId = new Map(sessions.filter((s) => s.reel?.id).map((s) => [s.reel.id, s]));
const byId = new Map(sessions.map((s) => [s.id, s]));

/** Файл и как он отправлялся — по записи выложенного. */
function fileOf(key) {
  const [kind, a, b] = key.split(':');
  if (kind === 'reel') { const s = byReelId.get(a); return s && { file: path.join(sessionDir('reel', s.id), 'ref.mp4'), as: '' }; }
  if (kind === 'look') { const cv = chars.variant(a, b); return cv && { file: cv.variant.preview, as: '' }; }
  const s = byId.get(a);
  const r = (s?.results || []).find((x) => x.n === Number(b));
  if (kind === 'wardrobe') return r && { file: r.preview || r.file, as: '' };
  if (kind === 'video') return r && { file: r.file, as: 'doc' };
  if (kind === 'hd') return r?.hd && { file: r.hd.file, as: 'doc' };
  return null;
}
async function uniqueOf(key) {
  const f = fileOf(key);
  const id = f && fs.existsSync(f.file) ? cachedFileId(f.file, f.as) : null;
  if (!id) return null;
  try { return (await api.getFile(id)).file_unique_id; } catch (e) { console.log(`  ${key}: getFile — ${e.description || e.message}`); return null; }
}

const stat = { kb: 0, caption: 0, fu: 0, skip: 0 };
for (const [key, rec] of Object.entries(g.posted || {})) {
  const [kind, a, b] = key.split(':');
  const patch = {};
  // Отпечатки — рилсам, листам и видео (фото из «Фотостудии» пересылают как обычное фото).
  if (['reel', 'look', 'wardrobe', 'video', 'hd'].includes(kind) && !rec.fu?.length) {
    const u = await uniqueOf(key);
    if (u) { patch.fu = [u]; stat.fu++; } else stat.skip++;
  }
  if (kind === 'reel' && !rec.sid && byReelId.get(a)) patch.sid = byReelId.get(a).id;
  const msgId = rec.ids?.[0];
  let kb = null;
  if (kind === 'reel') kb = group.reelKb(patch.sid || rec.sid);
  if (kind === 'look' && chars.variant(a, b) && !chars.variant(a, b).variant.deleted) kb = group.lookKb(a, b);
  let caption = null;
  if (kind === 'wardrobe') {
    const s = byId.get(a);
    const r = (s?.results || []).find((x) => x.n === Number(b));
    // Подпись листа раздевалки больше не меняем: прежние листы сведены в сообщение персонажа (2026-12-04).
    if (r?.vid && !chars.variant(s.charId, r.vid)?.variant?.deleted) kb = group.lookKb(s.charId, r.vid);
  }
  if (dry) { console.log(`  ${key}: ${[kb && 'кнопки', caption && 'подпись', patch.fu && 'отпечаток'].filter(Boolean).join(', ') || '—'}`); continue; }
  // Telegram пускает в группу ~20 действий в минуту: «подождите» (429) — ждём и повторяем.
  for (let i = 0; i < 4; i++) {
    try {
      if (caption) { await api.editMessageCaption(g.chatId, msgId, { caption, parse_mode: 'HTML', ...(kb ? { reply_markup: kb } : {}) }); stat.caption++; if (kb) stat.kb++; } else if (kb) { await api.editMessageReplyMarkup(g.chatId, msgId, { reply_markup: kb }); stat.kb++; }
      break;
    } catch (e) {
      const wait = e.parameters?.retry_after;
      if (wait) { await sleep((wait + 1) * 1000); continue; }
      if (!/not modified/i.test(e.description || '')) console.log(`  ${key}: ${e.description || e.message}`);
      break;
    }
  }
  if (Object.keys(patch).length) {
    const now = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    now.posted[key] = { ...now.posted[key], ...patch };
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(now, null, 2));
    fs.renameSync(FILE + '.tmp', FILE);
  }
  if (caption || kb) await sleep(3100);
}
console.log(`${dry ? 'Проверка' : 'Готово'}: кнопок — ${stat.kb}, подписей — ${stat.caption}, отпечатков — ${stat.fu}, без отпечатка — ${stat.skip}.`);
