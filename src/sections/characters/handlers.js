// Раздел «Персонажи» (схема владельца 2026-12-04, образы — 2026-12-05):
// • Пульт General → «Персонажи» — листаются персонажи (портрет): «◀ | Удалить | n/N | ▶», «Образы | Черновики (N)»,
//   «Добавить персонажа | Закрыть». «Удалить» — насовсем, с файлами (после подтверждения).
// • «Образы» — образы персонажа в том же сообщении: «◀ | Удалить | n/N | ▶», «Фотостудия | Видеостудия»,
//   «Изменить | Новый образ», «Назад | Закрыть». Удалить образ — насовсем, с файлами; боди удалить нельзя.
// • Тема «Персонажи» — у каждого персонажа своё сообщение: листание образов (cl:…) и быстрые действия показанного
//   образа (lk:…) — src/bot/group.js. Тему не меняем: от неё уходим, генерации — из пульта.
// • «Добавить персонажа» — 1–10 фото альбомом (подпись — что от кого взять) → черновик: «Сохранить» / «Отменить»;
//   без ответа через час переписка — в «Корзину», персонаж — в «Черновики».
// • Выбор персонажа для замены в рилсе, раздевалки, фотостудии — портрет и образы кнопками → карточка с «Выбрать».
// Кнопки без своей сессии: sid «b» (параметр — номер персонажа, образа или черновика), cdy:<персонаж>,
// ldy:<персонаж>:<образ>, dsv / ddl:<черновик>.
import * as store from '../../core/store.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { bindTask } from '../../core/place.js';
import { later, edit, textInPlace, reply } from '../../bot/helpers.js';
import { editMedia, sendMedia } from '../../bot/media.js';
import { live } from '../../bot/live.js';
import { esc } from '../../bot/ui.js';
import { notifyFail } from '../../bot/notify.js';
import { startAnim } from '../anim/handlers.js';
import * as animViews from '../anim/views.js';
import {
  showPicker, showChars, showLook, showCharDelete, showDrafts, charIndexOf, indexOfVariant, itemAt, BROWSE,
} from './picker.js';
import { startStudio, chooseCharacter } from './choose.js';
import { askReelForLook } from './lookreel.js';
import { createCharacterFromTelegram } from './run.js';
import * as group from '../../bot/group.js';
import { finishLater, dropFromTrail, addTrail, closeToTrash } from '../../bot/tasks.js';
import * as views from './views.js';
import * as frame from '../../bot/frame.js';
import { tr } from '../../core/i18n.js';

// where — сообщение, на место которого встаёт экран (кнопка под текстом), или null — новым сообщением.
// Сначала персонажи по портретам, образы — вторым уровнем (владелец 2026-12-04).
export const menuMyChars = (ctx, where = null) => showChars(ctx.api, ctx.chat.id, BROWSE, 'browse', 0, where?.message_id);

/** «Добавить персонажа»: новая сессия, которая ждёт фото. */
export async function menuAddChar(ctx, where = null) {
  const s = store.create(ctx.chat.id, 'addchar');
  return textInPlace(ctx.api, ctx.chat.id, where, views.askNewPhoto(s));
}
/** Карточка образа №idx в том же сообщении; ask — вопрос «Удалить этот образ?». */
const look = (c, idx, ask = false) => showLook(c.ctx.api, c.chatId, idx, c.msg?.message_id, { ask });

