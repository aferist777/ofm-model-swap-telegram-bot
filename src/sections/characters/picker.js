// Листание базы персонажей: сообщение-картинка (портреты персонажа или лист образа) с кнопками.
// purpose: swap — кем заменить в рилсе, wardrobe — кого переодеть, photo — кого снимать, browse — пульт → «Персонажи».
// Всё идёт в одном сообщении: персонаж ↔ его образы ↔ «Удалить?». Картинку меняет editMedia — через file_id
// мгновенно; новое сообщение — только если старое поменять нельзя.
// Галереи «Снимки» и «Видео (N)» убраны 2026-12-05 (решение владельца 2026-12-02: готовое — в темах группы).
import { sendMedia, editMedia } from '../../bot/media.js';
import * as chars from '../../core/characters.js';
import { textInPlace } from '../../bot/helpers.js';
import * as group from '../../bot/group.js';
import { here } from '../../core/place.js';
import * as views from './views.js';

/** Сессия-заглушка для режима просмотра (кнопки пульта «Персонажи» — без своей сессии). */
export const BROWSE = { id: 'b', kind: 'browse' };

const norm = (idx, n) => ((Number(idx) % n) + n) % n;
/**
 * Персонажи «Персонажей» по номеру: в группе — этой группы; в личном чате (только просмотр, владелец 2026-12-04) — все
 * персонажи владельца из всех его групп. Номера в кнопках (pc:b:N, cdq:b:N…) считаются по этому же списку.
 */
const browseItems = () => (here()?.track ? chars.items() : chars.items(null));

/** Картинка с подписью и кнопками: в том же сообщении (editMessageId) или новым (replyTo — ответом на это сообщение). */
async function showPhoto(api, chatId, file, v, editMessageId, replyTo = null) {
  if (editMessageId && await editMedia(api, chatId, editMessageId, { type: 'photo', file, caption: v.caption }, v.kb)) return null;
  const reply = replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {};
  return sendMedia(file, (m) => api.sendPhoto(chatId, m, { caption: v.caption, parse_mode: 'HTML', reply_markup: v.kb, ...reply }));
}

/** Выбор образа для замены в рилсе (второй уровень выбора): карточка образа №idx с «Подтвердить». */
export async function showPicker(api, chatId, s, purpose, idx = 0, editMessageId = null) {
  const items = chars.items();
  if (!items.length) {
    const v = views.emptyBase(s, purpose);
    return api.sendMessage(chatId, v.text, { parse_mode: 'HTML', reply_markup: v.kb });
  }
  const i = norm(idx, items.length);
  const it = items[i];
  return showPhoto(api, chatId, chars.variant(it.charId, it.vid).variant.preview, views.picker(s, purpose, items, i), editMessageId);
}

/**
 * Первый уровень листания (владелец 2026-12-04): портрет персонажа №ci. Пульт → «Персонажи» и любой выбор персонажа
 * (замена в рилсе, раздевалка, фотостудия) — отсюда.
 */
export async function showChars(api, chatId, s, purpose, ci = 0, editMessageId = null, { replyTo = null } = {}) {
  const browse = purpose === 'browse'; // пульт → «Персонажи» (владелец 2026-12-04): листаются персонажи
  // Личный чат с ботом (владелец 2026-12-04): «Персонажи» — только посмотреть, все персонажи владельца из всех его
  // групп; под персонажем — ссылка на его сообщение в теме «Персонажи». Делать с ними что-то — в группе.
  if (browse && !here()?.track) return showCharsView(api, chatId, ci, editMessageId);
  const items = chars.items();
  if (!items.length) {
    if (browse) return textInPlace(api, chatId, editMessageId, views.charsEmpty(chars.drafts().length));
    const v = views.emptyBase(s, purpose);
    return api.sendMessage(chatId, v.text, { parse_mode: 'HTML', reply_markup: v.kb });
  }
  const groups = views.charGroups(items);
  const i = norm(ci, groups.length);
  const file = await chars.portraitPreview(groups[i].charId);
  const v = browse ? views.charsCard(groups, i, chars.drafts().length) : views.charCard(s, purpose, groups, i);
  return showPhoto(api, chatId, file, v, editMessageId, replyTo);
}

