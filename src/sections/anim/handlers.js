// Раздел «Анимация образа» (решения владельца 2026-11-26): промпт пользователя → длина, качество, модель →
// видео со звуком Seedance 2.5 Flash / 2.5. Входы: пульт → «Персонажи» → «Образы» → «Видеостудия» — прислать промпт
// (владелец 2026-12-05, onStudioText); тема «Персонажи» → «Анимировать по промпту» — модель, потом промпт (startAnim).
// Готовое — ответом на статус, «Сохранить» — в «Готовые видео» группы. Карточка запуска (2026-12-05 вечер): модель, длина и
// качество — по кругу; «Назад» — снова карточка образа; кадр всегда 9:16. Сообщения пользователя с промптом
// (s.promptMsgs) убираются из чата, когда видео пришло или нажали «Назад» (промпт остаётся в подписи видео).
import * as store from '../../core/store.js';
import * as chars from '../../core/characters.js';
import * as sd from '../../kie/seedance.js';
import { promptSeconds } from '../../prompts/anim.js';
import { mediaInPlace } from '../../bot/media.js';
import { reply, later, edit, balanceUsd } from '../../bot/helpers.js';
import { withHome } from '../../bot/ui.js';
import { bindTask } from '../../core/place.js';
import { dropFromTrail, finishTask } from '../../bot/tasks.js';
import { takeLook } from '../characters/lookreel.js';
import { showLook, indexOfVariant } from '../characters/picker.js';
import * as run from './run.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

const ASPECT = '9:16'; // один формат (владелец 2026-12-05)

/**
 * Выбор модели — подписью к картинке образа: на месте сообщения messageId (карточка образа, экран промпта)
 * или новым сообщением. Образ удалён — текстом.
 */
function showModel(api, chatId, s, messageId) {
  const v = views.animModel(s);
  const cv = chars.variant(s.charId, s.vid);
  if (!cv?.variant?.preview) return api.sendMessage(chatId, v.text, { parse_mode: 'HTML', reply_markup: withHome(v.kb) });
  return mediaInPlace(api, chatId, messageId, { type: 'photo', file: cv.variant.preview, caption: v.text, kb: withHome(v.kb, true) });
}

/**
 * Тема «Персонажи» → «Анимировать по промпту»: новая сессия анимации, лист образа с выбором модели — на месте карточки
 * (messageId) или новым сообщением. it — { charId, vid, character, variant }.
 */
export async function startAnim(ctx, it, messageId = null) {
  if (!it?.variant) return null;
  const s = store.create(ctx.chat.id, 'anim', {
    charId: it.charId, vid: it.vid, charName: it.character.name, variantTitle: it.variant.title,
    anim: { ...sd.ANIM_DEFAULT, model: null, ...lastAnim(it.charId, it.vid), aspect: ASPECT }, step: 'anim_model',
  });
  return showModel(ctx.api, ctx.chat.id, s, messageId);
}

/** Модель, длина, форма кадра, качество и промпт прошлой анимации этого образа — чтобы можно было повторить. */
function lastAnim(charId, vid) {
  const prev = store.all().filter((x) => x.kind === 'anim' && x.charId === charId && x.vid === vid && x.anim?.prompt)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0]?.anim;
  return prev ? { model: prev.model, prompt: prev.prompt, duration: prev.duration, resolution: prev.resolution, aspect: prev.aspect } : {};
}

/** Промпт в настройки анимации a: длина — из FORMAT или по концу посекундного описания (4–30 с); кадр — всегда 9:16. */
function setPrompt(a, text) {
  a.prompt = text;
  a.promptAt = Date.now();
  const ps = promptSeconds(text);
  a.duration = ps ? sd.clampAnimSeconds(ps) : a.duration;
  a.aspect = ASPECT;
}

/** Сообщение пользователя с промптом — запомнить: в конце цикла оно уберётся из чата. */
const keepPromptMsg = (x, ctx) => { if (ctx.message?.message_id) x.promptMsgs = [...(x.promptMsgs || []), ctx.message.message_id]; };