/** Кнопки пульта «Персонажи» (без сессии): <действие>:b:<номер>. Следующий экран — на месте карточки. */
const browse = {
  // pc — персонаж №arg; cdq — «Удалить персонажа?»; drf — черновик №arg.
  async pc(c) { await c.ok(); return showChars(c.ctx.api, c.chatId, BROWSE, 'browse', Number(c.arg), c.msg?.message_id); },
  async cdq(c) { await c.ok(); return showCharDelete(c.ctx.api, c.chatId, Number(c.arg), c.msg?.message_id); },
  async drf(c) { await c.ok(); return showDrafts(c.ctx.api, c.chatId, Number(c.arg), c.msg?.message_id); },
  // lv — образ №arg; ldq — «Удалить этот образ?» (у боди кнопки нет).
  async lv(c) { await c.ok(); return look(c, Number(c.arg)); },
  async ldq(c) { await c.ok(); return look(c, Number(c.arg), true); },
  // Фотостудия, Видеостудия, Изменить — вопрос встаёт на место карточки (подписью к картинке образа).
  async pn(c) { await c.ok(); return startStudio(c.ctx, 'photo', c.it, c.msg?.message_id); },
  async vs(c) { await c.ok(); return askReelForLook(c.ctx, c.it, c.msg?.message_id); },
  async pw(c) { await c.ok(); return startStudio(c.ctx, 'wardrobe', c.it, c.msg?.message_id); },
  // «Новый образ» — новая одежда на боди этого персонажа (по фото или описанию).
  async nl(c) {
    const base = chars.baseLook(c.it.charId);
    const it = base ? itemAt(indexOfVariant(c.it.charId, base.vid)) : c.it;
    await c.ok();
    return startStudio(c.ctx, 'wardrobe', it, c.msg?.message_id, { fresh: true });
  },
};

/**
 * «По рилсу»: образ встаёт на место человека reel.analysis.characters[id=characterId]. Как «Новая замена» —
 * прежние замены и промпт черновика рилса забываются (решение владельца: незаконченные не храним).
 * Обычный экран замен рилса встаёт на место сообщения с выбором рилса.
 */
async function putLookIntoReel(ctx, sid, characterId, it, messageId) {
  store.update(sid, (x) => { x.swaps = []; x.prompt = null; x.pendingLook = null; x.pendingCharacterId = characterId; });
  return chooseCharacter(ctx, store.load(sid), it, messageId);
}

const alert = (ctx, text) => ctx.answerCallbackQuery({ text, show_alert: true });

/**
 * Персонаж насовсем (General → «Удалить» → «Да, удалить»): сообщение в «Персонажах», файлы в хранилище и на диске.
 * Дальше — карточка следующего персонажа на том же месте.
 */
async function deleteCharacter(c) {
  const ch = chars.get(c.sid);
  const at = Math.max(0, charIndexOf(c.sid));
  if (!ch) { await c.ok(tr({ ru: 'Его уже нет', en: 'Already gone' })); return showChars(c.ctx.api, c.chatId, BROWSE, 'browse', at, c.msg?.message_id); }
  await c.ok(tr({ ru: 'Удаляю…', en: 'Deleting…' }));
  try { await chars.removeCharacter(ch.id); } catch (e) {
    console.error('[chars] удаление:', e);
    return c.ctx.reply(tr({
      ru: `Не получилось удалить «${esc(ch.name)}»: ${esc(e.message)}. Нажмите «Удалить» ещё раз.`,
      en: `Couldn’t delete “${esc(ch.name)}”: ${esc(e.message)}. Press “Delete” again.`,
    }), { parse_mode: 'HTML' });
  }
  await group.unpublishChar(c.ctx.api, ch);
  return showChars(c.ctx.api, c.chatId, BROWSE, 'browse', at, c.msg?.message_id);
}

/**
 * Образ насовсем («Удалить» → «Да, удалить», владелец 2026-12-05): его листы в хранилище и на диске (общие с другими
 * образами портреты остаются). Дальше — соседний образ того же персонажа на том же месте. Боди удалить нельзя.
 */
async function deleteLook(c) {
  const [charId, vid] = [c.sid, c.arg];
  const was = chars.items().filter((x) => x.charId === charId).map((x) => x.vid);
  let r;
  try { r = await chars.purgeVariant(charId, vid); } catch (e) { return c.alert(e.message); }
  await c.ok(tr({ ru: `Образ «${r.title}» удалён`, en: `Look “${r.title}” deleted` }));
  const left = was.filter((x) => x !== vid);
  const next = left[Math.min(Math.max(0, was.indexOf(vid)), left.length - 1)];
  return look(c, indexOfVariant(charId, next));
}

