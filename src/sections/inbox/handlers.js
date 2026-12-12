// «Что сделать с фото?» (решение владельца 2026-12-02, меню — 2026-12-04): фото (или альбом), присланное в General,
// когда бот ничего не ждёт, — бот спрашивает, что сделать. Одно фото — «Создать персонажа», «Фотосессия» (ваш персонаж
// на месте человека на этом фото), «Взять одежду» (сохранённый персонаж в одежде с фото). 2–10 фото — только «Создать
// персонажа»: в подписи — что с какого фото взять; без подписи бот спрашивает (или «Собирательный образ»). Везде —
// «Отмена»: фото и вопрос удаляются. Фото ждут в сессии (s.inbox: { photos, caption, msgIds }); после ответа сессия
// становится photo, wardrobe или addchar.
//
// С 2026-12-07 (владелец, этап К) в подключённой группе вопроса нет: присланное фото «автоматически» ложится во
// «Входящие фото» — каждое своим сообщением («2 из 3»), под каждым «Взять одежду» и «Фотостудия», дальше — выбор
// персонажа (savePhotos, кнопки ip:dr / ip:ph). Так же лежат кадры постов Instagram; под видео карусели — «Во
// «Входящие видео»» (ipv:<пост>:<кадр>). Вопрос «Что сделать с фото?» остался в личном чате, где тем нет. Нового
// персонажа по фото создают из пульта: «Персонажи» → «Новый персонаж».
//
// С этапа Л (владелец 2026-12-07) выбор после «Взять одежду» и «Фотостудия» идёт в САМОМ сообщении кадра: оно правится
// на месте (персонаж → образ → одежда → заглушка «идёт генерация» → «результат ниже»), готовое приходит ответом на
// кадр с «Сохранить», «Отменить», «Ещё раз». Кадр занят одной задачей; разные кадры идут одновременно. Состояния —
// src/bot/frame.js, «Отмена» и «Назад» — src/sections/inbox/frames.js.
import { InlineKeyboard } from 'grammy';
import * as store from '../../core/store.js';
import { textInPlace, later, HTML, TG_DOWNLOAD_LIMIT } from '../../bot/helpers.js';
import { vanish } from '../../bot/status.js';
import { available } from '../../bot/media.js';
import * as group from '../../bot/group.js';
import { here } from '../../core/place.js';
import { blocked } from '../../kie/client.js';
import { showChars } from '../characters/picker.js';
import * as chars from '../../core/characters.js';
import * as frame from '../../bot/frame.js';
import characters from '../characters/handlers.js';
import * as reelRun from '../reels/run.js';
import * as reelViews from '../reels/views.js';
import { tr } from '../../core/i18n.js';

/** Заметка «фото сохранено»: в General на 10 секунд, со ссылкой на первое фото во «Входящих фото». */
export const savedPhotosNote = (n, link) => ({
  text: n === 1
    ? tr({ ru: '✅ <b>Фото сохранено</b> — оно в теме «Входящие фото», кнопки под ним.', en: '✅ <b>Photo saved</b> — it is in the “Inbox Photos” topic, buttons are under it.' })
    : tr({ ru: `✅ <b>Фото сохранены (${n})</b> — они в теме «Входящие фото», кнопки под каждым.`, en: `✅ <b>Photos saved (${n})</b> — they are in the “Inbox Photos” topic, buttons are under each.` }),
  kb: link ? new InlineKeyboard().url(tr({ ru: 'Во Входящие фото', en: 'To Inbox Photos' }), link) : undefined,
});

/**
 * Фото, которое никто не ждёт, в подключённой группе: сразу во «Входящие фото» (src/bot/group.js, publishInboxPhotos),
 * присланное убирается, в General — заметка на 10 секунд. Прислали прямо в тему «Входящие фото» — копии с кнопками
 * встают на место присланного, заметки нет. photos — [{ fileId, size, fu }], msgIds — их сообщения (по тем же номерам).
 */
