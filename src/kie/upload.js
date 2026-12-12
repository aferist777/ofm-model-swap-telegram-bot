// Загрузка файлов в kie.ai (File Upload API, docs.kie.ai/file-upload-api) — бесплатно, тем же ключом kie.ai. Файл живёт
// у kie.ai сутки, потом удаляется сам; ссылка открывается без ключа (проверено 2026-12-03: картинка и видео, тот же файл,
// content-type верный; 7,7 МБ — 4 с, разово было 86 с). Так модели kie.ai получают файлы ботов пользователей без R2.
// Ответ: { code: 200, data: { downloadUrl, fileName, filePath, fileSize, mimeType, uploadedAt } }; ошибки — тоже HTTP 200.
import fs from 'node:fs';
import path from 'node:path';
import { kieKey, noKey } from './client.js';
import { tr } from '../core/i18n.js';

const ENDPOINT = 'https://kieai.redpandaai.co/api/file-stream-upload';

/**
 * Загрузить файл. dir — папка у kie.ai (без слешей по краям); имя — с меткой времени, чтобы повторная загрузка не
 * попала в кэш прежней. Возвращает ссылку (downloadUrl). Большие файлы — до 10 минут.
 */
export async function upload(file, { dir = 'reel-swap', type = 'application/octet-stream' } = {}) {
  const key = kieKey(); // ключ kie.ai бота (владельца)
  if (!key) throw new Error(noKey());
  const size = fs.statSync(file).size;
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(file)], { type }), path.basename(file));
  fd.append('uploadPath', String(dir).replace(/^\/+|\/+$/g, '') || 'reel-swap');
  fd.append('fileName', `${Date.now().toString(36)}-${path.basename(file)}`);
  const res = await fetch(ENDPOINT, {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd,
    signal: AbortSignal.timeout(60_000 + Math.ceil(size / 1048576) * 10_000),
  });
  const j = await res.json().catch(() => ({}));
  const url = j?.data?.downloadUrl;
  if (!res.ok || Number(j.code) !== 200 || !url) throw new Error(tr({ ru: `kie.ai не принял файл ${path.basename(file)}: ${j.code || res.status} ${j.msg || ''}`, en: `kie.ai did not accept the file ${path.basename(file)}: ${j.code || res.status} ${j.msg || ''}` }).trim());
  return url;
}
