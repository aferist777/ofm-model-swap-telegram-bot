// Экран замен (владелец 2026-12-05 вечер): картинка образа активной замены, ◀ n/N ▶ — другие образы того же
// персонажа, галочка «Одежда персонажа». Картинку меняет editMedia — на месте сообщения (статус, карточка выбора,
// меню промпта); у образа нет картинки — тот же экран текстом.
import * as chars from '../../core/characters.js';
import { mediaInPlace, editMedia } from '../../bot/media.js';
import * as frame from '../../bot/frame.js';
import { textInPlace } from '../../bot/helpers.js';
import * as views from './views.js';

/** Образы персонажа активной замены (порядок — как в базе); номер в кнопке ◀ ▶ — номер в этом списке. */
export function looksOf(s) {
  const w = views.activeSwap(s);
  return w?.charId ? chars.items().filter((x) => x.charId === w.charId) : [];
}

/** Экран замен на месте сообщения where (сообщение или его id) или новым сообщением. Возвращает id сообщения. */
export async function showSelection(api, chatId, s, where = null) {
  const v = views.selection(s, looksOf(s));
  const w = views.activeSwap(s);
  const cv = w?.charId ? chars.variant(w.charId, w.vid) : null;
  const file = cv && !cv.variant.deleted ? cv.variant.preview : null;
  // Замена в самом рилсе «Входящих видео» (2026-12-08): экран — в сообщении рилса; новых сообщений нет. У образа нет
  // картинки — экран подписью к самому рилсу.
  if (s.frame && !s.frame.done) {
    frame.touch(s.id);
    if (!file) return frame.show(api, s.id, 'pick', v).then(() => s.frame.msgId);
    if (!await editMedia(api, chatId, s.frame.msgId, { type: 'photo', file, caption: v.text }, v.kb)) console.warn('[reels] экран замены в рилсе не показан');
    return s.frame.msgId;
  }
  if (!file) return textInPlace(api, chatId, where, v);
  const id = typeof where === 'object' && where ? where.message_id : where;
  return mediaInPlace(api, chatId, id, { type: 'photo', file, caption: v.text, kb: v.kb });
}