export async function savePhotos(ctx, photos, caption = '', msgIds = []) {
  const chatId = ctx.chat.id;
  const msgs = photos.map((p, i) => ({ id: msgIds[i], fu: p.fu ? [p.fu] : [] })).filter((x) => Number.isInteger(x.id)).sort((a, b) => a.id - b.id);
  const inTopic = group.topicKeyOf(chatId, here()?.threadId) === 'posts';
  let rec = null;
  try { rec = await group.publishInboxPhotos(ctx.api, chatId, msgs, caption, { strict: true }); } catch (e) {
    console.warn('[inbox] фото во «Входящие фото» не легло:', e.description || e.message);
  }
  if (!rec) {
    // Присланное не трогаем: человек видит, что оно на месте, и может прислать ещё раз.
    const m = await ctx.reply(tr({
      ru: '✗ <b>Не получилось положить фото во «Входящие фото»</b> — пришлите его ещё раз.',
      en: "✗ <b>Couldn't put the photo in “Inbox Photos”</b> — please send it again.",
    }), HTML);
    vanish(ctx.api, chatId, m.message_id, null, 60_000);
    return undefined;
  }
  await ctx.api.deleteMessages(chatId, msgs.map((x) => x.id)).catch(() => {});
  if (inTopic) return undefined;
  const note = savedPhotosNote(msgs.length, group.linkTo(chatId, rec));
  const m = await ctx.reply(note.text, { ...HTML, reply_markup: note.kb });
  vanish(ctx.api, chatId, m.message_id);
  return undefined;
}

/** Короткая заметка ответом на сообщение с кнопкой; исчезает через минуту. */
async function noteUnder(ctx, v, ms = 60_000) {
  const id = ctx.callbackQuery.message?.message_id;
  const m = await ctx.reply(v.text, { ...HTML, reply_markup: v.kb, ...(id ? { reply_parameters: { message_id: id, allow_sending_without_reply: true } } : {}) });
  vanish(ctx.api, ctx.chat.id, m.message_id, null, ms);
}

/**
 * Кнопки под кадрами «Входящих фото» — без своей сессии: фото берётся из сообщения, под которым нажали.
 */
