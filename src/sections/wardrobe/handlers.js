// Раздел «Раздевалка»: образ персонажа → текст и/или фото с одеждой → новые листы → «Сохранить как новый образ» или
// «Заменить этот образ» (владелец 2026-12-04) → сообщение персонажа в «Персонажах» показывает его.
import * as store from '../../core/store.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { later, edit, saveIncomingImage } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import * as frame from '../../bot/frame.js';
import { esc } from '../../bot/ui.js';
import { showChars } from '../characters/picker.js';
import * as run from './run.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

/** Текст и/или фото с подписью → новая задача переодевания (и из «Что сделать с фото?» → «Переодеть в эту одежду»). */
export async function startChange(ctx, s, text, photos) {
  const msg = await ctx.reply(photos.length ? tr({ ru: `☁️ Сохраняю фото (${photos.length})…`, en: `☁️ Saving photos (${photos.length})…` })
    : tr({ ru: '🧠 Разбираю, что поменять…', en: '🧠 Working out what to change…' }));
  later(async () => {
    try {
      const keys = [];
      for (const p of photos.slice(0, 6)) keys.push((await saveIncomingImage(ctx.api, p.fileId, sessionDir('wardrobe', s.id), 'ref', `wardrobe/${s.id}`)).key);
      store.update(s.id, (x) => { x.change = { text: String(text || '').trim(), images: keys }; x.plan = null; x.step = 'generating'; });
      await run.runWardrobe(ctx.api, s.id, msg.message_id);
    } catch (e) {
      console.error('[wardrobe input]', e);
      await edit(ctx.api, ctx.chat.id, msg.message_id, `✗ ${esc(e.message)}`);
    }
  });
  return true;
}

/**
 * «Взять одежду» в кадре «Входящих фото» (этап Л, владелец 2026-12-07): статус — в самом кадре, лист придёт ответом на
 * кадр. Первый запуск сохраняет фото кадра как образец одежды; «Ещё раз» — та же переодевка заново (план уже есть).
 */
export async function startFrameChange(api, sid) {
  const s = store.update(sid, (x) => { x.step = 'generating'; });
  await frame.working(api, sid, `${views.frameHead(s)}\n${s.change ? views.wardrobeWorking('draw') : tr({ ru: '☁️ Сохраняю фото…', en: '☁️ Saving the photo…' })}`);
  later(async () => {
    try {
      if (!s.change) {
        const { key } = await saveIncomingImage(api, s.frame.fileId, sessionDir('wardrobe', sid), 'ref', `wardrobe/${sid}`);
        store.update(sid, (x) => { x.change = { text: '', images: [key] }; x.plan = null; });
      }
      await run.runWardrobe(api, sid, null);
    } catch (e) {
      console.error('[wardrobe frame]', e);
      store.update(sid, (x) => { x.step = 'pick'; });
      await frame.fail(api, sid, `${views.frameFailHead(s)}\n${esc(e.message)}`);
    }
  });
  return true;
}

/**
 * «Добавить» (владелец 2026-12-04): деталь к листу s.adding.of. text — что добавить; photos — фото детали. Фото без
 * текста — спросить, что с них взять (наугад не добавляем); фото копятся до ответа.
 */
export async function startAdd(ctx, s, text, photos = []) {
  const t = String(text || '').trim();
  const working = photos.length ? tr({ ru: `☁️ Сохраняю фото (${photos.length})…`, en: `☁️ Saving photos (${photos.length})…` })
    : tr({ ru: '🧠 Разбираю, что добавить…', en: '🧠 Working out what to add…' });
  const msg = await ctx.reply(working);
  live(ctx.api, ctx.chat.id, msg.message_id, working);
  later(async () => {
    try {
      const keys = [...(store.load(s.id)?.adding?.images || [])];
      for (const p of photos.slice(0, 4)) keys.push((await saveIncomingImage(ctx.api, p.fileId, sessionDir('wardrobe', s.id), 'add', `wardrobe/${s.id}`)).key);
      if (!t) {
        const upd = store.update(s.id, (x) => { x.adding = { ...x.adding, images: keys }; x.step = 'await_add_text'; });
        const v = views.askAddWhat(upd, keys.length);
        return edit(ctx.api, ctx.chat.id, msg.message_id, v.text, v.kb);
      }
      store.update(s.id, (x) => { x.adding = { ...x.adding, text: t, images: keys }; x.step = 'generating'; });
      return run.runWardrobeAdd(ctx.api, s.id, msg.message_id);
    } catch (e) {
      console.error('[wardrobe add input]', e);
      return edit(ctx.api, ctx.chat.id, msg.message_id, `✗ ${esc(e.message)}`);
    }
  });
  return true;
}

