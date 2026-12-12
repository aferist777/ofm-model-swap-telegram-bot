// Раздел «Персонажи» — долгий шаг: новый персонаж из присланных фото (листы персонажа + фоторобот).
// Вызывается из «Добавить персонажа» (1–10 фото, подпись) и из рилса (кнопка «Новое фото» — одно фото).
// «Добавить персонажа» (владелец 2026-12-04): готовый персонаж — ЧЕРНОВИК, под листами «Сохранить» / «Отменить»;
// в базу и в тему «Персонажи» — только после «Сохранить». В рилсе («Новое фото») персонаж сразу нужен для замены —
// он сохраняется сразу.
import path from 'node:path';
import * as chars from '../../core/characters.js';
import { sendMedia } from '../../bot/media.js';
import { isBound } from '../../bot/group.js';
import { HTML, downloadTelegramFile } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import * as views from './views.js';

/**
 * fileIds — одно фото или список (по порядку альбома); instruction — подпись: что от кого взять.
 * dir — папка сессии, куда положить присланные фото; statusId — сообщение для этапов.
 * draft — черновик: лист с «Сохранить» / «Отменить» (sid — задача, чья это переписка). Возвращает { c, msg } —
 * персонажа и сообщение с листами.
 */
export async function createCharacterFromTelegram(api, fileIds, dir, chatId, statusId, { instruction = '', draft = false, sid = null } = {}) {
  const ids = [].concat(fileIds);
  const files = [];
  for (const [i, id] of ids.entries()) {
    files.push((await downloadTelegramFile(api, id, path.join(dir, `newchar-${Date.now()}-${i + 1}`), '.jpg')).file);
  }
  // Этапы — живым статусом (текст шага и «печатает…», src/bot/live.js); итог «нарисован» — обычной правкой.
  const onStep = (st) => live(api, chatId, statusId, views.CREATE_STEPS[st]);
  // Черновик (владелец 2026-12-04) — в два шага: сначала портреты в боди («Подтвердить» / «Ещё раз»), фигура — после
  // подтверждения (src/sections/characters/handlers.js, ncok / ncre).
  if (draft) {
    let p = await chars.createPortraits(files, { instruction, onStep, space: chatId });
    if (sid) p = chars.patch(p.id, (x) => { x.draftSid = sid; });
    const v = views.portraitsResult(p);
    const msg = await sendMedia(p.pending.portraitFile, (m) => api.sendPhoto(chatId, m, { ...HTML, caption: v.caption, reply_markup: v.kb }));
    return { c: p, msg };
  }
  let c = await chars.createFromPhotos(files, { instruction, onStep, space: chatId, draft }); // персонаж этого чата (группы)
  if (draft && sid) c = chars.patch(c.id, (x) => { x.draftSid = sid; });
  // Показать получившиеся листы — их теперь и будет видеть видеомодель (и Telegram запомнит картинку для листания).
  const v = draft ? views.draftResult(c, isBound(chatId)) : { caption: views.charSaved(c) };
  const msg = await sendMedia(c.variants[0].preview, (m) => api.sendPhoto(chatId, m, { ...HTML, caption: v.caption, ...(v.kb ? { reply_markup: v.kb } : {}) }));
  return { c, msg };
}
