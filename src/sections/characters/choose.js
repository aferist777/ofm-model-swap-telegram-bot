// Выбор персонажа из базы — общий для замены в рилсе, раздевалки и фотосессии: листание «Выбрать» и переходы
// с карточки образа в пульте (Фотостудия, Изменить, Новый образ) сразу с выбранным образом.
// messageId — карточка, под которой нажали кнопку: следующий экран встаёт на её место (решение владельца 2026-11-27).
import * as store from '../../core/store.js';
import { textInPlace, saveIncomingImage } from '../../bot/helpers.js';
import { sessionDir } from '../../core/paths.js';
import { mediaInPlace } from '../../bot/media.js';
import { withHome } from '../../bot/ui.js';
import { applySwap } from '../reels/run.js';
import { showSelection } from '../reels/selection.js';
import * as wardrobeViews from '../wardrobe/views.js';
import * as photoViews from '../photo/views.js';
import * as chars from '../../core/characters.js';
import * as frame from '../../bot/frame.js';
import { charGroups } from './views.js';
import { showChars } from './picker.js';
import { lookSwap } from './lookreel.js';

/**
 * Раздевалка / фотосессия: новая сессия, затем листание (или сразу выбранный образ — preset с карточки образа).
 * fresh — «Новый образ» (2026-12-05): раздевалка от боди с вопросом «какой образ».
 */
export async function startStudio(ctx, kind, preset, messageId = null, { fresh = false } = {}) {
  const s = store.create(ctx.chat.id, kind, fresh ? { fresh: true } : {});
  if (preset) return chooseCharacter(ctx, s, preset, messageId);
  return showChars(ctx.api, ctx.chat.id, s, kind, 0, messageId);
}

/** Вопрос раздевалки или фотосессии — подписью к картинке образа: на месте карточки или новым сообщением. */
const lookQuestion = (ctx, messageId, it, v) => mediaInPlace(ctx.api, ctx.chat.id, messageId,
  { type: 'photo', file: it.variant.preview, caption: v.text, kb: withHome(v.kb, true) });

/**
 * Выбор в кадре «Входящих фото» (этап Л, владелец 2026-12-07): всё идёт в самом сообщении кадра, задача ничего не
 * ждёт сообщением и «текущей» не становится. «Взять одежду» — сразу переодевание в одежду с кадра (платное); «Фотостудия»
 * — вопрос про одежду подписью к референсу. Нажали второй раз, пока первое нажатие уже запустило работу, — ничего.
 */
async function chooseInFrame(ctx, s0, it) {
  const s = store.load(s0.id);
  if (!frame.choosing(s)) return undefined;
  // Рилс во «Входящих видео» (2026-12-08): образ выбран — экран замены с моделями в самом рилсе.
  if ((s.kind || 'reel') === 'reel') {
    const upd = store.update(s.id, (x) => applySwap(x, lookSwap(it)));
    return showSelection(ctx.api, ctx.chat.id, upd, upd.frame.msgId);
  }
  const items = chars.items();
  const idx = Math.max(0, items.findIndex((x) => x.charId === it.charId && x.vid === it.vid));
  const ci = Math.max(0, charGroups(items).findIndex((g) => g.charId === it.charId));
  const pick = (x) => { x.charId = it.charId; x.vid = it.vid; x.charName = it.character.name; x.lookTitle = it.variant.title; x.frame.ci = ci; x.frame.idx = idx; };
  if (s.kind === 'wardrobe') {
    store.update(s.id, (x) => { pick(x); x.step = 'generating'; x.outfit = null; x.change = null; x.plan = null; });
    const { startFrameChange } = await import('../wardrobe/handlers.js'); // на месте: раздевалка сама подключает этот модуль
    return startFrameChange(ctx.api, s.id);
  }
  const upd = store.update(s.id, (x) => { pick(x); x.step = 'choose_mode'; });
  return frame.show(ctx.api, s.id, 'mode', photoViews.frameMode(upd, idx));
}

/**
 * it — образ из базы: { charId, vid, character, variant }. Если фото уже прислали (s.inbox — «Что сделать с фото?»,
 * 2026-12-02): раздевалка сразу переодевает в одежду с него, фотосессия берёт его референсом и спрашивает про одежду.
 */
export async function chooseCharacter(ctx, s, it, messageId = null) {
  if (frame.inFrame(s)) return chooseInFrame(ctx, s, it);
  store.setCurrent(ctx.chat.id, s.id);
  const inbox = s.inbox?.photos?.length ? s.inbox : null;
  if (s.kind === 'wardrobe') {
    const upd = store.update(s.id, (x) => { x.charId = it.charId; x.vid = it.vid; x.charName = it.character.name; x.step = 'await_outfit'; x.outfit = null; x.change = null; x.plan = null; x.inbox = null; });
    if (inbox) {
      const { startChange } = await import('../wardrobe/handlers.js'); // на месте: раздевалка сама подключает этот модуль
      return startChange(ctx, upd, inbox.caption, inbox.photos);
    }
    return lookQuestion(ctx, messageId, it, wardrobeViews.askOutfit(upd, it));
  }
  if (s.kind === 'photo') {
    const upd = store.update(s.id, (x) => { x.charId = it.charId; x.vid = it.vid; x.charName = it.character.name; x.step = 'await_ref'; x.inbox = null; });
    if (inbox) {
      const { key } = await saveIncomingImage(ctx.api, inbox.photos[0].fileId, sessionDir('photo', s.id), 'ref', `photos/${s.id}`);
      const ready = store.update(s.id, (x) => { x.refKey = key; x.step = 'choose_mode'; });
      return textInPlace(ctx.api, ctx.chat.id, messageId, photoViews.chooseMode(ready));
    }
    return lookQuestion(ctx, messageId, it, photoViews.askRef(upd, it));
  }
  // рилс: замена выбранного в видео персонажа — экран замен (картинка образа) вместо карточки
  const upd = store.update(s.id, (x) => applySwap(x, lookSwap(it)));
  return showSelection(ctx.api, ctx.chat.id, upd, messageId);
}