/**
 * Черновик: «Сохранить» (dsv) — в базу (пульт → «Персонажи»; в тему «Персонажи» с 2026-12-05 не выкладывается); «Отменить» / «Удалить» (ddl) — насовсем. arg «l» — нажато
 * в «Черновиках» (дальше — следующий черновик), иначе — под листами только что нарисованного (переписка задачи —
 * в «Корзину»).
 */
async function decideDraft(c, keep) {
  const d = chars.get(c.sid);
  if (!d) await c.ok(tr({ ru: 'Этого черновика уже нет', en: 'This draft is already gone' }));
  else if (!d.draft) {
    await c.ok(keep ? tr({ ru: 'Уже сохранён', en: 'Already saved' })
      : tr({ ru: 'Он уже сохранён — удалить можно в General → «Персонажи»', en: 'Already saved — you can delete it in General → “Characters”' }));
  } else if (keep) {
    chars.saveDraft(d.id);
    await c.ok(tr({ ru: 'Сохранён в базу', en: 'Saved to the database' }));
  } else {
    try { await chars.removeCharacter(d.id); } catch (e) { return c.alert(tr({ ru: `Не получилось удалить: ${e.message}`, en: `Couldn’t delete: ${e.message}` })); }
    await c.ok(tr({ ru: 'Черновик удалён', en: 'Draft deleted' }));
  }
  if (c.arg === 'l') return showDrafts(c.ctx.api, c.chatId, 0, c.msg?.message_id);
  const saved = d && keep && !chars.get(d.id)?.draft;
  // Владелец 2026-12-04: статус «✅ … нарисован — сохранить или отменить, ниже» после решения не нужен — удалить сразу.
  // Владелец 2026-12-07: «сообщение о созданном персонаже тоже должно автоматически закрываться когда пользователь
  // сохраняет его» — лист закрывается сам (до этого под ним оставалась кнопка «Закрыть»): в группе уезжает в «Корзину»
  // вместе с перепиской задачи (в подписи — чем кончилось, кнопок нет), в личном чате просто удаляется. «Отменить» — так же.
  const task = d?.draftSid ? store.load(d.draftSid) : null;
  if (task?.statusId) await c.ctx.api.deleteMessage(c.chatId, task.statusId).catch(() => {});
  const sheet = c.msg?.photo ? c.msg.message_id : null;
  const inGrp = group.isBound(c.chatId);
  const withTask = !!sheet && inGrp && !!task; // лист уедет в «Корзину» с перепиской (finishLater ниже)
  if (task) dropFromTrail(task.id, [task.statusId, withTask ? null : c.msg?.message_id].filter(Number.isInteger));
  if (sheet) {
    if (inGrp) {
      await c.ctx.editMessageCaption({
        caption: saved ? views.charSaved(chars.get(d.id)) : tr({ ru: '🗑 Черновик удалён.', en: '🗑 Draft deleted.' }), parse_mode: 'HTML',
      }).catch(() => {});
    }
    if (withTask) addTrail(task.id, [sheet]);
    else await closeToTrash(c.ctx.api, c.chatId, sheet);
  }
  return d?.draftSid ? finishLater(c.ctx.api, d.draftSid, { sweep: true }) : null;
}

// ── новый персонаж в два шага (владелец 2026-12-04) ───────────────────────
const drawingChars = new Set(); // персонажи, у которых сейчас рисуются портреты или фигура — второе нажатие не нужно

/** Картинка на месте сообщения с кнопками (портреты → лист); не вышло — новым сообщением. */
async function photoInPlace(api, chatId, msgId, file, v) {
  const ok = msgId ? await editMedia(api, chatId, msgId, { type: 'photo', file, caption: v.caption }, v.kb) : null;
  if (!ok) await sendMedia(file, (m) => api.sendPhoto(chatId, m, { parse_mode: 'HTML', caption: v.caption, reply_markup: v.kb }));
}

