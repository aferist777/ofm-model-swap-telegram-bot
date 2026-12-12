// Отправка фото и видео через Telegram file_id (решение владельца 2026-11-26): файл грузится в Telegram один раз,
// file_id запоминается, дальше то же фото/видео отправляется мгновенно — превью персонажей при листании, галереи,
// рилсы и результаты. Кэш: data/fileids.json, ключ — путь к файлу (относительно папки проекта) + размер + время
// изменения (изменился файл — загрузится заново). Если Telegram не принял старый file_id, файл загружается заново и id обновляется.
import fs from 'node:fs';
import path from 'node:path';
import { InputFile, InputMediaBuilder } from 'grammy';
import { DATA_DIR, config } from '../core/config.js';
import { toRel } from '../core/paths.js';
import { thumbnail, toJpeg } from '../prepare/media.js';
import { tr } from '../core/i18n.js';

const FILE = path.join(DATA_DIR, 'fileids.json');
const readDisk = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
let cache = readDisk();

// Запись — слиянием с тем, что уже на диске: кэш пишут и бот, и тестовые скрипты.
// Кэш — только ускорение: если запись не удалась (Windows иногда держит файл), бот работает дальше.
function writeDisk() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(cache, null, 1));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.warn('[media] кэш file_id не записан:', e.message); }
}
function persist(drop) {
  cache = { ...readDisk(), ...cache };
  if (drop) delete cache[drop];
  writeDisk();
}

// as — как файл отправлен: '' — фото/видео, 'doc' — документом. У одного файла это разные file_id
// (видео в листании «Готовые», тот же файл документом под готовым результатом), поэтому и ключи разные.
const keyOf = (file, as = '') => {
  try { const st = fs.statSync(file); return `${toRel(path.resolve(file))}|${st.size}|${Math.round(st.mtimeMs)}${as ? `|${as}` : ''}`; } catch { return null; }
};
// Файла на диске уже нет (уборка через час, src/core/cleanup.js), а в Telegram он остался — запись кэша по его пути
// (последняя): { id, size } или null. as: '' — фото/видео, 'doc' — документом, 'in' — его прислал человек.
function goneEntry(file, as = '') {
  const rel = toRel(path.resolve(file));
  let best = null;
  for (const [k, v] of Object.entries(cache)) {
    const parts = k.split('|');
    if (parts[0] !== rel || (parts[3] || '') !== as || !v?.id) continue;
    if (!best || String(v.at || '') > String(best.at || '')) best = { id: v.id, size: Number(parts[1]) || 0, at: v.at };
  }
  return best;
}
const cachedId = (file, as) => {
  const k = keyOf(file, as);
  if (k) return cache[k]?.id || null;
  return goneEntry(file, as)?.id || null;
};
/** file_id, под которым этот файл уже был в Telegram (as 'doc' — документом), или null. */
export const cachedFileId = (file, as = '') => { cache = { ...readDisk(), ...cache }; return cachedId(file, as); };

const AS_ORDER = ['doc', 'in', '']; // для возврата файла: оригинал документом, присланный человеком, потом фото/видео

/** Файл нужен на диске (загрузить в Telegram заново): удалён — вернуть из Telegram (другой file_id: документ ↔ видео). */
async function here(file) {
  if (fs.existsSync(file)) return file;
  try { return await restore(file); } catch {
    throw new Error(tr({ ru: 'файла уже нет у бота — он остался в чате выше', en: 'the file is no longer with the bot — it is still in the chat above' }));
  }
}

/** Файл можно показать или вернуть: он на диске или остался в Telegram. */
export function available(file) {
  if (!file) return false;
  if (fs.existsSync(file)) return true;
  cache = { ...readDisk(), ...cache };
  return AS_ORDER.some((as) => goneEntry(file, as));
}

/** Размер файла: с диска, а удалённого — из записи кэша (или null). */
export function knownSize(file) {
  try { return fs.statSync(file).size; } catch { /* удалён */ }
  cache = { ...readDisk(), ...cache };
  for (const as of AS_ORDER) { const e = goneEntry(file, as); if (e?.size) return e.size; }
  return null;
}

/** Файл, который прислал человек (скачан из его сообщения): запомнить file_id — после уборки файл вернётся из Telegram. */
export function rememberIncoming(file, fileId) {
  const k = keyOf(file, 'in');
  if (k && fileId) { cache[k] = { id: fileId, at: new Date().toISOString() }; persist(); }
}

/**
 * Вернуть удалённый файл из Telegram на то же место (решение владельца 2026-12-06: «если скачанные картинки и рилсы
 * можно брать из телеграм, то так и делаем»). Боту Telegram отдаёт файлы до 20 МБ. Возвращает путь или ошибку.
 */
