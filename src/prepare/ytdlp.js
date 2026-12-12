// yt-dlp: метаданные и скачивание рилса. Порт lib/ytdlp.js из ugc-app-local без Electron, YouTube и переводов.
//
// Без входа и без cookies: в ugc-app-local Instagram отдал так 48 рилсов из 48 (с домашнего IP).
// Ночная сборка, закреплённая в vendor/yt-dlp (tools/fetch-yt-dlp.js). Копия в cache/yt-dlp обновляется
// собственным апдейтером yt-dlp (--update-to nightly): при старте бота (не чаще раза в час) и после сбоя,
// похожего на устаревший yt-dlp (тоже не чаще раза в час). Используется та копия, что новее.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FFMPEG as ffmpegPath } from '../core/bins.js';
import { config, CACHE_DIR, VENDOR_DIR } from '../core/config.js';
import { tr } from '../core/i18n.js';

const BUILD = { win32: 'yt-dlp.exe', darwin: 'yt-dlp_macos' }[process.platform] || 'yt-dlp_linux';
const SHIPPED = path.join(VENDOR_DIR, 'yt-dlp', BUILD);
const UPDATED = path.join(CACHE_DIR, 'yt-dlp', BUILD);
const STATE = path.join(CACHE_DIR, 'yt-dlp', 'state.json');
const HOUR = 60 * 60 * 1000;

// Лучшее видео и звук; SDR раньше HDR (HDR дальше по цепочке читается как блёклое).
const FORMAT = 'bv*+ba/b';
const SORT = 'hdr:sdr';

// ── поиск и обновление ─────────────────────────────────────────────────────

function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

async function probe(bin) {
  const r = await exec(bin, ['--version'], { timeout: 30000 });
  const version = r.code === 0 ? r.out.trim() : '';
  return version ? { path: bin, version } : null;
}

let found = null;
/** { path, version } нужного yt-dlp или false. */
export function find() {
  if (!found) found = (async () => {
    if (config.ytdlpPath) { const own = await probe(config.ytdlpPath); if (own) return own; }
    const shipped = fs.existsSync(SHIPPED) ? await probe(SHIPPED) : null;
    const updated = fs.existsSync(UPDATED) ? await probe(UPDATED) : null;
    if (updated && (!shipped || newer(updated.version, shipped.version))) return updated;
    return shipped || false;
  })();
  return found;
}

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')) || {}; } catch { return {}; } };
const keepState = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 2)); };

let updating = null;
/** Обновляет копию в cache/ до последней ночной сборки. true — если версия сменилась. Не чаще раза в час. */
export function update(why = 'failure') {
  if (updating) return updating;
  const last = Date.parse(readState().checkedAt || '') || 0;
  if (Date.now() - last < HOUR) return Promise.resolve(false);
  updating = (async () => {
    const before = await find();
    const at = new Date().toISOString();
    if (!before || (before.path !== SHIPPED && before.path !== UPDATED)) {
      keepState({ checkedAt: at, why, result: 'skipped' });
      return false;
    }
    try {
      if (before.path === SHIPPED) {
        fs.mkdirSync(path.dirname(UPDATED), { recursive: true });
        fs.copyFileSync(SHIPPED, UPDATED);
        if (process.platform !== 'win32') fs.chmodSync(UPDATED, 0o755);
      }
      const r = await exec(UPDATED, ['--update-to', 'nightly'], { timeout: 5 * 60 * 1000 });
      if (r.code !== 0) throw new Error((r.err || r.out).trim().split(/\r?\n/).pop() || `код ${r.code}`);
      fs.rmSync(UPDATED + '.old', { force: true });
    } catch (e) {
      keepState({ checkedAt: at, why, result: 'failed', from: before.version, error: e.message });
      return false;
    }
    found = null;
    const after = await find();
    const moved = !!after && newer(after.version, before.version);
    keepState({ checkedAt: at, why, result: moved ? 'updated' : 'newest', from: before.version, to: after ? after.version : '' });
    if (moved) console.log(`[yt-dlp] обновлён ${before.version} → ${after.version}`);
    return moved;
  })().finally(() => { updating = null; });
  return updating;
}