/** Статус шагов: прежний статус задачи («Портреты готовы…») или новое сообщение. */
async function stepStatus(c, ch, text) {
  const task = ch.draftSid ? store.load(ch.draftSid) : null;
  if (task?.statusId) { live(c.ctx.api, c.chatId, task.statusId, text); return { task, statusId: task.statusId }; }
  const m = await c.ctx.reply(text);
  live(c.ctx.api, c.chatId, m.message_id, text);
  return { task, statusId: m.message_id };
}

/** «Подтвердить» под портретами: фигура в боди → черновик с «Сохранить» / «Отменить» на месте портретов. */
async function confirmPortraits(c) {
  const ch = chars.get(c.sid);
  if (!ch?.pending?.portraitFile) {
    return c.ok(ch?.variants?.length ? tr({ ru: 'Фигура уже нарисована', en: 'The figure is already drawn' }) : tr({ ru: 'Этого черновика уже нет', en: 'This draft is already gone' }));
  }
  if (drawingChars.has(ch.id)) return c.ok(tr({ ru: 'Уже рисую…', en: 'Already drawing…' }));
  drawingChars.add(ch.id);
  await c.ok(tr({ ru: 'Рисую фигуру…', en: 'Drawing the figure…' }));
  const { api } = c.ctx;
  const { chatId } = c;
  const msgId = c.msg?.message_id;
  if (msgId) await api.editMessageReplyMarkup(chatId, msgId, { reply_markup: { inline_keyboard: [] } }).catch(() => {});
  const { task, statusId } = await stepStatus(c, ch, views.CREATE_STEPS.body);
  if (task && msgId) store.update(task.id, (x) => { x.sheetId = msgId; });
  later(async () => {
    try {
      const done = await chars.finishBody(ch.id, { onStep: (st) => live(api, chatId, statusId, views.CREATE_STEPS[st]) });
      await photoInPlace(api, chatId, msgId, done.variants[0].preview, views.draftResult(done, group.isBound(chatId)));
      if (task) store.update(task.id, (x) => { x.step = 'draft'; x.trailAt = Date.now(); });
      await edit(api, chatId, statusId, tr({ ru: `✅ Фигура «${esc(done.name)}» готова — ниже.`, en: `✅ The figure of “${esc(done.name)}” is ready — below.` }));
    } catch (e) {
      console.error('[addchar body]', e);
      if (msgId) await api.editMessageReplyMarkup(chatId, msgId, { reply_markup: views.portraitsResult(ch).kb }).catch(() => {});
      await notifyFail(api, chatId, statusId, {
        text: tr({
          ru: `✗ <b>Фигура не нарисовалась</b> · ${esc(ch.name)}\n${esc(e.message)}\n\nНажмите «Подтвердить» под портретами ещё раз.`,
          en: `✗ <b>The figure wasn’t drawn</b> · ${esc(ch.name)}\n${esc(e.message)}\n\nPress “Confirm” under the portraits again.`,
        }),
      });
    } finally {
      drawingChars.delete(ch.id);
    }
  });
  return undefined;
}