function register(bot) {
  // «Взять одежду» / «Фотостудия»: новая задача (переодевание или фотосессия) с этим фото. Первый шаг — выбор
  // персонажа — встаёт на место самого кадра (этап Л); кадр вернётся в прежний вид, когда задачу решат или отменят.
  bot.callbackQuery(/^ip:(dr|ph)$/, async (ctx) => {
    const m = ctx.callbackQuery.message;
    const f = m?.photo?.at(-1) || (/^image\//.test(m?.document?.mime_type || '') ? m.document : null);
    if (!f) return ctx.answerCallbackQuery({ text: tr({ ru: 'Фото не найдено — пришлите его ещё раз.', en: 'The photo was not found — please send it again.' }), show_alert: true });
    if (f.file_size > TG_DOWNLOAD_LIMIT) return ctx.answerCallbackQuery({ text: tr({ ru: 'Фото больше 20 МБ — пришлите поменьше.', en: 'The photo is larger than 20 MB — please send a smaller one.' }), show_alert: true });
    // Этап Е: без ключа kie.ai с балансом генераций нет — подсказка со ссылкой на бота (раньше всего остального).
    const mode = await blocked();
    if (mode) {
      await ctx.answerCallbackQuery();
      return noteUnder(ctx, reelViews.needKey(mode, 'photo'));
    }
    // Персонажей нет — выбирать некого: кадр не трогаем.
    if (!chars.items().length) {
      return ctx.answerCallbackQuery({
        text: tr({
          ru: 'В базе пока нет персонажей. Добавьте: пульт → «Персонажи» → «Добавить персонажа».',
          en: 'No characters in the database yet. Add one: control panel → “Characters” → “Add a character”.',
        }),
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    const kind = ctx.match[1] === 'dr' ? 'wardrobe' : 'photo';
    // Кадр берёт одна задача: второе нажатие, пока первое уже меняет сообщение, — ничего.
    const got = frame.begin(ctx.chat.id, kind, m);
    if (!got?.s) return undefined;
    return showChars(ctx.api, ctx.chat.id, got.s, kind, 0, m.message_id);
  });

  // «Во «Входящие видео»» под видео карусели: это видео становится рилсом — файл с диска, а если его уже убрала
  // уборка — из самого сообщения (Telegram отдаёт боту до 20 МБ). Нажали второй раз — ссылка на уже лежащий рилс.
  bot.callbackQuery(/^ipv:([\w-]+):(\d+)$/, async (ctx) => {
    const [, sid, nText] = ctx.match;
    const n = Number(nText);
    const m = ctx.callbackQuery.message;
    const it = store.load(sid)?.post?.items?.find((x) => x.n === n);
    const made = it?.reelSid ? store.load(it.reelSid) : null;
    if (made?.reel) {
      const link = group.linkTo(ctx.chat.id, group.postedOf(ctx.chat.id, `reel:${made.reel.id}`));
      await ctx.answerCallbackQuery();
      return noteUnder(ctx, {
        text: tr({ ru: '🎬 Это видео уже во «Входящих видео» — «Новая замена» под ним.', en: '🎬 This video is already in “Inbox Videos” — “New swap” is under it.' }),
        kb: link ? new InlineKeyboard().url(tr({ ru: 'Во Входящие видео', en: 'To Inbox Videos' }), link) : undefined,
      });
    }
    if (made && ['preparing'].includes(made.step)) return ctx.answerCallbackQuery({ text: tr({ ru: 'Уже кладу это видео…', en: 'Already putting this video…' }) });
    const local = it?.file && available(it.file) ? it.file : null;
    const v = m?.video;
    if (!local && !(v && v.file_size <= TG_DOWNLOAD_LIMIT)) {
      return ctx.answerCallbackQuery({
        text: tr({
          ru: 'Видео больше 20 МБ, а у бота его уже нет. Сохраните его из этого сообщения и пришлите файлом поменьше — или ссылкой на рилс.',
          en: 'The video is over 20 MB and the bot no longer has it. Save it from this message and send a smaller file — or a reel link.',
        }),
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: tr({ ru: 'Кладу во «Входящие видео»…', en: 'Putting it in “Inbox Videos”…' }) });
    const r = store.create(ctx.chat.id, 'reel', { fromPost: { sid, n } }, { current: false });
    if (it) store.update(sid, (x) => { const k = x.post.items.find((y) => y.n === n); if (k) k.reelSid = r.id; });
    const statusId = await textInPlace(ctx.api, ctx.chat.id, null, { text: tr({ ru: '⬇️ Получаю видео…', en: '⬇️ Getting the video…' }), noHome: true, replyTo: m?.message_id });
    later(() => reelRun.prepareAndSave(ctx.api, r.id, local ? { file: local } : { telegramFileId: v.file_id }, statusId));
    return undefined;
  });
}

/** Вопрос про одно фото или альбом. */
function question(s, n) {
  const one = n === 1;
  const text = one
    ? tr({
      ru: '🖼 <b>Что сделать с фото?</b>\n\n'
        + '<b>Создать персонажа</b> — новый персонаж по этому фото. Около 2 минут, ≈ 20 кредитов.\n'
        + '<b>Фотостудия</b> — ваш персонаж на месте человека с фото: та же поза, место и свет. Около минуты, ≈ 10 кредитов.\n'
        + '<b>Взять одежду</b> — ваш персонаж в одежде с фото, новым образом. Около минуты, ≈ 20 кредитов.\n\n',
      en: '🖼 <b>What to do with the photo?</b>\n\n'
        + '<b>Create a character</b> — a new character from this photo. About 2 minutes, ≈ 20 credits.\n'
        + '<b>Photo Studio</b> — your character in place of the person in the photo: same pose, place and light. About a minute, ≈ 10 credits.\n'
        + '<b>Take the outfit</b> — your character in the outfit from the photo, as a new look. About a minute, ≈ 20 credits.\n\n',
    })
    : tr({
      ru: `🖼 <b>Что сделать с фото (${n})?</b>\n\n`
        + '<b>Создать персонажа</b> — одного нового из этих фото. Что с какого фото взять, напишите в подписи к альбому '
        + '(«лицо с 1-го, волосы со 2-го»); без подписи — спрошу. Около 2 минут, ≈ 20 кредитов.\n\n',
      en: `🖼 <b>What to do with the photos (${n})?</b>\n\n`
        + '<b>Create a character</b> — one new character from these photos. Say in the album caption what to take from which photo '
        + '(“face from the 1st, hair from the 2nd”); without a caption I will ask. About 2 minutes, ≈ 20 credits.\n\n',
    });
  const kb = new InlineKeyboard().text(tr({ ru: 'Создать персонажа', en: 'Create a character' }), `ia:${s.id}:new`).row();
  if (one) kb.text(tr({ ru: 'Фотостудия', en: 'Photo Studio' }), `ia:${s.id}:swap`).row().text(tr({ ru: 'Взять одежду', en: 'Take the outfit' }), `ia:${s.id}:dress`).row();
  kb.text(tr({ ru: 'Отмена', en: 'Cancel' }), `ia:${s.id}:cancel`);
  return {
    text: text + tr({
      ru: '<i>«Отмена» — удалю фото и вопрос. Без ответа через час вопрос уйдёт в «Корзину».</i>',
      en: '<i>“Cancel” deletes the photo and the question. With no answer within an hour, the question goes to “Trash”.</i>',
    }),
    kb,
  };
}

/**
 * Спросить, что сделать с фото. photos — [{ fileId, size }], caption — подпись (для раздевалки и нового персонажа),
 * msgIds — сообщения с этими фото: «Отмена» удаляет их вместе с вопросом (владелец 2026-12-04).
 */
export async function askAboutPhotos(ctx, photos, caption = '', msgIds = []) {
  const s = store.create(ctx.chat.id, 'inbox', { inbox: { photos, caption, msgIds }, step: 'ask' });
  const v = question(s, photos.length);
  return textInPlace(ctx.api, ctx.chat.id, null, { text: v.text, kb: v.kb, noHome: true });
}

/** Несколько фото без подписи: что от кого взять — текстом, или «Собирательный образ» (смешать всех). */
const askMix = (s, n) => ({
  text: tr({
    ru: `🧩 <b>Новый персонаж из ${n} фото</b>\n\nНапишите, что с какого фото взять, например: `
      + '«лицо с 1-го, волосы со 2-го, фигура с 3-го». Или нажмите «Собирательный образ» — смешаю всех поровну.',
    en: `🧩 <b>New character from ${n} photos</b>\n\nWrite what to take from which photo, for example: `
      + '“face from the 1st, hair from the 2nd, figure from the 3rd”. Or press “Composite look” — I will mix them all equally.',
  }),
  kb: new InlineKeyboard().text(tr({ ru: 'Собирательный образ', en: 'Composite look' }), `ia:${s.id}:mix`).row().text(tr({ ru: 'Отмена', en: 'Cancel' }), `ia:${s.id}:cancel`),
});

/** Создать персонажа из фото вопроса (caption — что от кого взять). Статус — на месте вопроса. */
function createFrom(c, photos, caption) {
  const upd = store.update(c.sid, (x) => { x.kind = 'addchar'; x.step = 'await_photo'; x.inbox = null; });
  return characters.onPhotos(c.ctx, upd, photos, caption, c.msg?.message_id);
}

export default {
  name: 'inbox',
  kinds: ['inbox'],
  register,

  actions: {
    async ia(c) {
      // «Отмена»: присланные фото и сам вопрос — удалить, задачу закрыть без «Корзины».
      if (c.arg === 'cancel') {
        if (!['ask', 'await_mix'].includes(c.s.step)) return c.ok();
        const ids = [...(c.s.inbox?.msgIds || []), c.msg?.message_id].filter(Number.isInteger);
        await c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
        if (ids.length) await c.ctx.api.deleteMessages(c.chatId, ids).catch(() => {});
        store.update(c.sid, (x) => { x.step = 'cancelled'; x.inbox = null; x.trail = []; });
        return undefined;
      }
      const { photos = [], caption = '' } = c.s.inbox || {};
      if (!photos.length) return c.alert(tr({ ru: 'Фото не найдено — пришлите его ещё раз.', en: 'The photo was not found — please send it again.' }));
      await c.ok();
      if (c.arg === 'new') {
        // Несколько фото без подписи — сначала спросить, что от кого взять (владелец 2026-12-04).
        if (photos.length > 1 && !String(caption).trim()) {
          const upd = store.update(c.sid, (x) => { x.step = 'await_mix'; });
          store.setCurrent(c.chatId, c.sid);
          const askId = await textInPlace(c.ctx.api, c.chatId, c.msg?.message_id, { ...askMix(upd, photos.length), noHome: true });
          store.update(c.sid, (x) => { x.askId = askId; }); // ответ встанет на место этого вопроса
          return askId;
        }
        return createFrom(c, photos, caption);
      }
      if (c.arg === 'mix') return c.s.step === 'await_mix' ? createFrom(c, photos, '') : undefined; // «Собирательный образ» — смешать всех поровну
      const kind = c.arg === 'dress' ? 'wardrobe' : 'photo';
      const upd = store.update(c.sid, (x) => { x.kind = kind; x.step = 'pick'; });
      store.setCurrent(c.chatId, c.sid);
      return showChars(c.ctx.api, c.chatId, upd, kind, 0, c.msg?.message_id);
    },
  },

  // Ответ на «что от кого взять» (несколько фото без подписи) — подпись нового персонажа.
  async onText(ctx, s, text) {
    if (s.step !== 'await_mix' || !s.inbox?.photos?.length) return false;
    const upd = store.update(s.id, (x) => { x.kind = 'addchar'; x.step = 'await_photo'; });
    await characters.onPhotos(ctx, upd, s.inbox.photos, text, s.askId || null);
    store.update(s.id, (x) => { x.inbox = null; });
    return true;
  },
};