/**
 * «Видеостудия» (владелец 2026-12-05): образ ждёт ответ (сессия lookreel), пришёл текст — это промпт. Новая анимация
 * этого образа (модель — прошлая для него или Flash) и сразу карточка запуска; вопрос и шаблон — в её переписку.
 */
export async function onStudioText(ctx, look, text) {
  const cv = chars.variant(look.charId, look.vid);
  if (!cv || cv.variant.deleted) {
    store.update(look.id, (x) => { x.step = 'done'; });
    return reply(ctx, { text: tr({ ru: 'Этот образ удалён из базы.', en: 'This look has been deleted from the database.' }) });
  }
  const prev = lastAnim(look.charId, look.vid);
  const anim = { ...sd.ANIM_DEFAULT, ...prev, model: prev.model || 'flash' };
  setPrompt(anim, text);
  const s = store.create(ctx.chat.id, 'anim', {
    charId: look.charId, vid: look.vid, charName: cv.character.name, variantTitle: cv.variant.title, anim, step: 'confirm_video',
    fromStudio: true, promptMsgs: ctx.message?.message_id ? [ctx.message.message_id] : [],
  });
  await takeLook(ctx.api, look, s.id);
  return reply(ctx, views.animConfirm(s, await balanceUsd()));
}

/** Длина, качество, «Назад» с экрана промпта (asame) — меняют карточку запуска. */
async function tune(c) {
  const { s, action, arg } = c;
  if (!s.anim?.model || !s.anim.prompt) return c.ok();
  const d = Number(arg);
  if (action === 'adur' && !(d >= sd.ANIM_SECONDS.min && d <= sd.ANIM_SECONDS.max)) return c.ok();
  if (action === 'ares' && !sd.ANIM_RESOLUTIONS.includes(arg)) return c.ok();
  const upd = store.update(c.sid, (x) => {
    if (action === 'adur') x.anim.duration = d;
    if (action === 'ares') x.anim.resolution = arg;
    x.anim.aspect = ASPECT;
    if (!x.job) x.step = 'confirm_video';
  });
  await c.ok();
  return c.show(views.animConfirm(upd, await balanceUsd()));
}

async function askPrompt(c) {
  if (!c.s.anim?.model) return c.ok();
  const upd = store.update(c.sid, (x) => { if (!x.job) x.step = 'await_anim_prompt'; });
  await c.ok();
  return c.show(views.askAnimPrompt(upd)); // под карточкой запуска — на месте, под готовым видео — новым
}