/** «Ещё раз» под портретами: портреты заново, на том же месте. */
async function redrawDraftPortraits(c) {
  const ch = chars.get(c.sid);
  if (!ch?.pending) {
    return c.ok(ch?.variants?.length ? tr({ ru: 'Фигура уже нарисована — портреты не меняю', en: 'The figure is already drawn — leaving the portraits as they are' })
      : tr({ ru: 'Этого черновика уже нет', en: 'This draft is already gone' }));
  }
  if (drawingChars.has(ch.id)) return c.ok(tr({ ru: 'Уже рисую…', en: 'Already drawing…' }));
  drawingChars.add(ch.id);
  await c.ok(tr({ ru: 'Рисую портреты заново…', en: 'Redrawing the portraits…' }));
  const { api } = c.ctx;
  const { chatId } = c;
  const msgId = c.msg?.message_id;
  if (msgId) await api.editMessageReplyMarkup(chatId, msgId, { reply_markup: { inline_keyboard: [] } }).catch(() => {});
  const { statusId } = await stepStatus(c, ch, views.CREATE_STEPS.portraits);
  later(async () => {
    try {
      const p = await chars.redoPortraits(ch.id, { onStep: (st) => live(api, chatId, statusId, views.CREATE_STEPS[st]) });
      await photoInPlace(api, chatId, msgId, p.pending.portraitFile, views.portraitsResult(p));
      await edit(api, chatId, statusId, tr({ ru: `✅ Портреты «${esc(p.name)}» готовы — ниже.`, en: `✅ Portraits of “${esc(p.name)}” are ready — below.` }));
    } catch (e) {
      console.error('[addchar portraits]', e);
      if (msgId) await api.editMessageReplyMarkup(chatId, msgId, { reply_markup: views.portraitsResult(ch).kb }).catch(() => {});
      await notifyFail(api, chatId, statusId, {
        text: tr({
          ru: `✗ <b>Портреты не нарисовались</b> · ${esc(ch.name)}\n${esc(e.message)}\n\nНажмите «Ещё раз» под портретами.`,
          en: `✗ <b>The portraits weren’t drawn</b> · ${esc(ch.name)}\n${esc(e.message)}\n\nPress “Redo” under the portraits.`,
        }),
      });
    } finally {
      drawingChars.delete(ch.id);
    }
  });
  return undefined;
}

/**
 * Пожелание к черновику текстом (владелец 2026-12-08: «после создания портрета… пользователь мог написать пожелания что
 * добавить или изменить… и так же после присланной фигуры»). Ждём портреты («Подтвердить» ещё не нажато) — правятся
 * портреты; фигура нарисована, черновик не сохранён — правится фигура. Новая картинка встаёт на место прежней
 * (сообщение s.sheetId), шаги — в статусе задачи. Пожелание запоминается: фигура после портретов его учтёт.
 * Не черновик или не тот шаг — false (текст идёт дальше как обычно).
 */
async function wishDraft(ctx, s, text) {
  if (s.kind !== 'addchar' || !s.charId) return false;
  const ch = chars.get(s.charId);
  if (!ch?.draft) return false;
  const part = ch.pending?.portraitFile ? 'portraits' : ch.variants?.length ? 'body' : null;
  if (!part) return false;
  const { api } = ctx;
  const chatId = ctx.chat.id;
  addTrail(s.id, [ctx.message.message_id]); // пожелание уедет вместе с перепиской задачи
  if (drawingChars.has(ch.id)) {
    await reply(ctx, { text: tr({ ru: '⏳ Уже рисую — подождите, потом напишите ещё раз.', en: '⏳ Already drawing — wait, then write again.' }), noHome: true });
    return true;
  }
  drawingChars.add(ch.id);
  const msgId = s.sheetId || null;
  if (msgId) await api.editMessageReplyMarkup(chatId, msgId, { reply_markup: { inline_keyboard: [] } }).catch(() => {});
  const first = part === 'portraits' ? views.CREATE_STEPS.wishPortraits : views.CREATE_STEPS.wishBody;
  let { statusId } = s;
  if (statusId) live(api, chatId, statusId, first);
  else {
    statusId = (await ctx.reply(first)).message_id;
    live(api, chatId, statusId, first);
    store.update(s.id, (x) => { x.statusId = statusId; });
  }
  store.update(s.id, (x) => { x.trailAt = Date.now(); });
  later(async () => {
    try {
      const onStep = (st) => live(api, chatId, statusId, views.CREATE_STEPS[st]);
      if (part === 'portraits') {
        const p = await chars.wishPortraits(ch.id, text, { onStep });
        await photoInPlace(api, chatId, msgId, p.pending.portraitFile, views.portraitsResult(p));
        await edit(api, chatId, statusId, tr({ ru: `✅ Портреты «${esc(p.name)}» поправлены — ниже.`, en: `✅ Portraits of “${esc(p.name)}” are fixed — below.` }));
      } else {
        const d = await chars.wishBody(ch.id, text, { onStep });
        await photoInPlace(api, chatId, msgId, d.variants[0].preview, views.draftResult(d, group.isBound(chatId)));
        await edit(api, chatId, statusId, tr({ ru: `✅ Фигура «${esc(d.name)}» поправлена — ниже.`, en: `✅ The figure of “${esc(d.name)}” is fixed — below.` }));
      }
      store.update(s.id, (x) => { x.trailAt = Date.now(); });
    } catch (e) {
      console.error('[addchar wish]', e);
      const back = chars.get(ch.id) || ch;
      const v = part === 'portraits' ? views.portraitsResult(back) : views.draftResult(back, group.isBound(chatId));
      if (msgId) await api.editMessageReplyMarkup(chatId, msgId, { reply_markup: v.kb }).catch(() => {});
      await notifyFail(api, chatId, statusId, {
        text: tr({
          ru: `✗ <b>Не получилось поправить</b> · ${esc(ch.name)}\n${esc(e.message)}\n\nНапишите пожелание ещё раз или нажмите кнопку под картинкой.`,
          en: `✗ <b>Couldn’t fix it</b> · ${esc(ch.name)}\n${esc(e.message)}\n\nWrite the wish again or press a button under the picture.`,
        }),
      });
    } finally {
      drawingChars.delete(ch.id);
    }
  });
  return true;
}

