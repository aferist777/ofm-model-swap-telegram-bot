// Скачивание Instagram через Apify (владелец 2026-12-05: «скачивание роликов — на Apify», yt-dlp — запасной путь).
// Ключ владельца APIFY_TOKEN (только в bot.env — его решение).
// Источники по очереди (владелец 2026-12-06: «нам нужно железно скачивать посты с инстаграм»): следующий — только если
// предыдущий не отдал ни фото, ни видео (отказ, пусто, сбой).
//   1. apify/instagram-scraper — ≈ $0.0027 за ссылку; фото карусели в полном размере (3072×4096). 18+ посты
//      (age-restricted) НЕ отдаёт: «restricted_page» — Instagram показывает их только вошедшим.
//   2. data-slayer/instagram-post-details — ≈ $0.002 за запуск + $0.0025 за пост; 18+ отдаёт; фото 1080×1440.
//   3. apidojo/instagram-scraper-api — ≈ $0.005 за ссылку + $0.0005 за пост; 18+ отдаёт; фото 1080×1440.
// Тест 2026-12-06 (платный, по «да» владельца, ≈ $0.05): 18+ карусель, рилс и карусель из 7 фото — 2 и 3 отдали всё,
// ссылки на файлы скачиваются без заголовков; apify/instagram-api-scraper — тот же отказ, что у 1;
// seemuapps/instagram-video-downloader — «Upstream API 502» на всём. Раньше (2026-12-05, scripts/paid/apify-test.js):
// пост, который yt-dlp не берёт («только вошедшим»), 1 отдал; фото карусели у yt-dlp — 960×1200.
// Не вышло ни у одного (нет ключа, не Instagram, удалён, закрытый аккаунт) — вызывающий идёт в yt-dlp (src/prepare/ytdlp.js).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { blocked } from '../kie/client.js';

const API = 'https://api.apify.com/v2/acts';
const IG = /^https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]+)/i;

/** Ссылку можно отдать Apify: ключ есть и это пост / рилс Instagram. */
export const usable = (url) => !!config.apifyToken && IG.test(String(url || ''));
/**
 * Месту можно Apify (этап Е; владелец 2026-12-06: без ключа kie.ai — «только через yt-dlp, без Apify»): Apify платный
 * и идёт с ключа владельца бота — в группе пользователя без ключа с балансом его не зовём.
 */
export const allowed = async () => !(await blocked());

/** Ссылка без лишнего (?img_index, ?igsh…): https://www.instagram.com/p/<код>/ — для запасных источников. */
export const cleanUrl = (url) => {
  const code = String(url || '').match(IG)?.[1];
  return code ? `https://www.instagram.com/p/${code}/` : String(url || '');
};

// Один пост за короткое время спрашиваем один раз: /p/ с одним видео сначала смотрит раздел постов, потом его же
// скачивает раздел рилсов — второй платный запрос не нужен. Ссылки на файлы Instagram живут часы, держим 10 минут.
const recent = new Map(); // ссылка → { at, promise }
const KEEP_MS = 10 * 60_000;

const num = (v) => Number(v || 0);
const largest = (list) => (Array.isArray(list) ? [...list].filter((x) => x?.url).sort((a, b) => num(b.width) - num(a.width))[0] : null);

// ── разбор ответа каждого источника в один вид: { id, url, author, name, caption, items } ──

/** apify/instagram-scraper: ошибка — полем error; карусель — childPosts; videoUrl / displayUrl. */
function fromApify(list, url) {
  const it = Array.isArray(list) ? list[0] : null;
  if (!it) throw new Error('пустой ответ');
  if (it.error) throw new Error(`${it.error}${it.errorDescription ? ` — ${it.errorDescription}` : ''}`);
  const kids = Array.isArray(it.childPosts) && it.childPosts.length ? it.childPosts : [it];
  const items = kids.map((x, i) => {
    const size = { width: num(x.dimensionsWidth), height: num(x.dimensionsHeight) };
    if (x.videoUrl) return { n: i + 1, type: 'video', url: x.videoUrl, duration: num(x.videoDuration), ...size };
    if (x.displayUrl) return { n: i + 1, type: 'photo', url: x.displayUrl, ...size };
    return null;
  });
  return { id: it.shortCode || it.id, url: it.url || url, author: it.ownerUsername, name: it.ownerFullName, caption: it.caption, items };
}

/** data-slayer/instagram-post-details: ответ Instagram как есть — media_type 1 фото, 2 видео, 8 карусель (carousel_media). */
function fromSlayer(list, url) {
  const it = Array.isArray(list) ? list.find((x) => x && (x.code || x.media_type)) : null;
  if (!it) throw new Error('пустой ответ');
  const kids = Array.isArray(it.carousel_media) && it.carousel_media.length ? it.carousel_media : [it];
  const items = kids.map((x, i) => {
    const v = largest(x.video_versions);
    const videoUrl = v?.url || x.video_url;
    if (videoUrl) return { n: i + 1, type: 'video', url: videoUrl, duration: num(x.video_duration), width: num(v?.width || x.original_width), height: num(v?.height || x.original_height) };
    const p = largest(x.image_versions?.items || x.image_versions2?.candidates);
    return p ? { n: i + 1, type: 'photo', url: p.url, width: num(p.width), height: num(p.height) } : null;
  });
  return { id: it.code, url: it.code ? `https://www.instagram.com/p/${it.code}/` : url, author: it.user?.username, name: it.user?.full_name, caption: it.caption?.text, items };
}