export async function restore(file) {
  if (fs.existsSync(file)) return file;
  cache = { ...readDisk(), ...cache };
  const found = AS_ORDER.map((as) => ({ as, e: goneEntry(file, as) })).filter((x) => x.e);
  if (!found.length) throw new Error(tr({ ru: 'в Telegram этого файла у бота нет', en: 'the bot has no copy of this file in Telegram' }));
  let lastErr;
  for (const { as, e } of found) {
    try {
      const info = await (await fetch(`https://api.telegram.org/bot${config.telegramToken}/getFile?file_id=${encodeURIComponent(e.id)}`)).json();
      if (!info.ok) throw new Error(info.description || 'getFile');
      const res = await fetch(`https://api.telegram.org/file/bot${config.telegramToken}/${info.result.file_path}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      // Тот же file_id — под новым ключом (новое время файла): повторная отправка пойдёт без загрузки.
      const k = keyOf(file, as);
      if (k) { cache[k] = { id: e.id, at: new Date().toISOString() }; persist(); }
      console.log(`[media] ${toRel(path.resolve(file))} вернулся из Telegram`);
      return file;
    } catch (err) { lastErr = err; }
  }
  throw new Error(tr({ ru: `Telegram не отдал файл: ${lastErr?.message}`, en: `Telegram did not return the file: ${lastErr?.message}` }));
}

/** file_id из отправленного сообщения: у фото — самый большой размер. */
function fileIdOf(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.photo?.length) return m.photo.at(-1).file_id;
  return m.video?.file_id || m.animation?.file_id || m.document?.file_id || null;
}

function remember(file, msg, as) {
  const k = keyOf(file, as);
  const id = as === 'doc' ? msg?.document?.file_id : fileIdOf(msg);
  if (k && id && cache[k]?.id !== id) { cache[k] = { id, at: new Date().toISOString() }; persist(); }
}

function forget(file, as) {
  const k = keyOf(file, as);
  if (k) { delete cache[k]; persist(k); }
}

// «wrong file identifier», «file reference expired» и т.п. — тогда грузим файл заново.
const badFileId = (e) => /file|identifier|reference/i.test(String(e?.description || e?.message || ''));

/**
 * Отправить одно фото/видео (as 'doc' — документ): send(media) получает file_id (если файл уже был в Telegram)
 * или InputFile. Возвращает то, что вернул send (сообщение).
 */
export async function sendMedia(file, send, filename, as = '') {
  const id = cachedId(file, as);
  if (id) {
    try { return await send(id); } catch (e) { if (!badFileId(e)) throw e; forget(file, as); }
  }
  await here(file);
  const msg = await send(new InputFile(file, filename));
  remember(file, msg, as);
  return msg;
}

/** Имя файла для Telegram из частей: «русая с бантиками — @автор — 2.5 Flash — №2.mp4». */
export const fileName = (parts, ext = '.mp4') => `${parts.filter(Boolean).join(' — ')
  .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'video'}${ext}`;

/** Обложка картинки-документа: JPEG 320 px (у Telegram лимит обложки — 320 px и 200 КБ). */
async function imageThumb(file, out) {
  try { return await toJpeg(file, out, 320); } catch (e) { console.warn('[thumb] обложка не сделана:', e.message); return null; }
}

/**
 * Готовое видео или картинка — файлом (видео — решение владельца 2026-11-28, фото фотосессии — 2026-12-01):
 * документ с понятным именем — сохраняется в исходном качестве (фото Telegram пережимает). Telegram сам делает
 * из mp4 видео — disable_content_type_detection это выключает. Обложка — кадр из видео или уменьшенная картинка
 * (рядом с файлом, <имя>-thumb.jpg); при отправке по file_id обложка уже у файла.
 * opts: { filename, caption, kb, replyTo, extra } — replyTo: ответом на это сообщение (статус задачи);
 * extra — ещё параметры отправки (message_thread_id — в тему группы).
 */
export async function sendFile(api, chatId, file, { filename, caption, kb, replyTo, extra = {} } = {}) {
  const image = /\.(png|jpe?g|webp)$/i.test(file);
  const thumbFile = `${file.replace(/\.[^.\\/]+$/, '')}-thumb.jpg`;
  // Файла на диске уже нет (уборка) — он уйдёт по file_id, обложка уже у него.
  const thumb = fs.existsSync(thumbFile) ? thumbFile : !fs.existsSync(file) ? null
    : await (image ? imageThumb(file, thumbFile) : thumbnail(file, thumbFile).catch(() => null));
  const opts = {
    ...extra, caption, parse_mode: 'HTML', reply_markup: kb, disable_content_type_detection: true,
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  };
  return sendMedia(file, (m) => api.sendDocument(chatId, m, typeof m === 'string' || !thumb ? opts : { ...opts, thumbnail: new InputFile(thumb) }),
    filename, 'doc');
}

/**
 * Тот же готовый файл (документом, как sendFile) — на месте сообщения messageId: «Ещё раз» под готовым по кадру
 * «Входящих фото» ставит новый вариант вместо прежнего (src/bot/frame.js). Возвращает сообщение от Telegram; не вышло —
 * ошибка (вызывающий пришлёт файл новым сообщением).
 */
export async function editFile(api, chatId, messageId, file, { filename, caption, kb } = {}) {
  const image = /\.(png|jpe?g|webp)$/i.test(file);
  const thumbFile = `${file.replace(/\.[^.\\/]+$/, '')}-thumb.jpg`;
  const thumb = fs.existsSync(thumbFile) ? thumbFile : !fs.existsSync(file) ? null
    : await (image ? imageThumb(file, thumbFile) : thumbnail(file, thumbFile).catch(() => null));
  const attempt = (m) => api.editMessageMedia(chatId, messageId, InputMediaBuilder.document(m, {
    caption, parse_mode: 'HTML', disable_content_type_detection: true,
    ...(typeof m === 'string' || !thumb ? {} : { thumbnail: new InputFile(thumb) }),
  }), { reply_markup: kb });
  let msg = null;
  const id = cachedId(file, 'doc');
  if (id) {
    try { msg = await attempt(id); } catch (e) { if (!badFileId(e) || cannotEdit(e)) throw e; forget(file, 'doc'); }
  }
  if (!msg) { await here(file); msg = await attempt(new InputFile(file, filename)); }
  remember(file, msg, 'doc');
  return msg;
}

/**
 * Альбом: items = [{ type: 'photo' | 'video', file, options }]. send(inputMedia[]) — обычно api.sendMediaGroup.
 * Запоминает file_id каждого элемента по порядку.
 */
export async function sendAlbum(items, send) {
  const build = (useCache) => items.map((x) => {
    const m = (useCache && cachedId(x.file)) || new InputFile(x.file);
    return x.type === 'video' ? InputMediaBuilder.video(m, x.options) : InputMediaBuilder.photo(m, x.options);
  });
  let msgs;
  try { msgs = await send(build(true)); } catch (e) {
    if (!badFileId(e)) throw e;
    items.forEach((x) => forget(x.file));
    for (const x of items) await here(x.file);
    msgs = await send(build(false));
  }
  (msgs || []).forEach((m, i) => items[i] && remember(items[i].file, m));
  return msgs;
}

const tgText = (e) => String(e?.description || e?.message || '');
// Сообщение нельзя поменять на фото/видео: оно текстовое, удалено или слишком старое — тогда присылаем новое.
const cannotEdit = (e) => /no media|can't be edited|message to edit not found|MESSAGE_ID_INVALID/i.test(tgText(e));

/**
 * Листание: заменить фото или видео в том же сообщении. media = { type: 'photo' | 'video' | 'animation', file, filename,
 * caption, extra } (animation — заглушка «идёт генерация» в кадре «Входящих фото», src/bot/frame.js).
 * Заменили — сообщение от Telegram (по нему видны отпечатки новой картинки) или true (там уже это же: повторное нажатие,
 * пока грузилась картинка, — «message is not modified»);
 * false — это сообщение не поменять, пусть вызывающий пришлёт новое. Остальные ошибки — наверх (без дубля карточки).
 */
export async function editMedia(api, chatId, messageId, { type, file, filename, caption, extra = {} }, replyMarkup) {
  const build = (m) => ({ video: InputMediaBuilder.video, animation: InputMediaBuilder.animation }[type] || InputMediaBuilder.photo)(m, { caption, parse_mode: 'HTML', ...extra });
  const attempt = (m) => api.editMessageMedia(chatId, messageId, build(m), { reply_markup: replyMarkup });
  let msg = null;
  try {
    const id = cachedId(file);
    if (id) {
      try { msg = await attempt(id); } catch (e) { if (!badFileId(e) || /not modified/i.test(tgText(e))) throw e; forget(file); }
    }
    if (!msg) { await here(file); msg = await attempt(new InputFile(file, filename)); }
  } catch (e) {
    if (/not modified/i.test(tgText(e))) return true;
    if (cannotEdit(e)) return false;
    throw e;
  }
  remember(file, msg);
  return msg && typeof msg === 'object' ? msg : true;
}

/**
 * Фото или видео с подписью на месте сообщения messageId (Telegram ставит медиа и вместо текста) или новым сообщением.
 * v = { type: 'photo' | 'video', file, filename, caption, kb }. Возвращает id сообщения.
 */
export async function mediaInPlace(api, chatId, messageId, { type, file, filename, caption, kb }) {
  const extra = type === 'video' ? { supports_streaming: true } : {};
  if (messageId && await editMedia(api, chatId, messageId, { type, file, filename, caption, extra }, kb)) return messageId;
  const opts = { caption, parse_mode: 'HTML', reply_markup: kb, ...extra };
  const m = await sendMedia(file, (x) => (type === 'video' ? api.sendVideo(chatId, x, opts) : api.sendPhoto(chatId, x, opts)), filename);
  return m?.message_id;
}