/** «Сохранить» новым образом (личный чат; в группе — «Сохранить» задачи, src/bot/tasks.js). */
async function saveAsNew(c) {
  await c.ok(tr({ ru: 'Сохраняю…', en: 'Saving…' }));
  const { s: upd, r } = await run.saveWardrobe(c.sid, c.arg);
  const v = views.wardrobeResult(upd, r);
  return c.ctx.editMessageCaption({ caption: v.caption, parse_mode: 'HTML', reply_markup: v.kb }).catch(() => {}); // образ — в пульте → «Персонажи» → «Образы»
}

export default {
  name: 'wardrobe',
  kinds: ['wardrobe'],

  actions: {
    wsave: saveAsNew,
    async wagain(c) {
      // «Ещё раз» под листом №arg (2026-12-04): лист «Добавить» — та же деталь заново к тому же листу; иначе — та же
      // переодевка. Старые кнопки (без номера) — переодевка.
      const r = c.arg ? (c.s.results || []).find((x) => x.n === Number(c.arg)) : null;
      // В кадре «Входящих фото» (этап Л): та же переодевка заново, статус — в кадре; кадр уже в работе — подождать.
      if (c.s.frame) {
        const s = store.load(c.sid);
        if (!frame.holds(s) || frame.busy(s)) {
          return frame.busy(s) ? c.alert(tr({ ru: 'По этому кадру уже идёт генерация — дождитесь результата.', en: 'This frame is already being generated — wait for the result.' })) : c.ok();
        }
        store.update(c.sid, (x) => { x.step = 'generating'; });
        frame.redoBegin(c.sid, c.msg); // под готовым листом — работа в самом сообщении с ним (владелец 2026-12-07)
        await c.ok();
        return startFrameChange(c.ctx.api, c.sid);
      }
      if (r?.add) {
        store.update(c.sid, (x) => { x.adding = { of: r.add.of, text: r.add.text, images: r.add.images || [] }; x.step = 'generating'; });
        await c.ok();
        const statusId = await c.show({ text: views.wardrobeWorking('add'), noHome: true });
        return later(() => run.runWardrobeAdd(c.ctx.api, c.sid, statusId));
      }
      if (!c.s.change) return c.ok();
      store.update(c.sid, (x) => { x.step = 'generating'; });
      await c.ok();
      // Под сообщением о неудаче — статус на его месте; под готовым листом — новым сообщением (лист остаётся).
      const statusId = await c.show({ text: views.wardrobeWorking('draw'), noHome: true });
      return later(() => run.runWardrobe(c.ctx.api, c.sid, statusId));
    },
    // «Добавить» под листом №arg — что добавить: новым сообщением под листом, лист остаётся (владелец 2026-12-04).
    async wadd(c) {
      const n = Number(c.arg);
      if (!(c.s.results || []).some((x) => x.n === n)) return c.alert(tr({ ru: 'Этот лист не найден', en: 'This sheet was not found' }));
      const upd = store.update(c.sid, (x) => { x.adding = { of: n, images: [] }; x.step = 'await_add'; });
      store.setCurrent(c.chatId, c.sid);
      await c.ok();
      return c.ctx.reply(views.askAdd(upd, n).text, { parse_mode: 'HTML', reply_markup: views.askAdd(upd, n).kb });
    },
    async wnoadd(c) {
      if (['await_add', 'await_add_text'].includes(c.s.step)) store.update(c.sid, (x) => { x.adding = null; x.step = 'result'; });
      await c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
      return c.ctx.deleteMessage().catch(() => {});
    },
    async wother(c) {
      const upd = store.update(c.sid, (x) => { x.change = null; x.plan = null; x.step = 'await_outfit'; });
      await c.ok();
      return c.show(views.askOutfit(upd, chars.variant(upd.charId, upd.vid)));
    },
    async wpick(c) {
      store.update(c.sid, (x) => { x.step = 'pick'; x.change = null; x.plan = null; });
      await c.ok();
      return showChars(c.ctx.api, c.chatId, c.s, 'wardrobe', 0, c.msg?.message_id); // вместо вопроса «как переодеть»
    },
  },

  onText: (ctx, s, text) => (s.step === 'await_outfit' ? startChange(ctx, s, text, [])
    : ['await_add', 'await_add_text'].includes(s.step) ? startAdd(ctx, s, text, []) : false),
  // Альбом целиком: можно прислать несколько фото одним сообщением и подписать, что с них взять.
  onPhotos: (ctx, s, photos, caption) => (s.step === 'await_outfit' ? startChange(ctx, s, caption, photos)
    : ['await_add', 'await_add_text'].includes(s.step) ? startAdd(ctx, s, caption, photos) : false),
};
