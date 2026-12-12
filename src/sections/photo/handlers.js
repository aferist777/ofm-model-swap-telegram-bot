// Раздел «Фотосессия»: персонаж из базы → фото-референс → одежда с референса или своя → новое фото по описанию
// референса (Seedream 5.5, 2K; с 2026-11-29, до этого — правка референса Nano Banana 2).
// Готовые фото — в теме «Готовые фото» группы. Анимации здесь нет — она в «Видеостудии» образа (пульт → «Персонажи»).
import * as store from '../../core/store.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { reply, later, saveIncomingImage } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import * as frame from '../../bot/frame.js';
import * as run from './run.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

/** Текст правки → агент и Seedream (долго — в фоне, статус отдельным сообщением). */
async function startEdit(ctx, s, text) {
  const t = String(text || '').trim();
  if (!t) return false;
  store.update(s.id, (x) => { x.editing = { ...x.editing, text: t }; x.step = 'editing'; });
  const msg = await ctx.reply(tr({ ru: '🧠 Разбираю, что поменять…', en: '🧠 Working out what to change…' }));
  live(ctx.api, ctx.chat.id, msg.message_id, tr({ ru: '🧠 Разбираю, что поменять…', en: '🧠 Working out what to change…' })); // текст шага и «печатает…» (src/bot/live.js)
  later(() => run.runPhotoEdit(ctx.api, s.id, msg.message_id));
  return true;
}

/**
 * Своё фото в теме «Готовые фото» (владелец 2026-12-04): фото (лучше файлом) с подписью — что исправить. Подпись — сразу
 * правка: агент без зрения делает промпт, Seedream 5.5 правит это фото, готовое — «до/после» и файл, «Сохранить» /
 * «Отменить». Без подписи — спросить, что исправить. Фото — №1 новой фотосессии без персонажа (uploaded).
 */
export async function startUploadEdit(ctx, photo, caption = '') {
  const s = store.create(ctx.chat.id, 'photo', { uploaded: true, charName: tr({ ru: 'Своё фото', en: 'Own photo' }), step: 'await_edit' });
  store.setCurrent(ctx.chat.id, s.id);
  const { file, key } = await saveIncomingImage(ctx.api, photo.fileId, sessionDir('photo', s.id), 'upload', `photos/${s.id}`);
  const upd = store.update(s.id, (x) => {
    x.images = [{ n: 1, mode: 'upload', source: true, model: 'upload', file, key }];
    x.lastN = 1;
    x.editing = { n: 1 };
  });
  if (String(caption || '').trim()) return startEdit(ctx, upd, caption);
  return reply(ctx, views.askEdit(upd, 1));
}

/**
 * Фотостудия в кадре «Входящих фото» (этап Л): статус — в самом кадре (заглушка и шаг в подписи), готовое придёт
 * ответом на кадр. again — «Ещё раз»: под готовым — заглушка и шаги в самом сообщении с результатом, новый вариант
 * встаёт на его место (кадр занят, пока не решено всё готовое по нему); под неудачей в кадре — работа в кадре.
 */
async function generateInFrame(c, mode, again) {
  const s = store.load(c.sid);
  if (!mode || !(again ? frame.holds(s) && !frame.busy(s) : frame.choosing(s))) {
    return frame.busy(s) ? c.alert(tr({ ru: 'По этому кадру уже идёт генерация — дождитесь результата.', en: 'This frame is already being generated — wait for the result.' })) : c.ok();
  }
  const upd = store.update(c.sid, (x) => { x.mode = mode; x.step = 'generating_image'; });
  // «Ещё раз» под готовым (владелец 2026-12-07): работа идёт в самом сообщении с результатом, не в кадре-референсе.
  if (again) frame.redoBegin(c.sid, c.msg);
  await c.ok();
  await frame.working(c.ctx.api, c.sid, `${views.frameHead(upd)}\n${tr({ ru: '👀 Изучаю референс…', en: '👀 Studying the reference…' })}`);
  return later(() => run.runPhotoSwap(c.ctx.api, c.sid, null));
}

async function generate(c, mode, again = false) {
  if (c.s.frame) return generateInFrame(c, mode, again);
  store.update(c.sid, (x) => { x.mode = mode; x.step = 'generating_image'; });
  await c.ok();
  // Под вопросом «как одеть» и под сообщением о неудаче — статус на их месте; под готовым фото — новым (фото остаётся).
  const statusId = await c.show({ text: views.photoWorking(), noHome: true });
  return later(() => run.runPhotoSwap(c.ctx.api, c.sid, statusId));
}

export default {
  name: 'photo',
  kinds: ['photo'],

  actions: {
    pmode: (c) => generate(c, c.arg),
    pswap: (c) => generate(c, c.s.mode === 'ref' ? 'mine' : 'ref'),
    pagain: (c) => generate(c, c.s.mode, true),
    // «Другой референс» под готовым фото (просьба владельца 2026-11-29): новая фотосессия того же образа — одна
    // сессия = один референс. Просьба прислать фото — новым сообщением, готовое фото не трогаем.
    async pnext(c) {
      const cv = chars.variant(c.s.charId, c.s.vid);
      if (!cv) return c.alert(tr({ ru: 'Этот образ не найден в базе', en: 'This look was not found in the database' }));
      await c.ok();
      const s = store.create(c.chatId, 'photo');
      store.setCurrent(c.chatId, s.id);
      const upd = store.update(s.id, (x) => { x.charId = c.s.charId; x.vid = c.s.vid; x.charName = cv.character.name; x.step = 'await_ref'; });
      return c.show(views.askRef(upd, cv));
    },
    // «Редактировать» под готовым фото или в «Снимках» (2026-11-30): ждём текст правки этого фото.
    // Просьба — новым сообщением под фото (фото не трогаем); фотосессия становится текущей, чтобы текст пришёл сюда.
    async pedit(c) {
      const n = Number(c.arg);
      if (!(c.s.images || []).some((x) => x.n === n)) return c.alert(tr({ ru: 'Это фото не найдено', en: 'This photo was not found' }));
      const upd = store.update(c.sid, (x) => { x.editing = { n }; x.step = 'await_edit'; });
      store.setCurrent(c.chatId, c.sid);
      await c.ok();
      return c.show(views.askEdit(upd, n));
    },
    async peditno(c) {
      if (c.s.step === 'await_edit') store.update(c.sid, (x) => { x.editing = null; x.step = 'image_ready'; });
      await c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
      return c.show({ text: tr({ ru: 'Правка отменена.', en: 'Edit cancelled.' }) });
    },
  },

  onText: (ctx, s, text) => (s.step === 'await_edit' ? startEdit(ctx, s, text) : false),

  /** Фото-референс (из альбома берётся первое). */
  async onPhotos(ctx, s, photos) {
    if (s.step !== 'await_ref') return false;
    const { key } = await saveIncomingImage(ctx.api, photos[0].fileId, sessionDir('photo', s.id), 'ref', `photos/${s.id}`);
    const upd = store.update(s.id, (x) => { x.refKey = key; x.step = 'choose_mode'; });
    await reply(ctx, views.chooseMode(upd));
    return true;
  },
};
