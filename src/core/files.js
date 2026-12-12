// Файлы для моделей. Модели kie.ai берут картинки и видео только ссылкой из интернета, а ссылка на файл в Telegram
// содержит токен бота — её отдавать нельзя. Поэтому у файла есть ключ («characters/<id>/v1-body.png», «reels/<id>/ref.mp4»…)
// и ссылка по ключу.
// Решение владельца 2026-12-06 («ссылки для моделей всегда через kie.ai для всех файлов, R2 используем мой как транзит,
// после генерации удаляем; на cloudflare ничего не храним»):
//   1. ссылка — загрузкой в kie.ai (бесплатно; у kie.ai файл живёт сутки, бот помнит ссылку 20 часов, потом загружает
//      заново с диска);
//   2. kie.ai файл не принял, а R2 задано — транзитом через R2: объект transit/<ключ>, удаляется через час (sweepTransit);
//   3. ссылка «скачать» для человека (файл больше 50 МБ — Telegram его не примет) — через R2 на сутки, потом объект
//      удаляется; без R2 — ссылка kie.ai (тоже сутки).
// Оригиналы — на диске бота, но недолго: через час после работы с ними их удаляет src/core/cleanup.js (кроме персонажей).
// Файла на диске уже нет — его возвращает «восстановитель» (src/bot/media.js: скачать из Telegram, где файл остался в чате).
// Где на диске файл по ключу и его последняя ссылка — data/files.json: { ключ: { file, url, at, via } } (пути относительные).
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, TMP_DIR } from './config.js';
import { toStored, fromStored } from './paths.js';
import * as r2 from './r2.js';
import { upload } from '../kie/upload.js';
import { tr } from './i18n.js';

let INDEX = path.join(DATA_DIR, 'files.json');
let TRANSIT = path.join(DATA_DIR, 'transit.json'); // объекты R2, которые надо удалить: [{ key, until }]
const FRESH_MS = 20 * 60 * 60 * 1000; // ссылка kie.ai живёт сутки — берём с запасом
export const TRANSIT_MS = 60 * 60 * 1000; // транзит R2 для модели — час
export const LONG_LINK_MS = 24 * 60 * 60 * 1000; // ссылка «скачать» — сутки
const uploading = new Map(); // ключ → обещание: один файл не грузится дважды разом

const readIndex = () => { try { return fromStored(JSON.parse(fs.readFileSync(INDEX, 'utf8'))); } catch { return {}; } };
function patchIndex(key, rec) {
  const all = readIndex();
  all[key] = rec ? { ...(all[key] || {}), ...rec } : undefined;
  if (!rec) delete all[key];
  fs.mkdirSync(path.dirname(INDEX), { recursive: true });
  fs.writeFileSync(`${INDEX}.tmp`, JSON.stringify(toStored(all), null, 1));
  fs.renameSync(`${INDEX}.tmp`, INDEX);
}

const readTransit = () => { try { return JSON.parse(fs.readFileSync(TRANSIT, 'utf8')); } catch { return []; } };
function writeTransit(list) {
  fs.mkdirSync(path.dirname(TRANSIT), { recursive: true });
  fs.writeFileSync(`${TRANSIT}.tmp`, JSON.stringify(list, null, 1));
  fs.renameSync(`${TRANSIT}.tmp`, TRANSIT);
}

/** Как бот отдаёт файлы моделям — всегда через kie.ai (R2 — только запасной транзит). */
export const mode = () => 'kie';

// ── файл на диске ──

let restorer = null;
/** Кто возвращает удалённый файл (бот: из Telegram). fn(file) → путь или ошибка. */
export const setRestorer = (fn) => { restorer = fn; };

/**
 * Старые ключи без записи в files.json (до 2026-12-03 файлы шли только в R2): файл по пути ключа в data/ или tmp/ —
 * ключи названы как папки («characters/<id>/v1-body.png» → data/characters/<id>/v1-body.png).
 */
