// prepareReel: ссылка или файл → видео в R2 под требования Seedance + подписанная ссылка.
// Это единственное место, где нужны yt-dlp и ffmpeg. Сейчас выполняется локально,
// при переезде на Cloudflare станет вызовом контейнера с тем же ответом.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sessionDir } from '../core/paths.js';
import * as ytdlp from './ytdlp.js';
import * as apify from './apify.js';
import { probe, toReference, durationProblem } from './media.js';
import { hasSound, replaceSilent } from './sound.js';
import * as files from '../core/files.js';

/**
 * Видео поста Instagram через Apify (первое видео карусели) в outFile: { source, file } или null — не вышло (нет ключа,
 * не Instagram, ответ без видео, сбой Apify), тогда yt-dlp. Слишком длинное видео — отказ сразу, без yt-dlp.
 */
export async function viaApify(url, outFile) {
  if (!apify.usable(url) || !(await apify.allowed())) return null;
  let p;
  try { p = await apify.post(url); } catch (e) { console.warn(`[apify] ${e.message} — качаю через yt-dlp`); return null; }
  const videos = p.items.filter((x) => x.type === 'video');
  if (!videos.length) return null; // нет видео — пусть yt-dlp скажет это своими словами
  const v = videos[0];
  const early = v.duration ? durationProblem(v.duration) : '';
  if (early) throw Object.assign(new Error(early), { refused: true });
  if (!v.url) return null; // источник знает, что это видео, но ссылки на файл не дал — пусть yt-dlp
  try { await apify.save(v.url, outFile); } catch (e) { console.warn(`[apify] ${e.message} — качаю через yt-dlp`); return null; }
  const source = {
    id: p.id, site: 'Instagram', url: p.url, author: p.name || p.author, caption: p.caption.slice(0, 2000),
    duration: v.duration, width: v.width, height: v.height, count: p.items.length, via: 'apify', from: p.via,
  };
  // Файл без звука (2026-12-06, src/prepare/sound.js): yt-dlp — он сам склеивает видео со звуком, бесплатно; не вышло —
  // остальные источники Apify. Чей файл встал на место — в source.sound.
  if ((await hasSound(outFile)) === false) {
    console.warn(`[apify] ${p.via}: видео без звука — перекачиваю (${apify.cleanUrl(url)})`);
    const sound = await replaceSilent(outFile, [
      { name: 'yt-dlp', get: (alt) => ytDownload(url, alt) },
      ...apify.otherSources(p.via).map((name) => ({
        name,
        get: async (alt) => {
          const q = await apify.postFrom(name, url);
          const w = q.items.find((x) => x.type === 'video' && x.url);
          if (!w) throw new Error('видео нет');
          await apify.save(w.url, alt);
        },
      })),
    ]);
    console.log(sound ? `[apify] звук вернул ${sound}` : '[apify] звука нет ни у одного источника — рилс без звука');
    source.sound = sound || 'нет';
  }
  return { source, file: outFile };
}

// Только для проверок: чем перекачивать немой файл «через yt-dlp» (настоящий ходит в сеть); без аргумента — как обычно.
let ytDownload = ytdlp.download;
export const useYtDownload = (fn = null) => { ytDownload = fn || ytdlp.download; };

export const newId = () => new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex');

/**
 * @param {{ url?: string, file?: string }} src  ссылка на пост или локальный файл
 * @param dir  куда класть файлы рилса (по умолчанию tmp/reels/<id>; проверочные скрипты — в tmp/tests/)
 * @returns {{ id, source, duration, width, height, hasAudio, r2Key, videoUrl, dir }}
 */
export async function prepareReel(src, { onStep = () => {}, id = newId(), dir = sessionDir('reel', id) } = {}) {
  fs.mkdirSync(dir, { recursive: true });

  let original = src.file;
  let source = { file: src.file };
  if (src.url) {
    onStep('download');
    // Instagram — сначала Apify (src/prepare/apify.js, владелец 2026-12-05), не вышло — yt-dlp, как раньше.
    const got = await viaApify(src.url, path.join(dir, 'source.mp4'));
    if (got) ({ source, file: original } = got);
    else {
      source = await ytdlp.info(src.url);
      // Проверяем длину до скачивания, если сайт её сообщил.
      const early = source.duration ? durationProblem(source.duration) : '';
      if (early) throw Object.assign(new Error(early), { refused: true });
      original = await ytdlp.download(src.url, path.join(dir, 'source.mp4'));
    }
  }

  onStep('check');
  const meta = await probe(original);
  const problem = durationProblem(meta.duration);
  if (problem) throw Object.assign(new Error(problem), { refused: true });

  onStep('transcode');
  const refFile = path.join(dir, 'ref.mp4');
  const ref = await toReference(original, refFile, meta);

  onStep('upload');
  const r2Key = `reels/${id}/ref.mp4`;
  const videoUrl = await files.put(r2Key, refFile, 'video/mp4');

  const result = { id, source, duration: ref.duration, width: ref.width, height: ref.height, hasAudio: ref.hasAudio, r2Key, videoUrl, dir };
  fs.writeFileSync(path.join(dir, 'reel.json'), JSON.stringify(result, null, 2));
  return result;
}