export default {
  name: 'anim',
  kinds: ['anim'],
  actions: {
    // Модель: на карточке запуска — по кругу (Flash ↔ Pro), карточка на месте; на листе образа (тема «Персонажи») —
    // выбрана, дальше просьба написать промпт.
    async amod(c) {
      if (!sd.ANIM_MODELS.includes(c.arg)) return c.ok();
      const back = c.s.step === 'confirm_video' && c.s.anim?.prompt;
      const upd = store.update(c.sid, (x) => { x.anim.model = c.arg; if (!x.job) x.step = back ? 'confirm_video' : 'await_anim_prompt'; });
      await c.ok(sd.ANIM_TITLE[c.arg]);
      return c.replace(back ? views.animConfirm(upd, await balanceUsd()) : views.askAnimPrompt(upd)); // вместо листа образа
    },
    aprompt: askPrompt,
    aagain: askPrompt,
    async aex(c) { await c.ok(); return reply(c.ctx, views.animExample()); },
    asame: tune,
    adur: tune,
    ares: tune,
    /**
     * «Назад» на карточке запуска (владелец 2026-12-05): ничего не запускали — сообщения с промптом убираются, на месте
     * карточки — снова карточка образа в пульте («Видеостудия»); из темы «Персонажи» — карточка просто убирается.
     */
    async aback(c) {
      if (c.s.job) return c.alert(tr({ ru: 'Это видео уже генерируется — дождитесь.', en: 'This video is already being generated — please wait.' }));
      bindTask(null); // карточка образа — пультовая, не в переписку задачи
      await c.ok();
      await run.dropPromptMsgs(c.ctx.api, c.sid);
      const card = c.msg?.message_id;
      dropFromTrail(c.sid, [card]);
      const s = store.update(c.sid, (x) => { x.step = 'done'; });
      // Готового нет — переписка задачи (шаблон, пример) не нужна: удалить; есть готовое — уйдёт с ним в «Корзину».
      if (!s.results?.length) {
        const rest = (s.trail || []).filter((id) => id !== card);
        if (rest.length) await c.ctx.api.deleteMessages(c.chatId, rest).catch(() => {});
        store.update(c.sid, (x) => { x.trail = []; });
      } else void finishTask(c.ctx.api, c.sid);
      const cv = chars.variant(s.charId, s.vid);
      if (!s.fromStudio || !cv || cv.variant.deleted) return c.ctx.api.deleteMessage(c.chatId, card).catch(() => {});
      return showLook(c.ctx.api, c.chatId, indexOfVariant(s.charId, s.vid), card);
    },
    /** «Забрать видео ещё раз»: видео готово на kie.ai, но до бота не дошло — та же задача, без новой оплаты. */
    async arefetch(c) {
      const u = c.s.unfetched;
      if (!u?.taskId) return c.alert(tr({ ru: 'Это видео уже забрано (или задача не сохранилась).', en: 'This video has already been fetched (or the task was not saved).' }));
      if (c.s.job) return c.alert(tr({ ru: 'Это видео уже генерируется — дождитесь.', en: 'This video is already being generated — please wait.' }));
      await c.ok();
      const statusId = await c.show({ text: tr({ ru: '⬇️ Забираю видео с kie.ai ещё раз…', en: '⬇️ Fetching the video from kie.ai again…' }), noHome: true });
      store.update(c.sid, (x) => { x.job = { ...x.unfetched, messageId: statusId }; x.unfetched = null; x.step = 'generating_video'; });
      return later(() => run.runAnimation(c.ctx.api, c.sid));
    },
    async ago(c) {
      if (c.s.job) return c.alert(tr({ ru: 'Это видео уже генерируется — дождитесь. Ещё одно — «Ещё анимация» под готовым или «Видеостудия» образа.', en: 'This video is already being generated — please wait. For another one use “Another animation” under the finished video or the look’s “Video Studio”.' }));
      if (!c.s.anim?.model || !c.s.anim.prompt) return c.ok();
      store.update(c.sid, (x) => { x.job = { messageId: c.msg.message_id, createdAt: Date.now(), anim: { ...x.anim } }; x.step = 'generating_video'; });
      await c.ok(tr({ ru: 'Запускаю', en: 'Starting' }));
      await edit(c.ctx.api, c.chatId, c.msg.message_id, tr({ ru: `🚀 Создаю задачу ${sd.ANIM_TITLE[c.s.anim.model]}…`, en: `🚀 Creating the ${sd.ANIM_TITLE[c.s.anim.model]} task…` }));
      return later(() => run.runAnimation(c.ctx.api, c.sid));
    },
  },

  /**
   * Промпт пишет сам пользователь — уходит в Seedance как есть, спереди бот добавит блок REFERENCE.
   * Длиннее 4096 знаков Telegram режет на несколько сообщений — продолжение, пришедшее следом, дописываем.
   */
  async onText(ctx, s, text) {
    if (!s.anim?.model || s.job) return false;
    const tail = s.step === 'confirm_video' && Date.now() - (s.anim.promptAt || 0) < 5000;
    if (s.step !== 'await_anim_prompt' && !tail) return false;
    const upd = store.update(s.id, (x) => {
      setPrompt(x.anim, tail ? `${x.anim.prompt}\n${text}` : text);
      keepPromptMsg(x, ctx);
      x.step = 'confirm_video';
    });
    await reply(ctx, views.animConfirm(upd, await balanceUsd()));
    return true;
  },

  resume: run.resume,
};