/** Черновик, чьё сообщение с портретами или фигурой — messageId в чате chatId (ответ текстом на него), или null. */
export function draftBySheet(chatId, messageId) {
  if (!messageId) return null;
  return store.all().find((x) => x.kind === 'addchar' && x.chatId === chatId && x.sheetId === messageId && x.charId && chars.get(x.charId)?.draft) || null;
}

export default {
  name: 'characters',
  // Листание и выбор персонажа — в сессиях рилса, раздевалки и фотосессии; lookreel — «Видеостудия» ждёт ответ.
  kinds: ['reel', 'wardrobe', 'photo', 'lookreel'],

  actions: {
    // В кадре «Входящих фото» (этап Л) листать и выбирать можно, только пока идёт выбор: кадр в работе или ждёт
    // решения — старое нажатие ничего не делает.
    async pc(c) {
      if (frame.inFrame(c.s) && !frame.choosing(c.s)) return c.ok();
      await c.ok();
      if (frame.inFrame(c.s)) frame.touch(c.sid);
      return showChars(c.ctx.api, c.chatId, c.s, c.kind === 'reel' ? 'swap' : c.kind, Number(c.arg), c.msg.message_id);
    },
    async pk(c) {
      if (frame.inFrame(c.s) && !frame.choosing(c.s)) return c.ok();
      await c.ok();
      if (frame.inFrame(c.s)) frame.touch(c.sid);
      return showPicker(c.ctx.api, c.chatId, c.s, c.kind === 'reel' ? 'swap' : c.kind, Number(c.arg), c.msg.message_id);
    },
    async ps(c) {
      if (frame.inFrame(c.s) && !frame.choosing(c.s)) return c.ok();
      if (c.kind === 'reel' && c.s.job) return c.alert(tr({ ru: 'Идёт генерация этого рилса — дождитесь результата.', en: 'This reel is being generated — wait for the result.' }));
      await c.ok();
      const it = itemAt(c.arg);
      return it ? chooseCharacter(c.ctx, c.s, it, c.msg?.message_id) : null;
    },
    // «Видеостудия»: шаблон промпта отдельным сообщением (уйдёт в переписку задачи), пример к нему.
    async vtpl(c) { await c.ok(); return reply(c.ctx, animViews.animTemplate(c.sid)); },
    async vex(c) { await c.ok(); return reply(c.ctx, animViews.animExample()); },
    // «Отмена»: ожидание закрыто, шаблон и пример убраны. Спросили на месте карточки пульта — она возвращается;
    // под листом в теме «Персонажи» — вопрос просто убирается.
    async vno(c) {
      if (c.s.step !== 'await_reel') return c.ok();
      const s = store.update(c.sid, (x) => { x.step = 'done'; });
      const extra = (s.trail || []).filter((id) => id !== s.askMsgId && id !== c.msg?.message_id);
      if (extra.length) await c.ctx.api.deleteMessages(c.chatId, extra).catch(() => {});
      store.update(c.sid, (x) => { x.trail = []; });
      bindTask(null); // карточка снова пультовая, вопрос удалён — не в переписку задачи
      await c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
      if (s.fromCard) return look(c, indexOfVariant(s.charId, s.vid));
      return c.ctx.api.deleteMessage(c.chatId, c.msg.message_id).catch(() => {});
    },
  },

  /**
   * Кнопки без сессии: sid «b» (пульт «Персонажи»), cdy:<персонаж> — удалить персонажа, ldy:<персонаж>:<образ> —
   * удалить образ, dsv / ddl:<черновик>[:l] — сохранить / удалить черновик, ncok / ncre — портреты нового персонажа.
   */
  async free(c) {
    if (c.action === 'cdy') return deleteCharacter(c);
    if (c.action === 'ldy') return deleteLook(c);
    if (c.action === 'dsv' || c.action === 'ddl') return decideDraft(c, c.action === 'dsv');
    if (c.action === 'ncok') return confirmPortraits(c);
    if (c.action === 'ncre') return redrawDraftPortraits(c);
    const fn = browse[c.action];
    if (!fn) return c.ok();
    c.it = itemAt(c.arg);
    if (!c.it && ['pn', 'vs', 'pw', 'nl'].includes(c.action)) return c.ok(); // базы уже нет
    return fn(c);
  },
  isFree: (action, sid) => ['cdy', 'ldy', 'dsv', 'ddl', 'ncok', 'ncre'].includes(action) || sid === 'b',

  /**
   * «Добавить персонажа»: 1–10 фото (альбом) и подпись → листы → черновик с «Сохранить» / «Отменить» (2026-12-04).
   * Одно фото без подписи — фоторобот → листы; несколько без подписи — смешать людей; с подписью — агент по фото и
   * подписи пишет промпт. В группе без ответа через час переписка — в «Корзину» (src/bot/tasks.js), черновик остаётся.
   */
  /** where — сообщение, на место которого встаёт статус (вопрос «Что сделать с фото?», владелец 2026-12-04); иначе — новым. */
  async onPhotos(ctx, s, photos, caption = '', where = null) {
    if (s.kind !== 'addchar' || s.step !== 'await_photo') return false;
    const chatId = ctx.chat.id;
    const list = photos.slice(0, 10);
    store.update(s.id, (x) => { x.step = 'creating_char'; x.photos = list.length; x.instruction = caption.trim(); });
    const first = list.length > 1 ? tr({ ru: `⬇️ Получаю фото (${list.length})…`, en: `⬇️ Receiving photos (${list.length})…` }) : tr({ ru: '⬇️ Получаю фото…', en: '⬇️ Receiving the photo…' });
    const msg = { message_id: await textInPlace(ctx.api, chatId, where, { text: first, noHome: true }) };
    live(ctx.api, chatId, msg.message_id, first); // текст шага и «печатает…», пока рисуется (src/bot/live.js)
    later(async () => {
      try {
        const { c, msg: sheet } = await createCharacterFromTelegram(ctx.api, list.map((p) => p.fileId), sessionDir('addchar', s.id), chatId, msg.message_id,
          { instruction: caption, draft: true, sid: s.id });
        // statusId — этот статус: после «Сохранить» / «Отменить» под черновиком его удаляем (владелец 2026-12-04).
        // Два шага (владелец 2026-12-04): сейчас готовы портреты — ждём «Подтвердить» / «Ещё раз» под ними.
        // sheetId — сообщение с портретами (потом с фигурой): на его место встаёт правка по пожеланию (владелец 2026-12-08).
        store.update(s.id, (x) => { x.step = 'portraits'; x.charId = c.id; x.trailAt = Date.now(); x.statusId = msg.message_id; x.sheetId = sheet?.message_id || null; });
        await edit(ctx.api, chatId, msg.message_id, tr({ ru: `✅ Портреты «${esc(c.name)}» готовы — ниже.`, en: `✅ Portraits of “${esc(c.name)}” are ready — below.` }));
      } catch (e) {
        store.update(s.id, (x) => { x.step = 'await_photo'; });
        console.error('[addchar]', e);
        await notifyFail(ctx.api, chatId, msg.message_id, {
          text: tr({
            ru: `✗ <b>Не удалось сохранить персонажа</b>\n${esc(e.message)}\n\nМожно прислать фото ещё раз.`,
            en: `✗ <b>Couldn’t save the character</b>\n${esc(e.message)}\n\nYou can send the photo again.`,
          }),
        });
      }
    });
    return true;
  },
  photoKinds: ['addchar'],

  /** Текст под портретами или фигурой черновика — что изменить (владелец 2026-12-08). */
  textKinds: ['addchar'],
  onText: (ctx, s, text) => wishDraft(ctx, s, text),

  register(bot) {
    // Листание образов в сообщении персонажа в «Персонажах» (2026-12-04): cl:<персонаж>:<образ> — то же сообщение.
    bot.callbackQuery(/^cl:(\w+):(\w+)$/, async (ctx) => {
      const [, charId, vid] = ctx.match;
      const c = chars.get(charId);
      if (!c || c.draft || !c.variants.some((v) => v.vid === vid && !v.deleted)) return alert(ctx, tr({ ru: 'Этого образа больше нет.', en: 'This look no longer exists.' }));
      await ctx.answerCallbackQuery();
      return group.showCharLook(ctx.api, ctx.chat.id, ctx.callbackQuery.message, c, vid);
    });
    // Кнопки под сообщением персонажа в теме «Персонажи» (и под пересланным листом): lk:<действие>:<персонаж>:<образ> —
    // ph — фотостудия, wr — переодеть, ar — анимировать по рилсу, ap — по промпту. Задача идёт там, где нажали.
    bot.callbackQuery(/^lk:(ph|wr|ar|ap):(\w+):(\w+)$/, async (ctx) => {
      const [, act, charId, vid] = ctx.match;
      const cv = chars.variant(charId, vid);
      if (!cv || cv.variant.deleted) return alert(ctx, tr({ ru: 'Этот образ удалён из базы. Вернуть его можно только заново добавив персонажа.', en: 'This look was deleted from the database. You can only get it back by adding the character again.' }));
      await ctx.answerCallbackQuery();
      const it = { charId, vid, ...cv };
      if (act === 'ph') return startStudio(ctx, 'photo', it);
      if (act === 'wr') return startStudio(ctx, 'wardrobe', it);
      if (act === 'ap') return startAnim(ctx, it);
      return askReelForLook(ctx, it);
    });

    // rw:<рилс>:<кого заменить> — в рилсе несколько человек (src/sections/characters/lookreel.js).
    bot.callbackQuery(/^rw:([\w-]+):(\d+)$/, async (ctx) => {
      const sid = ctx.match[1];
      const characterId = Number(ctx.match[2]);
      const reel = store.load(sid);
      const look = reel?.pendingLook;
      if (!look || !reel.analysis?.characters?.some((c) => c.id === characterId)) {
        return alert(ctx, tr({ ru: 'Начните заново: пульт → «Персонажи» → «Образы» → «Видеостудия».', en: 'Start over: control panel → “Characters” → “Looks” → “Video Studio”.' }));
      }
      if (reel.job) return alert(ctx, tr({ ru: 'По этому рилсу сейчас идёт генерация — дождитесь результата.', en: 'This reel is being generated right now — wait for the result.' }));
      const cv = chars.variant(look.charId, look.vid);
      if (!cv || cv.variant.deleted) return alert(ctx, tr({ ru: 'Этот образ удалён.', en: 'This look was deleted.' }));
      await ctx.answerCallbackQuery();
      group.adopt(sid);
      const it = { charId: look.charId, vid: look.vid, ...cv };
      return putLookIntoReel(ctx, sid, characterId, it, ctx.callbackQuery.message?.message_id);
    });
  },
};