function guessFile(key) {
  for (const root of [DATA_DIR, TMP_DIR]) {
    const f = path.join(root, ...String(key).split('/'));
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** Файл на диске по ключу (если бот его помнит и он на месте) или null. */
export function local(key) {
  const f = readIndex()[key]?.file || guessFile(key);
  return f && fs.existsSync(f) ? f : null;
}

/** Файл на месте: есть на диске — он; удалён — вернуть (из Telegram). Не вышло — понятная ошибка. */
export async function ensureLocal(file) {
  if (file && fs.existsSync(file)) return file;
  if (file && restorer) {
    try { return await restorer(file); } catch (e) { console.warn(`[files] ${path.basename(file)} не вернулся: ${e.message}`); }
  }
  throw new Error(tr({
    ru: `файла «${file ? path.basename(file) : '?'}» уже нет у бота — пришлите его ещё раз`,
    en: `the file “${file ? path.basename(file) : '?'}” is no longer with the bot — please send it again`,
  }));
}

// ── ссылка для модели ──

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4' };
const typeOf = (file) => TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
const transitKey = (key) => `transit/${key}`;

/** Объект R2 запомнить на удаление: через ms. */
function scheduleDelete(key, ms) {
  const list = readTransit().filter((x) => x.key !== key);
  list.push({ key, until: Date.now() + ms });
  writeTransit(list);
}

/** Загрузить файл для модели: kie.ai, не вышло — транзит R2 (если задано). Запоминает ссылку. */
async function uploadAny(key, file, type) {
  if (!uploading.has(key)) {
    uploading.set(key, (async () => {
      const dir = `reel-swap/${path.posix.dirname(key)}`;
      let url;
      let via = 'kie';
      try {
        url = await upload(file, { dir, type }).catch(() => upload(file, { dir, type }));
      } catch (e) {
        if (!r2.ready()) throw e;
        console.warn(`[files] kie.ai не принял ${key} (${e.message}) — транзитом через R2`);
        url = await r2.putObject(transitKey(key), fs.readFileSync(file), type);
        via = 'r2';
        scheduleDelete(transitKey(key), TRANSIT_MS);
      }
      patchIndex(key, { file, url, at: Date.now(), via });
      return url;
    })().finally(() => uploading.delete(key)));
  }
  return uploading.get(key);
}

const fresh = (rec) => rec?.url && (rec.via === 'r2' ? Date.now() < (rec.until || rec.at + TRANSIT_MS) - 5 * 60_000 : Date.now() - rec.at < FRESH_MS);

/** Файл с диска под ключом key — для моделей. Возвращает ссылку на него. */
export async function put(key, file, type = typeOf(file)) {
  patchIndex(key, { file, url: null, at: 0 });
  return uploadAny(key, file, type);
}

/** Запомнить файл под ключом без загрузки (готовые видео): ссылка понадобится, только если её попросят (1080p). */
export function keep(key, file) {
  patchIndex(key, { file, url: null, at: 0 });
}

/** Ссылка на файл по ключу — для модели: последняя, если ещё жива; иначе файл загружается заново (с диска или из Telegram). */
export async function link(key) {
  const rec = readIndex()[key];
  if (fresh(rec)) return rec.url;
  const file = await ensureLocal(rec?.file || guessFile(key) || path.join(DATA_DIR, ...String(key).split('/')));
  if (!rec?.file) patchIndex(key, { file });
  return uploadAny(key, file, typeOf(file));
}

/** Несколько ссылок по порядку. */
export const links = (keys) => Promise.all([].concat(keys).map((k) => link(k)));

// ── запасной путь: мой R2 ──
// Владелец 2026-12-06 («сделай сразу с фолбеком r2 мой»): модель kie.ai не взяла файл по ссылке kie.ai — та же задача
// ещё раз, но файлы ссылками из R2 (транзит transit/<ключ>). Объект живёт, пока идёт задача (holdMs — предел на случай
// перезапуска бота), после задачи releaseR2 — удаляется при ближайшей уборке (≤ 10 минут).

/** Ссылка ведёт в R2 (а не в kie.ai). */
export const isR2Url = (url) => /\.r2\.cloudflarestorage\.com\//.test(String(url || ''));

/** Ссылка на файл через R2 (транзит). Последняя ссылка R2 ещё жива — она же, срок продлевается до holdMs. */
export async function r2Link(key, holdMs = TRANSIT_MS) {
  const rec = readIndex()[key];
  const until = Date.now() + holdMs;
  const k = transitKey(key);
  if (rec?.via === 'r2' && fresh(rec)) {
    if ((rec.until || 0) < until) { scheduleDelete(k, holdMs); patchIndex(key, { until }); }
    return rec.url;
  }
  const file = await ensureLocal(rec?.file || guessFile(key) || path.join(DATA_DIR, ...String(key).split('/')));
  const url = await r2.putObject(k, fs.readFileSync(file), typeOf(file));
  scheduleDelete(k, holdMs);
  patchIndex(key, { file, url, at: Date.now(), via: 'r2', until });
  return url;
}

// Отказ по содержанию (фильтр, политика) или по деньгам — дело не в ссылке, через R2 не повторяем.
const NOT_LINK = /sensitive|nsfw|polic|moderat|safety|violat|celebrit|real person|copyright|prohibit|insufficient|not enough (credit|balance)|недостаточно/i;

/**
 * Повторить задачу ссылками R2? Да, если R2 задан, первая попытка шла ссылками kie.ai, денег за неё не списано и отказ
 * не по содержанию. viaR2 — первая попытка уже шла через R2; credits — сколько списала неудачная задача.
 */
export function retryViaR2({ viaR2 = false, credits = 0, code, message = '' } = {}) {
  if (viaR2 || !r2.ready() || Number(credits) > 0) return false;
  if ([401, 402].includes(Number(code))) return false;
  return !NOT_LINK.test(String(message));
}

// Модель не открыла файл по ссылке (анализ видео: лесенка моделей уже перебрана — повторяем, только если дело в ссылке).
const LINK_FAILED = /не смогла открыть|не удалось открыть|идентификатор пользователя|open the video|(failed|unable|cannot|could not|can't)( to)? (open|fetch|download|access|load|read|process)|download|fetch|\burl\b|\b40[34]\b/i;
export const linkFailed = (message) => LINK_FAILED.test(String(message || ''));
// Повтор через R2 — молча (владелец 2026-12-06: «давай без этого уведомления»): только строка в выводе бота и
// viaR2: true у готового результата (data/sessions).

/** Несколько ссылок через R2 по порядку. */
export const r2Links = (keys, holdMs) => Promise.all([].concat(keys).map((k) => r2Link(k, holdMs)));

/** Задача закончилась — транзит этих файлов удалить при ближайшей уборке; следующая ссылка — снова через kie.ai. */
export function releaseR2(keys) {
  const set = new Set([].concat(keys).filter(Boolean));
  if (!set.size) return;
  const soon = Date.now();
  const list = readTransit();
  let changed = false;
  for (const x of list) {
    if (set.has(x.key.replace(/^transit\//, '')) && x.until > soon) { x.until = soon; changed = true; }
  }
  if (changed) writeTransit(list);
  const all = readIndex();
  for (const key of set) if (all[key]?.via === 'r2') patchIndex(key, { url: null, at: 0, via: null, until: null });
}

/**
 * Ссылка «скачать» для человека (файл больше 50 МБ — Telegram его не примет): R2 на сутки, потом объект удаляется;
 * без R2 — ссылка kie.ai (тоже сутки).
 */
export async function longLink(key) {
  if (!r2.ready()) return { url: await link(key), days: 1 };
  const rec = readIndex()[key];
  const file = await ensureLocal(rec?.file || guessFile(key));
  const k = `download/${key}`;
  await r2.putObject(k, fs.readFileSync(file), typeOf(file));
  scheduleDelete(k, LONG_LINK_MS);
  return { url: r2.linkFor(k, LONG_LINK_MS / 1000), days: 1 };
}

/** Ссылка «скачать» для человека, HTML: с предупреждением, что через сутки файла не будет. */
export async function longLinkHtml(key) {
  const { url } = await longLink(key);
  return tr({
    ru: `<a href="${url}">скачать</a> — ссылка работает сутки: скачайте файл, потом он удалится`,
    en: `<a href="${url}">download</a> — the link works for 1 day: save the file, after that it is deleted`,
  });
}

/**
 * Забыть файл (удаление рилса, персонажа). У kie.ai он и так удалится сам через сутки. В R2 до 2026-12-06 файлы
 * клались под своим ключом — такую старую копию удаляем вместе с рилсом или персонажем (нет её — не страшно).
 */
export async function remove(key) {
  if (r2.ready()) await r2.deleteObject(key).catch((e) => console.warn(`[files] R2: ${key} не удалён: ${e.message}`));
  patchIndex(key, null);
}

/**
 * Забыть все файлы из папки id (сессия: «reels/<id>/…», «photos/<id>/…»): записи в files.json и копии в R2, если есть.
 * Возвращает, сколько ключей убрано.
 */
export async function removeUnder(id) {
  const keys = Object.keys(readIndex()).filter((k) => k.split('/').includes(String(id)));
  for (const k of keys) await remove(k);
  return keys.length;
}

/** Удалить из R2 объекты, срок которых вышел (транзит — час, «скачать» — сутки). Возвращает, сколько удалено. */
export async function sweepTransit(now = Date.now()) {
  const list = readTransit();
  const due = list.filter((x) => x.until <= now);
  if (!due.length || !r2.ready()) return 0;
  const left = list.filter((x) => x.until > now);
  let n = 0;
  for (const x of due) {
    try { await r2.deleteObject(x.key); n++; } catch (e) { console.warn(`[files] R2: ${x.key} не удалён: ${e.message}`); left.push(x); }
  }
  writeTransit(left);
  return n;
}
