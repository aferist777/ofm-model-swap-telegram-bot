// Самопроверка программы: reels-bot --check (план, раздел 12, этапы 3 и 5). Без Telegram и без трат: папка программы,
// есть ли токен и владелец, находятся ли и запускаются ли ffmpeg, ffprobe и yt-dlp. Для проверки сборки
// (scripts/build/build.js) и для пользователя («запустите с --check и пришлите, что вышло»). Ключи не печатаются.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { HOME, PACKAGED, IS_STANDALONE, ENV_FILE, config } from '../core/config.js';
import { FFMPEG, FFPROBE } from '../core/bins.js';
import { find as findYtdlp } from '../prepare/ytdlp.js';

/** Первая строка вывода программы bin с аргументами args или null (не нашлась, не запустилась). */
function version(bin, args) {
  if (!bin || !fs.existsSync(bin)) return null;
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  return r.status === 0 ? String(r.stdout || '').split(/\r?\n/)[0].trim() : null;
}

/** Печатает проверку; true — всё на месте. */
export async function selfCheck(out = console.log) {
  const ff = version(FFMPEG, ['-version']);
  const fp = version(FFPROBE, ['-version']);
  const yt = await findYtdlp();
  const mark = (ok) => (ok ? '✓' : '✗');
  out(`Папка программы: ${HOME}${PACKAGED ? ' (exe)' : IS_STANDALONE ? ' (BOT_DIR)' : ''}`);
  out(`${mark(!!config.telegramToken)} токен бота${config.telegramToken ? '' : ' — нет: при обычном запуске программа его спросит'}`);
  out(`${mark(!!config.ownerId)} владелец${config.ownerId ? '' : ' — ещё нет: им станет тот, кто первым нажмёт «Старт» в Telegram'}`);
  out(`${mark(!!config.kieKey)} ключ kie.ai${config.kieKey ? '' : ' — нет: бот попросит его в Telegram'}`);
  out(`${mark(!!ff)} ffmpeg: ${ff ? ff.slice(0, 40) : `не найден (${FFMPEG})`}`);
  out(`${mark(!!fp)} ffprobe: ${fp ? fp.slice(0, 40) : `не найден (${FFPROBE})`}`);
  out(`${mark(!!yt)} yt-dlp: ${yt ? yt.version : 'не найден (vendor/yt-dlp)'}`);
  out(`Файл настроек: ${ENV_FILE}${fs.existsSync(ENV_FILE) ? '' : ' (ещё нет)'}`);
  return !!(ff && fp && yt);
}