// ── запуск ─────────────────────────────────────────────────────────────────

function killTree(p) {
  if (!p?.pid) return;
  if (process.platform === 'win32') { try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }); } catch { /* уже нет */ } return; }
  try { p.kill('SIGTERM'); } catch { /* уже нет */ }
}

function exec(bin, args, { timeout = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    let out = ''; let err = '';
    const p = spawn(bin, args, { windowsHide: true });
    const timer = setTimeout(() => killTree(p), timeout);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

async function run(args, opts) {
  const f = await find();
  if (!f) throw new Error(tr({ ru: 'yt-dlp не найден: запустите npm run fetch-yt-dlp', en: 'yt-dlp not found: run npm run fetch-yt-dlp' }));
  return exec(f.path, args, opts);
}

// Отказ сайта, сказанный словами. Такой отказ — про контент, а не про возраст yt-dlp, поэтому обновление не запускается.
// Третье поле — вид отказа: adult — Instagram отдаёт только вошедшим, permanent — дело не в скачивании.
const REFUSALS = [
  [/(isn't available to everyone|certain audiences)/i,
    { ru: 'Instagram скрыл этот пост от части аудитории (чувствительный контент), без входа в аккаунт его не скачать',
      en: 'Instagram hid this post from part of the audience (sensitive content); it cannot be downloaded without logging in' }, 'adult'],
  [/(empty media response|not granting access|login required|log in to|sign in to|requires? (a )?login|use --cookies|account is private|age.?restricted)/i,
    { ru: 'Instagram показывает это только тем, кто вошёл в аккаунт', en: 'Instagram only shows this to logged-in users' }, 'adult'],
  [/(there is no video in this post|no video formats found)/i, { ru: 'в посте нет видео', en: 'there is no video in the post' }, 'permanent'],
  [/(ip address is blocked|not available in your country|geo.?restrict)/i, { ru: 'видео недоступно из этой страны или с этого IP', en: 'the video is not available from this country or IP' }, ''],
  [/private video/i, { ru: 'видео закрыто', en: 'the video is private' }, 'permanent'],
  [/unsupported url/i, { ru: 'это не ссылка на пост', en: "this isn't a link to a post" }, 'permanent'],
  [/(http error 404|video unavailable|has been removed|does not exist|no longer available|post isn't available|page not found)/i, { ru: 'видео удалено или недоступно', en: 'the video was removed or is unavailable' }, 'permanent'],
];
const refusalHit = (text) => REFUSALS.find(([re]) => re.test(text || ''));
const refusal = (text) => { const h = refusalHit(text); return h ? tr(h[1]) : ''; };

function lastError(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const e = lines.filter((l) => /^ERROR:/.test(l)).pop() || lines.pop() || '';
  return e.replace(/^ERROR:\s*/, '').replace(/^\[[^\]]+\]\s*[^:]*:\s*/, '').replace(/;?\s*please report this issue.*$/i, '').trim().slice(0, 240);
}

function failure(text, tail = tr({ ru: 'Пришлите видео файлом.', en: 'Send the video as a file.' })) {
  const hit = refusalHit(text);
  const r = hit ? tr(hit[1]) : '';
  const why = (r || lastError(text) || tr({ ru: 'yt-dlp не объяснил причину', en: 'yt-dlp gave no reason' })).replace(/[.\s]+$/, '');
  const e = new Error(tr({ ru: `Не удалось скачать: ${why}.${tail ? ` ${tail}` : ''}`, en: `Download failed: ${why}.${tail ? ` ${tail}` : ''}` }));
  e.refused = !!r;
  // Для текста неудачи (владелец 2026-12-04): adult — Instagram отдаёт только вошедшим (обычно аккаунт помечен 18+),
  // permanent — дело не в скачивании (удалено, закрыто, нет видео, не та ссылка): «скоро заработает» не обещаем.
  e.adult = hit?.[2] === 'adult';
  e.permanent = hit?.[2] === 'permanent';
  e.why = why;
  return e;
}

/** Вызов с одной повторной попыткой после обновления yt-dlp (если сбой не похож на отказ сайта). */
async function withUpdate(call) {
  const r = await call();
  if (r.code === 0 || refusal(r.err)) return r;
  return (await update('failure')) ? call() : r;
}

/** Метаданные поста. Карусель приходит списком — берём первое видео. */
export async function info(url) {
  const args = ['--dump-single-json', '--no-warnings', '--no-progress', '--no-playlist', '-f', FORMAT, '-S', SORT, url];
  const r = await withUpdate(() => run(args, { timeout: 180000 }));
  if (r.code !== 0) throw failure(r.err);
  let raw = JSON.parse(r.out);
  let count = 1;
  if (raw._type === 'playlist') {
    const entries = (raw.entries || []).filter(Boolean);
    if (!entries.length) throw Object.assign(new Error(tr({ ru: 'В посте нет видео.', en: 'There is no video in the post.' })), { refused: true });
    count = entries.length;
    raw = { ...entries[0], description: raw.description || entries[0].description, uploader: raw.uploader || entries[0].uploader };
  }
  return {
    id: String(raw.id || ''),
    site: String(raw.extractor_key || ''),
    url: raw.webpage_url || url,
    author: raw.uploader || raw.channel || '',
    caption: String(raw.description || '').slice(0, 2000),
    duration: Number(raw.duration || 0),
    width: Number(raw.width || 0),
    height: Number(raw.height || 0),
    count,
  };
}

/** Скачивает видео в `outFile` (mp4). Из карусели — первое видео. */
export const download = (url, outFile) => downloadItem(url, 1, outFile);

/** Видео №n поста (карусели; у одиночного видео n = 1) в `outFile` (mp4). */
export async function downloadItem(url, n, outFile, tail) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const args = ['-f', FORMAT, '-S', SORT, '--merge-output-format', 'mp4', '-o', outFile,
    '--no-warnings', '--no-progress', '--yes-playlist', '--playlist-items', String(n),
    '--ffmpeg-location', path.dirname(ffmpegPath), url];
  const r = await withUpdate(() => run(args));
  if (r.code !== 0) throw failure(r.err, tail);
  if (!fs.existsSync(outFile)) throw new Error(tr({
    ru: `yt-dlp завершился, но файла нет.${tail === '' ? '' : ` ${tail || 'Пришлите видео файлом.'}`}`,
    en: `yt-dlp finished, but there is no file.${tail === '' ? '' : ` ${tail || 'Send the video as a file.'}`}`,
  }));
  return outFile;
}

/**
 * Пост целиком (владелец 2026-12-04: посты Instagram с каруселью или фото — во «Входящие фото»): кадры по порядку — фото и
 * видео. Фото yt-dlp отдаёт только с --ignore-no-formats-error (форматов у них нет): картинка — лучшая из thumbnails
 * (проверено: 960×1200 без входа в аккаунт). Возвращает { id, url, author, name, caption, items: [{ n, type, url? }] }.
 */
export async function post(url) {
  const args = ['--dump-single-json', '--no-warnings', '--no-progress', '--ignore-no-formats-error', '--yes-playlist', url];
  const r = await withUpdate(() => run(args, { timeout: 180000 }));
  if (r.code !== 0) throw failure(r.err, '');
  const raw = JSON.parse(r.out);
  const entries = raw._type === 'playlist' ? (raw.entries || []).filter(Boolean) : [raw];
  const items = entries.map((e, i) => {
    const video = (e.formats || []).length > 0; // у фото форматов нет
    const image = e.thumbnail || e.thumbnails?.at(-1)?.url || '';
    return video ? { n: i + 1, type: 'video', duration: Number(e.duration || 0) } : (image ? { n: i + 1, type: 'photo', url: image } : null);
  }).filter(Boolean);
  if (!items.length) throw Object.assign(new Error(tr({ ru: 'Не удалось скачать: в посте нет ни фото, ни видео.', en: 'Download failed: there is no photo or video in the post.' })), { refused: true });
  return {
    id: String(raw.id || ''),
    url: raw.webpage_url || url,
    author: String(raw.channel || raw.uploader_id || ''),
    name: String(raw.uploader || ''),
    caption: String(raw.description || '').slice(0, 4000),
    items,
  };
}
