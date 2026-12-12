// Сессии бота на диске: одна сессия — один рилс. Пользователь один, поэтому хватает JSON-файлов.
// Пространство (space, 2026-12-03: «персонажи в каждой группе свои») — чат, где сессию начали: группа или личный чат.
// Рилсы и персонажи одной группы в другой не видны. Сессии до 2026-12-03 (без space) видны везде — как раньше.
// При переезде на Cloudflare этот модуль заменится Durable Object с тем же интерфейсом.
// Сессии не удаляются сами, кнопки удаления рилса в боте нет (2026-12-06); remove зовут только проверки — убрать выдуманное.
// Пути к файлам в JSON — относительно папки проекта (src/core/paths.js), в памяти — абсолютные.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';
import { newId } from '../prepare/index.js';
import { toStored, fromStored } from './paths.js';
import { tr } from './i18n.js';
import { bindTask, isHere, threadHere, placeKey } from './place.js';
import { inSpace } from './spaces.js';

const DIR = path.join(DATA_DIR, 'sessions');
const CURRENT = path.join(DATA_DIR, 'current.json');
fs.mkdirSync(DIR, { recursive: true });

const fileOf = (id) => path.join(DIR, `${id}.json`);
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
function writeJson(f, data) {
  fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(f + '.tmp', f);
}

export const load = (id) => (id ? fromStored(readJson(fileOf(id), null)) : null);

export function save(s) {
  s.updatedAt = new Date().toISOString();
  writeJson(fileOf(s.id), toStored(s));
  return s;
}

/** Меняет сессию функцией и сохраняет. Читает свежую копию с диска — между await её мог поменять другой обработчик. */
export function update(id, fn) {
  const s = load(id);
  if (!s) throw new Error(tr({ ru: `Сессия ${id} не найдена`, en: `Session ${id} not found` }));
  fn(s);
  return save(s);
}

/**
 * Новая сессия. kind:
 *  reel      — рилс: preparing → analyzing → ready (выложен в тему «Входящие видео»); замена — «Новая замена»:
 *              choose → pick_char/await_photo → select → prompting → menu → confirm → generating → result
 *  addchar   — новый персонаж в базу: await_photo → saving → done (await_name — переименование)
 *  wardrobe  — раздевалка: pick → await_outfit → generating → result
 *  photo     — фотосессия: pick → await_ref → choose_mode → generating_image → image_ready
 *              (старые сессии ещё хранят видео-анимации фото: results с imageN)
 *  anim      — анимация образа в Seedance (с карточки образа): anim_model → await_anim_prompt → confirm_video
 *              → generating_video → done
 *  inbox     — фото, присланное «просто так»: бот спрашивает, что с ним сделать (потом сессия становится
 *              photo, wardrobe или addchar)
 *  lookreel  — «Видеостудия» образа: ждёт промпт, ссылку, видеофайл или пересланный рилс (await_reel → done), дальше — анимация или замена
 *              в сессии рилса (src/sections/characters/lookreel.js)
 * current: false — не делать текущей: новый рилс ничего не ждёт от пользователя, и ссылка, присланная посреди
 * другого дела (ждёт промпт, фото), не уводит текст и фото в этот рилс.
 * threadId — тема группы, где начали (src/core/place.js): там идёт вся задача; дальше бот пишет по этой задаче.
 */
export function create(chatId, kind = 'reel', extra = {}, { current = true } = {}) {
  const s = {
    id: newId(), kind, chatId, space: chatId, threadId: threadHere(chatId), createdAt: new Date().toISOString(),
    step: kind === 'reel' ? 'preparing' : kind === 'addchar' ? 'await_photo' : 'pick',
    reel: null, analysis: null, swaps: [], pendingCharacterId: null,
    prompt: null, job: null, results: [], spent: { analysis: 0, prompt: 0, generation: 0 }, ui: {},
    ...extra,
  };
  save(s);
  if (current) setCurrent(chatId, s.id);
  if (isHere(chatId)) bindTask(s.id);
  return s;
}

/**
 * Удаляет сессию насовсем (data/sessions/<id>.json). Бот сам это не зовёт — только проверки, для выдуманных сессий
 * (2026-12-06). Если сессия была текущей в чате — текущей больше нет.
 */
export function remove(id) {
  const f = fileOf(id);
  if (fs.existsSync(f)) fs.unlinkSync(f);
  const cur = readJson(CURRENT, {});
  const chats = Object.keys(cur).filter((chat) => cur[chat] === id);
  for (const chat of chats) delete cur[chat];
  if (chats.length) writeJson(CURRENT, cur);
}

/** Делает сессию текущей (например, нажали кнопку под старым рилсом). В теме группы — текущей в этой теме. */
export function setCurrent(chatId, id) {
  const cur = readJson(CURRENT, {});
  cur[placeKey(chatId)] = id;
  writeJson(CURRENT, cur);
}

/** Текущая сессия чата — в теме группы своя (то, что ждёт текст или фото именно там). */
export const current = (chatId) => load(readJson(CURRENT, {})[placeKey(chatId)]);

/** Все сессии — чтобы после перезапуска довести незавершённые генерации. */
export function all() {
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => fromStored(readJson(path.join(DIR, f), null))).filter(Boolean);
}

/** Мелкие флаги интерфейса по чату (например, «нижнюю клавиатуру уже убрали»). Без value — прочитать. */
export function uiFlag(chatId, key, value) {
  const f = path.join(DATA_DIR, 'ui.json');
  const all = readJson(f, {});
  if (value === undefined) return all[chatId]?.[key];
  all[chatId] = { ...(all[chatId] || {}), [key]: value };
  writeJson(f, all);
  return value;
}

/**
 * Последние рилсы (у которых видео уже подготовлено), новые первыми — по времени, когда рилс прислали
 * (а не по последней правке).
 * Только из пространства чата chatId (2026-12-03: у каждой группы свои рилсы); старые, без space, — отовсюду.
 */
export function recentReels(chatId, limit = 10) {
  return all().filter((s) => (s.kind || 'reel') === 'reel' && s.reel && inSpace(s, chatId))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limit);
}

/** Видна ли запись (сессия, персонаж) в пространстве space: своя или старая, без пространства (src/core/spaces.js).
 * Без space — всё. */
export { inSpace };
