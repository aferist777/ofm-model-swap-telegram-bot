// Генерация картинки на kie.ai (Nano Banana 2 / Seedream) целиком: задача → ожидание → файл, превью и копия в R2.
// Общая для раздевалки и фотосессии. Плюс скачивание готового результата по ссылке.
import fs from 'node:fs';
import path from 'node:path';
import * as files from './files.js';
import * as chars from './characters.js';
import { tr } from './i18n.js';
import { generateImageFit, IMAGE_MODELS } from '../kie/images.js';
import { wait } from '../kie/seedance.js';
import { toJpegSame } from '../prepare/media.js';

/** Скачивает результат (видео или картинку) по ссылке в файл. */
export async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(tr({ ru: `не удалось скачать результат: HTTP ${res.status}`, en: `could not download the result: HTTP ${res.status}` }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

/**
 * prompt — строка или варианты от полного к короткому (если длинный не примут, уйдёт следующий).
 * jpeg — готовый файл перекодировать в JPEG встроенным ffmpeg (владелец 2026-12-07: модель отдаёт PNG, а человеку нужен
 * JPEG — фото фотостудии): дальше везде идёт <name>.jpg — отправка, «Готовые фото», правка. Скачанный PNG остаётся
 * рядом до обычной уборки. Перекодировать не вышло — остаётся PNG, работа не срывается.
 */
export async function drawImage({ model = 'nanobanana', prompt: promptArg, imageUrls, aspect, dir, name, r2Prefix, jpeg = false }) {
  const started = Date.now();
  const { taskId, prompt } = await generateImageFit(model, { prompts: [].concat(promptArg), imageUrls, aspect });
  const st = await wait(taskId, { every: 5000, timeout: 10 * 60 * 1000 });
  if (st.state !== 'success') throw new Error(`${IMAGE_MODELS[model].title}: ${st.failMsg || tr({ ru: 'не объяснил причину', en: 'gave no reason' })}${st.failCode ? tr({ ru: ` (код ${st.failCode})`, en: ` (code ${st.failCode})` }) : ''}`);
  let file = await download(st.urls[0], path.join(dir, `${name}.png`));
  if (jpeg) {
    try { file = await toJpegSame(file, path.join(dir, `${name}.jpg`)); } catch (e) { console.warn('[draw] JPEG не сделан, остаётся PNG:', e.message); }
  }
  const preview = await chars.makePreview(file, path.join(dir, `${name}-preview.jpg`));
  const key = `${r2Prefix}/${name}${path.extname(file)}`;
  files.keep(key, file); // ссылка kie.ai — только когда понадобится (правка, раздевалка)
  return { taskId, file, preview, key, model, prompt, usd: st.usd, seconds: Math.round((Date.now() - started) / 1000) };
}