/** apidojo/instagram-scraper-api: isCarousel → carouselMedia (type 1 фото, 2 видео); видео — video.url, фото — image.url. */
function fromDojo(list, url) {
  const it = Array.isArray(list) ? list.find((x) => x && (x.code || x.isVideo != null)) : null;
  if (!it) throw new Error('пустой ответ');
  if (it.isAvailable === false) throw new Error('пост недоступен');
  const kids = it.isCarousel && Array.isArray(it.carouselMedia) && it.carouselMedia.length ? it.carouselMedia : [it];
  const items = kids.map((x, i) => {
    const video = x.video?.url || x.videoUrl || (Number(x.type) === 2 && /\.mp4(\?|$)/i.test(String(x.url)) ? x.url : null);
    if (video || x.isVideo || Number(x.type) === 2) {
      // Видео без ссылки на файл — url пустой: этот кадр скачает yt-dlp (src/sections/posts/run.js).
      return { n: i + 1, type: 'video', url: video || null, duration: num(x.video?.duration), width: num(x.video?.width || x.width), height: num(x.video?.height || x.height) };
    }
    const photo = x.image?.url || x.url;
    return photo ? { n: i + 1, type: 'photo', url: photo, width: num(x.image?.width || x.width), height: num(x.image?.height || x.height) } : null;
  });
  return { id: it.code, url: it.code ? `https://www.instagram.com/p/${it.code}/` : url, author: it.owner?.username, name: it.owner?.fullName, caption: it.caption, items };
}

export const SOURCES = [
  { name: 'Apify', actor: 'apify~instagram-scraper', runSec: 150, input: (url) => ({ directUrls: [url], resultsType: 'posts', resultsLimit: 1, addParentData: false }), parse: fromApify, clean: false },
  { name: 'data-slayer', actor: 'data-slayer~instagram-post-details', runSec: 90, input: (url) => ({ postUrls: [url] }), parse: fromSlayer, clean: true },
  { name: 'apidojo', actor: 'apidojo~instagram-scraper-api', runSec: 90, input: (url) => ({ startUrls: [url], maxItems: 1 }), parse: fromDojo, clean: true },
];

async function askOne(src, url) {
  const res = await fetch(`${API}/${src.actor}/run-sync-get-dataset-items?timeout=${src.runSec}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apifyToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(src.input(src.clean ? cleanUrl(url) : url)),
    signal: AbortSignal.timeout((src.runSec + 30) * 1000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const p = src.parse(await res.json(), url);
  const items = p.items.filter(Boolean);
  if (!items.length) throw new Error('в посте нет ни фото, ни видео');
  return {
    id: String(p.id || ''),
    url: p.url || url,
    author: String(p.author || ''),
    name: String(p.name || ''),
    caption: String(p.caption || '').slice(0, 4000),
    items,
    via: src.name,
  };
}

/** Источники по очереди; ошибка — со всеми причинами: «Apify: …; data-slayer: …; apidojo: …». */
async function ask(url) {
  const why = [];
  for (const src of SOURCES) {
    try {
      const p = await askOne(src, url);
      if (why.length) console.log(`[apify] ${cleanUrl(url)}: отдал ${src.name} (до него: ${why.join('; ')})`);
      return p;
    } catch (e) { why.push(`${src.name}: ${e.message}`); }
  }
  throw new Error(why.join('; '));
}

/**
 * Пост по ссылке: { id, url, author (ник), name (имя), caption, items: [{ n, type: 'video'|'photo', url, duration?,
 * width, height }], via — какой источник отдал } — кадры по порядку (у видео без ссылки url — null). Ошибка — с текстом
 * «Apify: …; data-slayer: …; apidojo: …» (вызывающий пишет её в лог и берёт yt-dlp).
 */
export function post(url) {
  const now = Date.now();
  for (const [k, v] of recent) if (now - v.at > KEEP_MS) recent.delete(k);
  const hit = recent.get(url);
  if (hit) return hit.promise;
  const promise = ask(url);
  recent.set(url, { at: now, promise });
  promise.catch(() => recent.delete(url));
  return promise;
}

/** Имена остальных источников (кроме name) — по порядку: у кого спросить тот же пост, если файл первого не годится. */
export const otherSources = (name) => SOURCES.map((s) => s.name).filter((n) => n !== name);

/** Тот же пост у одного источника name (платный запрос; для перекачки файла без звука, src/prepare/sound.js). */
export const postFrom = (name, url) => askOne(SOURCES.find((s) => s.name === name), url);

/** Файл по ссылке из ответа Apify (CDN Instagram) — в file. */
export async function save(url, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const res = await fetch(url, { signal: AbortSignal.timeout(5 * 60_000) });
  if (!res.ok) throw new Error(`Apify: файл не скачался (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('Apify: файл пустой');
  fs.writeFileSync(file, buf);
  return file;
}