/** Личный чат: персонаж №ci — только просмотр (всех групп), кнопка — к его сообщению в теме «Персонажи» группы. */
async function showCharsView(api, chatId, ci, editMessageId) {
  const groups = views.charGroups(browseItems());
  if (!groups.length) return textInPlace(api, chatId, editMessageId, views.charsViewEmpty());
  const i = norm(ci, groups.length);
  const c = chars.get(groups[i].charId);
  const gid = group.groupOfChar(c);
  const link = gid ? group.linkTo(gid, group.postedOf(gid, `char:${c.id}`)) : null;
  return showPhoto(api, chatId, await chars.portraitPreview(c.id), views.charsView(groups, i, link), editMessageId);
}

/**
 * Пульт → «Персонажи» → «Образы» (владелец 2026-12-05): образ №idx (номер в characters.items()) с действиями.
 * ask — вместо действий вопрос «Удалить этот образ насовсем?» (у боди его не бывает: кнопки «Удалить» нет).
 */
export async function showLook(api, chatId, idx, editMessageId = null, { ask = false } = {}) {
  const items = chars.items();
  if (!items.length) return showChars(api, chatId, BROWSE, 'browse', 0, editMessageId);
  const i = norm(idx, items.length);
  const it = items[i];
  const baseVid = chars.baseLook(it.charId)?.vid;
  const v = ask && it.vid !== baseVid ? views.lookDeleteAsk(it, i) : views.lookCard(items, i, baseVid);
  return showPhoto(api, chatId, chars.variant(it.charId, it.vid).variant.preview, v, editMessageId);
}

/** «Удалить» персонажа в пульте: вопрос в той же карточке. */
export async function showCharDelete(api, chatId, ci, editMessageId) {
  const groups = views.charGroups(browseItems());
  if (!groups.length) return showChars(api, chatId, BROWSE, 'browse', 0, editMessageId);
  const i = norm(ci, groups.length);
  return showPhoto(api, chatId, await chars.portraitPreview(groups[i].charId), views.charDeleteAsk(groups[i], i), editMessageId);
}

/** «Черновики» по одному; черновиков нет — обратно к персонажам. */
export async function showDrafts(api, chatId, i = 0, editMessageId = null) {
  const list = chars.drafts();
  if (!list.length) return showChars(api, chatId, BROWSE, 'browse', 0, editMessageId);
  const k = norm(i, list.length);
  const look = list[k].variants.find((v) => !v.deleted);
  return showPhoto(api, chatId, look.preview, views.draftCard(list[k], k, list.length), editMessageId);
}

/** Номер персонажа на первом уровне; нет его (удалён) — -1. */
export const charIndexOf = (charId) => views.charGroups(browseItems()).findIndex((g) => g.charId === charId);

/**
 * Персонаж и вариант на позиции idx (список тот же, что был при показе, — база только растёт).
 * Без номера (старые кнопки «Добавить персонажа», «Отмена») — null.
 */
export function itemAt(idx) {
  const items = chars.items();
  if (!items.length || idx === undefined || idx === null || idx === '' || !Number.isFinite(Number(idx))) return null;
  const it = items[norm(idx, items.length)];
  return it ? { ...it, ...chars.variant(it.charId, it.vid) } : null;
}

/** Позиция образа в characters.items() (показать только что изменённый); нет его — первый образ персонажа или 0. */
export function indexOfVariant(charId, vid) {
  const items = chars.items();
  const exact = items.findIndex((x) => x.charId === charId && x.vid === vid);
  return exact >= 0 ? exact : Math.max(0, items.findIndex((x) => x.charId === charId));
}
