// ffmpeg и ffprobe. Из исходников — из пакетов ffmpeg-static / ffprobe-static (node_modules). В собранном exe (план,
// раздел 12, этап 3) пакетов нет: программы лежат рядом с exe — vendor/ffmpeg(.exe) и vendor/ffprobe(.exe); их кладёт
// сборка (scripts/build/build.js) или установщик (этап 4). Внутри exe их не запустить — поэтому отдельными файлами.
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { PACKAGED, VENDOR_DIR } from './config.js';

const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

export const FFMPEG = PACKAGED ? path.join(VENDOR_DIR, exe('ffmpeg')) : ffmpegStatic;
export const FFPROBE = PACKAGED ? path.join(VENDOR_DIR, exe('ffprobe')) : ffprobeStatic.path;
