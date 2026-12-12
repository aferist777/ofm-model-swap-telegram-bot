// Немое видео из Apify (владелец 2026-12-06: «при скачивании рилса куда-то делся звук»). Найдено: apify/instagram-scraper
// в videoUrl иногда отдаёт дорожку «только видео» (рилс DaVsljtRObi: VP9 1440×2560 без звука; тот же рилс через yt-dlp —
// со звуком). Скачанный файл проверяется; звука нет — пробуем другие пути, первый файл со звуком встаёт на его место.
// Звука нет ни у кого — видео и правда немое, остаётся первый файл.
import fs from 'node:fs';
import { probe } from './media.js';

/** Есть ли в видеофайле звуковая дорожка: true / false; null — файл не прочитать (решит следующая проверка файла). */
export const hasSound = (file) => probe(file).then((m) => m.hasAudio, () => null);

/**
 * Заменить немой file вариантом со звуком. sources — [{ name, get(altFile) }] по очереди: каждый качает свой вариант
 * в altFile. Возвращает имя источника, чей файл встал на место, или null (звука нет ни у кого — file не тронут).
 */
export async function replaceSilent(file, sources) {
  const alt = file.replace(/(\.\w+)?$/, (ext) => `-sound${ext}`);
  for (const src of sources) {
    try {
      fs.rmSync(alt, { force: true });
      await src.get(alt);
      if (await hasSound(alt)) { fs.renameSync(alt, file); return src.name; }
    } catch (e) { console.warn(`[sound] ${src.name}: ${String(e.message).slice(0, 200)}`); }
  }
  fs.rmSync(alt, { force: true });
  return null;
}
