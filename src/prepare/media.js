// ffprobe / ffmpeg: длина видео и пережатие под требования Seedance к видео на входе.
import { spawn } from 'node:child_process';
import { FFMPEG as ffmpegPath, FFPROBE } from '../core/bins.js';
import { tr } from '../core/i18n.js';

// Seedance 2.5 / Flash: 480p–720p, всего пикселей в кадре 409 600–927 408, 24–60 кадров в секунду.
export const MIN_PIXELS = 409600;
export const MAX_PIXELS = 927408;
export const SHORT_SIDE = 720;
export const MIN_SECONDS = 4;
export const MAX_SECONDS = 30;

function run(bin, args, timeout = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    let out = ''; let err = '';
    const p = spawn(bin, args, { windowsHide: true });
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(tr({
        ru: `${bin.split(/[\\/]/).pop()} завершился с кодом ${code}: ${err.trim().split(/\r?\n/).pop()}`,
        en: `${bin.split(/[\\/]/).pop()} exited with code ${code}: ${err.trim().split(/\r?\n/).pop()}`,
      })));
    });
  });
}

const fpsOf = (s) => { const [a, b] = String(s || '0/1').split('/').map(Number); return b ? a / b : a; };

/** { duration, width, height, fps, hasAudio } */
export async function probe(file) {
  const out = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 60000);
  const j = JSON.parse(out);
  const v = (j.streams || []).find((s) => s.codec_type === 'video');
  if (!v) throw new Error(tr({ ru: 'В файле нет видеодорожки.', en: 'The file has no video track.' }));
  // Повёрнутое видео (телефон) — ширина и высота меняются местами.
  const rot = Math.abs(Number(v.tags?.rotate || (v.side_data_list || []).find((d) => d.rotation != null)?.rotation || 0)) % 180;
  const [width, height] = rot === 90 ? [v.height, v.width] : [v.width, v.height];
  return {
    duration: Number(j.format?.duration || v.duration || 0),
    width: Number(width), height: Number(height),
    fps: fpsOf(v.avg_frame_rate || v.r_frame_rate),
    hasAudio: (j.streams || []).some((s) => s.codec_type === 'audio'),
  };
}

/** Размер кадра для Seedance: короткая сторона 720, пикселей в пределах MIN..MAX, стороны чётные. */
export function referenceSize(width, height) {
  const px = width * height;
  let s = SHORT_SIDE / Math.min(width, height);
  if (px * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / px);
  const even = (n, up) => (up ? Math.ceil(n / 2) * 2 : Math.floor(n / 2) * 2);
  let w = even(width * s); let h = even(height * s);
  if (w * h < MIN_PIXELS) { s = Math.sqrt(MIN_PIXELS / px); w = even(width * s, true); h = even(height * s, true); }
  return { width: w, height: h };
}

/** Почему видео не подходит по длине, или ''. */
export function durationProblem(seconds) {
  if (seconds < MIN_SECONDS) return tr({ ru: `Видео короче ${MIN_SECONDS} с (${seconds.toFixed(1)} с) — Seedance такое не берёт.`, en: `The video is shorter than ${MIN_SECONDS} s (${seconds.toFixed(1)} s) — Seedance won't take it.` });
  if (seconds > MAX_SECONDS + 0.5) return tr({ ru: `Видео длиной ${Math.round(seconds)} с, а можно не больше ${MAX_SECONDS} с. Обрежьте его и пришлите файлом.`, en: `The video is ${Math.round(seconds)} s long, and the maximum is ${MAX_SECONDS} s. Trim it and send it as a file.` });
  return '';
}

/**
 * Накладывает звук из `audioFrom` на видео `video` (генерация идёт без звука, а длина та же, что у исходника).
 * Если в исходнике нет звука — просто копирует видео.
 */
export async function muxAudio(video, audioFrom, output, hasAudio = true) {
  const args = hasAudio
    ? ['-y', '-i', video, '-i', audioFrom, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', output]
    : ['-y', '-i', video, '-c', 'copy', '-movflags', '+faststart', output];
  await run(ffmpegPath, args);
  return output;
}

/** Пережимает в H.264 + AAC под требования Seedance. Возвращает итоговые параметры. */
export async function toReference(input, output, meta) {
  const { width, height } = referenceSize(meta.width, meta.height);
  const args = ['-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', `scale=${width}:${height}:flags=lanczos,setsar=1`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'];
  if (meta.fps < 24 || meta.fps > 60) args.push('-r', '30');
  args.push(output);
  await run(ffmpegPath, args);
  return probe(output);
}

/**
 * Обложка для файла в Telegram (готовое видео приходит документом): кадр с 0.5 с, JPEG не больше 320×320 —
 * так требует Telegram. null — не получилось (файл уйдёт без обложки).
 */
export async function thumbnail(video, out) {
  try {
    await run(ffmpegPath, ['-v', 'error', '-y', '-ss', '0.5', '-i', video, '-frames:v', '1',
      '-vf', 'scale=320:320:force_original_aspect_ratio=decrease', '-q:v', '5', out], 60000);
    return out;
  } catch (e) {
    console.warn('[thumb] обложка не сделана:', e.message);
    return null;
  }
}

/** Картинка → JPEG, длинная сторона не больше maxSide (меньше не увеличиваем). Для моделей с лимитом размера картинки. */
export async function toJpeg(input, output, maxSide) {
  await run(ffmpegPath, ['-v', 'error', '-y', '-i', input, '-frames:v', '1',
    '-vf', `scale='min(${maxSide},iw)':'min(${maxSide},ih)':force_original_aspect_ratio=decrease`, '-q:v', '3', output], 60000);
  return output;
}

/**
 * Картинка → JPEG в том же размере, качество высокое (владелец 2026-12-07: «нейронка отдает нам файл png, а нам нужно
 * чтобы в jpeg отдавал… через встроенный ffmpeg перекодировать изображение и отправлять новый файл»).
 */
export async function toJpegSame(input, output) {
  await run(ffmpegPath, ['-v', 'error', '-y', '-i', input, '-frames:v', '1', '-q:v', '2', output], 60000);
  return output;
}

/**
 * Заглушка «идёт генерация» (этап Л, владелец 2026-12-07): короткое зацикленное видео без звука и без текста — три
 * мягкие точки по очереди разгораются на тёмном фоне, 720×900, 2 секунды. Рисуется мелко (180×225) и растягивается:
 * быстро (пара секунд) и мягко. Telegram показывает такой файл анимацией (гифкой).
 */
export async function loadingClip(out) {
  const W = 180; const H = 225;
  const c = `${String.fromCharCode(92)},`; // запятая внутри выражения фильтра — с обратной чертой
  const dot = (i) => `(0.18+0.82*pow(max(0${c}sin(PI*(T-${(i * 0.22).toFixed(2)})))${c}2))*exp(-(pow(X-${W / 2 + (i - 1) * 28}${c}2)+pow(Y-${H / 2}${c}2))/60)`;
  const lum = `(26+16*Y/H+215*(${dot(0)}+${dot(1)}+${dot(2)}))`;
  const ch = (k) => `clip(${lum}*${k}${c}0${c}255)`;
  const vf = `format=rgb24,geq=r='${ch(0.93)}':g='${ch(0.97)}':b='${ch(1.1)}',scale=720:900:flags=bicubic,format=yuv420p`;
  await run(ffmpegPath, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=25:d=2`, '-vf', vf,
    '-c:v', 'libx264', '-crf', '26', '-preset', 'slow', '-movflags', '+faststart', '-an', out]);
  return out;
}
