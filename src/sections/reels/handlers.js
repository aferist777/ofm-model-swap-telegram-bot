// Раздел «Рилсы». Ссылка или видео → скачать, положить в тему «Входящие видео» — и всё (решение владельца 2026-11-27:
// замену сразу не предлагать; 2026-12-07, этап И: при скачивании видео никто не смотрит — модель разбирает его один
// раз, при первой замене). Замена — «Новая замена» под рилсом (или «Видеостудия» образа): нажать человека в кадре →
// свой персонаж из базы или новое фото → галочка одежды → «Написать промпт» → промпт и цены → модель → видео 480p с
// исходным звуком. Рилс — заготовка, замен по нему много. Незаконченные замены не хранятся (решение владельца 2026-11-26).
// Ссылка на рилс, который уже есть, заново его не скачивает.
// Кнопки меняют то же сообщение (решение владельца 2026-11-27); под готовым видео — отвечают новым, видео остаётся.
import { InlineKeyboard } from 'grammy';
import * as store from '../../core/store.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import * as sd from '../../kie/seedance.js';
import { reply, later, edit, textInPlace, sendLong, balanceUsd, TG_DOWNLOAD_LIMIT } from '../../bot/helpers.js';
import * as frame from '../../bot/frame.js';
import { options } from './pricing.js';
import { cred } from '../../bot/ui.js';
import { live } from '../../bot/live.js';
import { blocked } from '../../kie/client.js';
import { adoptStatus, vanish } from '../../bot/status.js';
import { esc } from '../../bot/ui.js';
import { notifyFail } from '../../bot/notify.js';
import { showChars } from '../characters/picker.js';
import * as charViews from '../characters/views.js';
import { createCharacterFromTelegram } from '../characters/run.js';
import { linkTo, postedOf, publishReel, isBound } from '../../bot/group.js';
import { finishLater, dropFromTrail } from '../../bot/tasks.js';
import { bindTask } from '../../core/place.js';
import { waitingLook, takeLook, lookIntoReel, lookSwap } from '../characters/lookreel.js';
import { showSelection, looksOf } from './selection.js';
import * as run from './run.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

const URL_RE = /https?:\/\/\S+/i;
/** Ссылка в тексте (на рилс) или null. */
export const urlIn = (text) => String(text).match(URL_RE)?.[0] || null;

// where — сообщение, на место которого встаёт экран (кнопка под ним), или null — новым сообщением.
export const menuNew = (ctx, where = null) => textInPlace(ctx.api, ctx.chat.id, where, {
  text: tr({
    ru: '🆕 Пришлите ссылку на рилс или видео файлом (4–30 с) — я скачаю и сохраню его. В группе присылайте в General: '
      + 'рилс ляжет во «Входящие видео», замена — «Новая замена» под ним.',
    en: '🆕 Send a reel link or a video file (4–30 s) — I will download and save it. In a group, send it to General: '
      + 'the reel will go to “Inbox Videos”, and “New swap” is under it.',
  }),
});

/**
 * Новый рилс по ссылке или файлу из Telegram: скачать и сохранить (без разбора — этап И). force — скачать заново, даже если такой
 * рилс уже есть. where — сообщение под статус (кнопка «Скачать заново» под ним), иначе статус — новым сообщением.
 * Новый рилс не становится «текущим»: он ничего не ждёт, и текст или фото для другого дела (промпт, фото персонажа)
 * не уйдут в него, если ссылку прислали посреди этого дела.
 */
export async function startReel(ctx, src, where = null) {
  // «Видеостудия» образа (2026-12-05): здесь образ ждёт рилс — после скачивания сразу замена этим образом.
  const look = waitingLook(ctx.chat.id);
  if (src.url && !src.force) {
    const same = run.findSameReel(ctx.chat.id, src.url);
    if (same && look) {
      await takeLook(ctx.api, look, same.id);
      return lookIntoReel(ctx.api, ctx.chat.id, same.id, look, null);
    }
    if (same) return reply(ctx, views.sameReel(same, linkTo(same.chatId, postedOf(same.chatId, `reel:${same.reel?.id}`))));
  }
  // Видео файлом ложится во «Входящие видео» сразу, без вопроса (владелец 2026-12-07: присланное «автоматически сохранять»;
  // до этого, с 2026-12-04, бот сначала разбирал его и спрашивал «Положить во «Входящие видео»?» — кнопки vkeep / vdrop ниже
  // остались для таких старых сообщений).
  // srcMsgId — сообщение пользователя: ссылку удаляем после скачивания (и при неудаче), видео — когда рилс лёг в тему
  // (src/sections/reels/run.js, saveReel / failDownload).
  const extra = { ...(src.url ? { srcUrl: src.url } : {}), ...(look ? { look: { charId: look.charId, vid: look.vid } } : {}),
    ...(Number.isInteger(src.msgId) ? { srcMsgId: src.msgId } : {}) };
  const s = store.create(ctx.chat.id, 'reel', extra, { current: false });
  if (look) await takeLook(ctx.api, look, s.id);
  const statusId = await textInPlace(ctx.api, ctx.chat.id, where, { text: src.url ? views.STEPS.download : tr({ ru: '⬇️ Получаю видео…', en: '⬇️ Getting the video…' }), noHome: true });
  later(() => run.prepareAndSave(ctx.api, s.id, src, statusId));
}

/** Видео файлом — всегда новый рилс. */
export async function onVideo(ctx, f) {
  if (f.file_size > TG_DOWNLOAD_LIMIT) return ctx.reply(tr({ ru: 'Файл больше 20 МБ — такие Telegram боту не отдаёт. Сожмите или обрежьте видео.', en: "The file is over 20 MB — Telegram doesn't give such files to bots. Compress or trim the video." }));
  return startReel(ctx, { telegramFileId: f.file_id, msgId: ctx.message?.message_id });
}

/** Присланное видео (сообщение пользователя) — удалить и убрать из переписки задачи. */
async function dropSourceVideo(api, s) {
  const id = s.srcMsgId;
  if (!Number.isInteger(id)) return;
  await api.deleteMessage(s.chatId, id).catch(() => {});
  store.update(s.id, (x) => { delete x.srcMsgId; x.trail = (x.trail || []).filter((i) => i !== id); });
}

/**
 * «Новая замена» по рилсу: прежние замены и промпт черновика забываются (готовые видео помнят свои), экран персонажей —
 * новым сообщением ответом на видео рилса (просьба владельца 2026-12-02), видео остаётся.
 * Рилс ещё не разобран (этап И: при скачивании видео никто не смотрит) — сначала статус «Смотрю видео…» ответом на
 * рилс и разбор; экран персонажей встанет на место статуса (src/sections/reels/run.js, analyze).
 */
async function freshSwap(c) {
  // Этап Е: без ключа kie.ai с балансом замены нет — подсказка со ссылкой на бота, через минуту исчезает.
  const mode = await blocked();
  if (mode) {
    await c.ok();
    const id = await c.show({ ...views.needKey(mode), replyTo: c.msg && !c.msg.text ? c.msg.message_id : undefined });
    vanish(c.ctx.api, c.chatId, id, () => dropFromTrail(c.sid, [id]), 60_000);
    return undefined;
  }
  // Под самим рилсом во «Входящих видео» — замена идёт в его сообщении (2026-12-08).
  if (c.msg?.video && isBound(c.chatId)) return frameSwap(c);
  if (!c.s.analysis) {
    if (!c.s.reel) return c.alert(tr({ ru: 'Видео не подготовлено — пришлите ссылку заново.', en: 'The video was not prepared — send the link again.' }));
    if (run.isAnalyzing(c.sid)) return c.alert(tr({ ru: 'Уже смотрю это видео — подождите около минуты.', en: 'I am already watching this video — wait about a minute.' }));
    store.update(c.sid, (x) => { x.next = { fresh: true }; x.step = 'analyzing'; });
    await c.ok(tr({ ru: 'Смотрю видео', en: 'Watching the video' }));
    const statusId = await c.show({ text: views.STEPS.analyze, noHome: true, replyTo: c.msg && !c.msg.text ? c.msg.message_id : undefined });
    return later(() => run.analyze(c.ctx.api, c.sid, statusId));
  }
  const upd = store.update(c.sid, (x) => { x.swaps = []; x.prompt = null; x.pendingCharacterId = null; x.pendingLook = null; x.step = 'choose'; });
  await c.ok();
  return c.show({ ...views.analysis(upd), replyTo: c.msg && !c.msg.text ? c.msg.message_id : undefined });
}

/**
 * «Новая замена» под рилсом во «Входящих видео» (владелец 2026-12-08: «весь процесс генерации рилса шел в сообщении
 * присланного референса, как с изображениями»): сообщение рилса правится на месте — разбор (заглушка и шаг), кого
 * заменить, портрет, образ, экран замены с моделями и ценами; модель нажата — промпт пишется сам и сразу генерация;
 * готовое — ответом на рилс (src/bot/frame.js, src/sections/reels/run.js: frameGo, runGeneration).
 */
async function frameSwap(c) {
  const s = c.s;
  if (!s.reel) return c.alert(tr({ ru: 'Видео не подготовлено — пришлите ссылку заново.', en: 'The video was not prepared — send the link again.' }));
  if (!chars.items().length) {
    return c.alert(tr({
      ru: 'В базе пока нет персонажей. Добавьте: пульт → «Персонажи» → «Добавить персонажа».',
      en: 'No characters in the database yet. Add one: control panel → “Characters” → “Add a character”.',
    }));
  }
  if (s.job || run.isAnalyzing(c.sid) || s.step === 'prompting') return c.alert(tr({ ru: 'По этому рилсу уже идёт замена — дождитесь результата.', en: 'A swap is already running for this reel — wait for the result.' }));
  const got = frame.attach(c.sid, c.msg);
  if (!got) return c.ok();
  if (got.busy) return c.alert(tr({ ru: 'В этом рилсе уже идёт замена — кнопки в нём.', en: 'A swap is already going on in this reel — the buttons are in it.' }));
  await c.ok();
  if (!got.s.analysis) {
    store.update(c.sid, (x) => { x.next = { fresh: true }; x.step = 'analyzing'; });
    return later(() => run.analyze(c.ctx.api, c.sid, null)); // шаги — в рилсе
  }
  return run.showWho(c.ctx.api, c.sid);
}

/** Баланса kie.ai не хватает на модель key: текст для всплывающего окна, иначе null. */
async function shortOfMoney(s, key) {
  const o = options(s.reel.duration).find((x) => x.key === key);
  const balance = await balanceUsd();
  return o && balance != null && balance < o.usd
    ? tr({ ru: `На kie.ai ${cred(balance)}, а замена стоит ≈ ${cred(o.usd)} — пополните баланс.`, en: `kie.ai has ${cred(balance)}, but the swap costs ≈ ${cred(o.usd)} — top up your balance.` })
    : null;
}

// Пока идёт генерация, менять замены и промпт нельзя.
const BUSY = new Set(['pick', 'unpick', 'outfit', 'done', 'model', 'go', 'edit', 'rewrite', 'newphoto', 'fresh', 'rlk', 'rsw', 'rclose',
  'rgo', 'rretry', 'rback', 'rwho', 'ragain']);
// Кнопки выбора в самом рилсе: работают, только пока идёт выбор (рилс не в работе и не ждёт решения).
const FRAME_PICK = new Set(['pick', 'outfit', 'rlk', 'rsw', 'rgo', 'rretry', 'rback', 'rwho']);
// Шаги экранов замены: «Закрыть» возвращает рилс в «готов» (ничего не ждёт).
const SWAP_STEPS = new Set(['choose', 'pick_char', 'await_photo', 'select', 'menu', 'confirm', 'edit_prompt']);

export default {
  name: 'reels',
  kinds: ['reel'],

  guard: (c) => {
    if (c.s.job && BUSY.has(c.action)) return c.alert(tr({ ru: 'Идёт генерация этого рилса — дождитесь результата.', en: 'This reel is being generated — wait for the result.' }));
    if (FRAME_PICK.has(c.action) && frame.holds(c.s) && !frame.choosing(c.s)) return c.ok();
    return null;
  },

  actions: {
    // Видео файлом разобрано (2026-12-04): «Во «Входящие видео»» — выложить и «Рилс сохранён» на месте вопроса; «Не нужно» —
    // переписка в «Корзину».
    async vkeep(c) {
      if (c.s.step !== 'offer') return c.ok(tr({ ru: 'Уже решено', en: 'Already decided' }));
      await c.ok(tr({ ru: 'Кладу во «Входящие видео»…', en: 'Putting it in “Inbox Videos”…' }));
      const s = store.update(c.sid, (x) => { x.step = 'ready'; delete x.ask; });
      // В группе (владелец 2026-12-04): пока переносим — «печатает…» на месте вопроса; перенесли — из General
      // убираем всё: присланное видео и этот статус (рилс — во «Входящие видео»). Не вышло — снова вопрос с кнопками.
      if (isBound(c.chatId)) {
        live(c.ctx.api, c.chatId, c.msg.message_id, tr({ ru: '📤 Переношу во «Входящие видео»…', en: '📤 Moving to “Inbox Videos”…' })); // текст шага и «печатает…» (src/bot/live.js)
        const rec = await publishReel(c.ctx.api, s);
        if (!rec) {
          const back = store.update(c.sid, (x) => { x.step = 'offer'; x.ask = true; });
          const v = views.videoOffer(back);
          return edit(c.ctx.api, c.chatId, c.msg.message_id, `${v.text}\n\n${tr({ ru: '✗ <b>Не получилось положить во «Входящие видео»</b> — нажмите ещё раз.', en: "✗ <b>Couldn't put it in “Inbox Videos”</b> — tap again." })}`, v.kb);
        }
        await dropSourceVideo(c.ctx.api, s);
        // На месте статуса — заметка «Рилс сохранён» со ссылкой в тему, через 10 секунд исчезает (владелец 2026-12-06).
        const link = linkTo(c.chatId, rec);
        const { api } = c.ctx;
        const id = c.msg.message_id;
        if (!link) {
          await api.deleteMessage(c.chatId, id).catch(() => {});
          dropFromTrail(c.sid, [id]);
          return undefined;
        }
        const note = views.savedNote(link);
        await edit(api, c.chatId, id, note.text, note.kb);
        vanish(api, c.chatId, id, () => dropFromTrail(c.sid, [id]));
        return undefined;
      }
      // Личный чат: темы «Входящие видео» нет — рилс сохранён у бота, «Рилс сохранён» на месте вопроса, как раньше.
      const v = views.saved(s, null);
      return edit(c.ctx.api, c.chatId, c.msg.message_id, v.text, v.kb);
    },
    async vdrop(c) {
      if (c.s.step !== 'offer') return c.ok(tr({ ru: 'Уже решено', en: 'Already decided' }));
      await c.ok(tr({ ru: 'Не сохраняю', en: 'Not saving' }));
      const s = store.update(c.sid, (x) => { x.step = 'dropped'; delete x.ask; });
      await dropSourceVideo(c.ctx.api, s); // не нужно — удалить совсем, не в «Корзину»
      await edit(c.ctx.api, c.chatId, c.msg.message_id, tr({ ru: '🗑 Видео не сохранено.', en: '🗑 Video not saved.' }));
      return finishLater(c.ctx.api, c.sid, { sweep: true });
    },
    // Персонаж рилса нажат (под экраном замены — текст): карточка выбора встаёт на место этого сообщения.
    async pick(c) {
      const cid = Number(c.arg);
      if (frame.holds(c.s)) {
        if (!chars.items().length) return c.alert(tr({ ru: 'В базе пока нет персонажей.', en: 'No characters in the database yet.' }));
        await c.ok();
        const upd = store.update(c.sid, (x) => { x.pendingCharacterId = cid; x.step = 'pick_char'; });
        frame.touch(c.sid);
        return showChars(c.ctx.api, c.chatId, upd, 'swap', 0, upd.frame.msgId);
      }
      await c.ok();
      if (!chars.items().length) {
        const upd = store.update(c.sid, (x) => { x.pendingCharacterId = cid; x.step = 'await_photo'; });
        return c.replace(charViews.askNewPhoto(upd));
      }
      const upd = store.update(c.sid, (x) => { x.pendingCharacterId = cid; x.step = 'pick_char'; });
      return showChars(c.ctx.api, c.chatId, upd, 'swap', 0, c.msg?.message_id);
    },
    // «Новое фото» и «Отмена» — на карточке выбора: экран встаёт вместо неё.
    async newphoto(c) {
      const upd = store.update(c.sid, (x) => { x.step = 'await_photo'; });
      await c.ok();
      return c.replace(charViews.askNewPhoto(upd));
    },
    async unpick(c) {
      const upd = store.update(c.sid, (x) => { x.pendingCharacterId = null; x.step = x.swaps.length ? 'select' : 'choose'; });
      await c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
      return upd.swaps.length ? showSelection(c.ctx.api, c.chatId, upd, c.msg) : c.replace(views.analysis(upd));
    },
    async outfit(c) {
      const cid = Number(c.arg);
      const upd = store.update(c.sid, (x) => {
        const w = x.swaps.find((y) => y.characterId === cid);
        if (w) { w.outfit = w.outfit === 'mine' ? 'video' : 'mine'; x.activeSwap = cid; }
      });
      const w = upd.swaps.find((y) => y.characterId === cid);
      await c.ok(w?.outfit === 'mine' ? tr({ ru: 'Одежда — персонажа', en: "Outfit — character's" }) : tr({ ru: 'Одежда — из видео', en: 'Outfit — from the video' }));
      return showSelection(c.ctx.api, c.chatId, upd, c.msg);
    },
    // ◀ ▶ на экране замен (владелец 2026-12-05): другой образ того же персонажа для активной замены, одежда — как была.
    async rlk(c) {
      const w = views.activeSwap(c.s);
      const it = looksOf(c.s)[Number(c.arg)];
      const cv = it ? chars.variant(it.charId, it.vid) : null;
      if (!w || !cv) return c.ok();
      if (cv.variant.deleted) return c.alert(tr({ ru: 'Этот образ удалён из базы.', en: 'This look was deleted from the database.' }));
      const upd = store.update(c.sid, (x) => {
        const y = x.swaps.find((z) => z.characterId === w.characterId);
        if (y) Object.assign(y, lookSwap({ charId: it.charId, vid: it.vid, ...cv }));
        x.prompt = null; // промпт писали под прежний образ — «Готово» напишет заново
        x.step = 'select';
      });
      await c.ok(cv.variant.title);
      return showSelection(c.ctx.api, c.chatId, upd, c.msg);
    },
    // №1 №2: к какой замене относятся ◀ ▶ и галочка одежды.
    async rsw(c) {
      const cid = Number(c.arg);
      if (!c.s.swaps.some((w) => w.characterId === cid)) return c.ok();
      const upd = store.update(c.sid, (x) => { x.activeSwap = cid; });
      await c.ok();
      return showSelection(c.ctx.api, c.chatId, upd, c.msg);
    },
    /**
     * «Закрыть» на экранах замены (владелец 2026-12-05): экран убирается; в группе присланное (видео, ссылка,
     * пересланный рилс) и переписка задачи — в «Корзину», оттуда их можно переслать снова. Неразобранное готовое
     * по этому рилсу — переписка ждёт его (src/bot/tasks.js, finishTask).
     */
    async rclose(c) {
      // Кнопка в самом рилсе (старый экран): рилс не убирать — замена отменяется, рилс снова свободен.
      if (frame.holds(c.s) && c.msg?.message_id === c.s.frame.msgId) {
        await c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
        return frame.cancel(c.ctx.api, c.sid);
      }
      bindTask(null); // экран удалён — в переписку его не записывать
      const id = c.msg?.message_id;
      await c.ok(isBound(c.chatId) ? tr({ ru: 'Убираю в «Корзину»', en: 'Moving to “Trash”' }) : undefined);
      store.update(c.sid, (x) => { if (SWAP_STEPS.has(x.step)) x.step = 'ready'; x.pendingCharacterId = null; x.pendingLook = null; });
      // Сначала статус, потом уборка (владелец 2026-12-06): в группе текстовый экран сам становится статусом «Убираю
      // переписку…» и исчезает, когда переписка уехала; экран с картинкой и личный чат — просто убрать.
      let status = null;
      if (id) {
        dropFromTrail(c.sid, [id]);
        if (isBound(c.chatId) && c.msg.text) {
          status = adoptStatus(c.ctx.api, c.chatId, id, tr({ ru: '🧹 Убираю в «Корзину»…', en: '🧹 Moving to “Trash”…' }),
            { threadId: c.msg.is_topic_message ? c.msg.message_thread_id : null });
        } else await c.ctx.api.deleteMessage(c.chatId, id).catch(() => {});
      }
      return finishLater(c.ctx.api, c.sid, { status });
    },
    async select(c) {
      const upd = store.update(c.sid, (x) => { x.step = x.swaps.length ? 'select' : 'choose'; });
      await c.ok();
      return upd.swaps.length ? showSelection(c.ctx.api, c.chatId, upd, c.msg) : c.show(views.analysis(upd));
    },
    async done(c) {
      if (!c.s.swaps.length) return c.alert(tr({ ru: 'Сначала выберите персонажа.', en: 'Pick a character first.' }));
      store.update(c.sid, (x) => { x.step = 'prompting'; });
      await c.ok();
      // Экран замен — картинка: статус промпта (текст) встаёт новым сообщением, картинка убирается.
      const statusId = c.msg?.text ? c.msg.message_id : await c.replace({ text: tr({ ru: '✍️ Пишу промпт — около минуты…', en: '✍️ Writing the prompt — about a minute…' }), noHome: true });
      return later(() => run.buildPrompt(c.ctx.api, c.sid, statusId));
    },
    async menu(c) {
      if (!c.s.prompt) return c.alert(tr({ ru: 'Промпта ещё нет — нажмите «Написать промпт» под заменами.', en: 'There is no prompt yet — tap “Write the prompt” under the swaps.' }));
      if (c.s.job) return c.alert(tr({ ru: 'Идёт генерация — дождитесь результата.', en: 'A generation is running — wait for the result.' }));
      const upd = store.update(c.sid, (x) => { x.step = 'menu'; });
      await c.ok();
      return c.show(views.menu(upd));
    },
    async fullprompt(c) { await c.ok(); return sendLong(c.ctx, c.s.prompt?.text || '—'); },
    async rewrite(c) { await c.ok(); return later(() => run.buildPrompt(c.ctx.api, c.sid, c.msg.message_id, { mode: c.s.prompt?.mode })); },
    async edit(c) {
      const upd = store.update(c.sid, (x) => { x.step = 'edit_prompt'; });
      await c.ok();
      return c.show(views.askOwnPrompt(upd));
    },
    async model(c) {
      const m = sd.swapModel(c.arg);
      if (!m) return c.ok(); // модели нет в замене (кнопка старого экрана)
      await c.ok();
      const needMode = m.edit ? 'edit' : 'reference';
      if (c.s.prompt.mode !== needMode && !c.s.prompt.edited) return later(() => run.buildPrompt(c.ctx.api, c.sid, c.msg.message_id, { mode: needMode, confirmKey: c.arg }));
      const upd = store.update(c.sid, (x) => { x.step = 'confirm'; });
      return c.show(views.confirm(upd, c.arg, await balanceUsd()));
    },
    async go(c) {
      if (!sd.swapModel(c.arg)) return c.ok();
      if (!c.s.prompt) return c.alert(tr({ ru: 'Промпта нет — нажмите «Написать промпт» под заменами.', en: 'There is no prompt — tap “Write the prompt” under the swaps.' }));
      store.update(c.sid, (x) => { x.job = { model: c.arg, messageId: c.msg.message_id, createdAt: Date.now() }; x.step = 'generating'; });
      await c.ok(tr({ ru: 'Запускаю', en: 'Starting' }));
      await edit(c.ctx.api, c.chatId, c.msg.message_id, tr({ ru: '🚀 Создаю задачу…', en: '🚀 Creating the task…' }));
      return later(() => run.runGeneration(c.ctx.api, c.sid));
    },
    async reanalyze(c) {
      if (!c.s.reel) return c.alert(tr({ ru: 'Видео не подготовлено — пришлите ссылку заново.', en: 'The video was not prepared — send the link again.' }));
      if (run.isAnalyzing(c.sid)) return c.alert(tr({ ru: 'Уже смотрю это видео — подождите около минуты.', en: 'I am already watching this video — wait about a minute.' }));
      store.update(c.sid, (x) => { x.step = 'analyzing'; });
      await c.ok(tr({ ru: 'Смотрю ещё раз', en: 'Watching again' }));
      // Под сообщением о неудаче — статус встаёт на его место.
      const statusId = await c.replace({ text: views.STEPS.analyze, noHome: true });
      return later(() => run.analyze(c.ctx.api, c.sid, statusId));
    },
    // ── замена в самом рилсе «Входящих видео» (2026-12-08) ──
    /** Модель нажата: промпт пишется сам, сразу генерация (шаги — в рилсе). */
    async rgo(c) {
      const s = store.load(c.sid);
      if (!frame.choosing(s) || !sd.swapModel(c.arg)) return c.ok();
      if (!options(s.reel.duration).some((o) => o.key === c.arg && o.available)) return c.ok();
      if (!s.swaps.length) return c.alert(tr({ ru: 'Сначала выберите персонажа.', en: 'Pick a character first.' }));
      const short = await shortOfMoney(s, c.arg);
      if (short) return c.alert(short);
      if (!frame.choosing(store.load(c.sid))) return c.ok(); // пока узнавали баланс, нажали ещё раз
      store.update(c.sid, (x) => { x.step = 'prompting'; x.prompt = null; x.frame.model = c.arg; });
      await c.ok(tr({ ru: 'Запускаю', en: 'Starting' }));
      return later(() => run.frameGo(c.ctx.api, c.sid, c.arg));
    },
    /** «Ещё раз» под неудачей в рилсе: не посмотрели видео — снова разбор; иначе — та же модель (промпт, если он есть, тот же). */
    async rretry(c) {
      const s = store.load(c.sid);
      if (!frame.choosing(s)) return c.ok();
      if (!s.analysis) {
        if (run.isAnalyzing(c.sid)) return c.ok();
        store.update(c.sid, (x) => { x.next = { fresh: true }; x.step = 'analyzing'; });
        await c.ok();
        return later(() => run.analyze(c.ctx.api, c.sid, null));
      }
      const key = s.frame.model;
      if (!key || !s.swaps.length) { await c.ok(); return run.showWho(c.ctx.api, c.sid); }
      const short = await shortOfMoney(s, key);
      if (short) return c.alert(short);
      if (!frame.choosing(store.load(c.sid))) return c.ok();
      store.update(c.sid, (x) => { x.step = 'prompting'; });
      await c.ok(tr({ ru: 'Запускаю ещё раз', en: 'Starting again' }));
      return later(() => run.frameGo(c.ctx.api, c.sid, key));
    },
    /** «Назад» под неудачей в рилсе — к экрану замены (или к выбору человека). */
    async rback(c) {
      const s = store.load(c.sid);
      if (!frame.choosing(s)) return c.ok();
      await c.ok();
      if (!s.swaps.length) return run.showWho(c.ctx.api, c.sid);
      return showSelection(c.ctx.api, c.chatId, store.update(c.sid, (x) => { x.step = 'select'; x.pendingCharacterId = null; }), null);
    },
    /** «Назад» с портрета персонажа в рилсе — к экрану замены, если замены уже есть, иначе к выбору человека. */
    async rwho(c) {
      const s = store.load(c.sid);
      if (!frame.choosing(s)) return c.ok();
      await c.ok();
      if (s.swaps.length) return showSelection(c.ctx.api, c.chatId, store.update(c.sid, (x) => { x.step = 'select'; x.pendingCharacterId = null; }), null);
      const upd = store.update(c.sid, (x) => { x.pendingCharacterId = null; x.step = 'choose'; });
      return frame.show(c.ctx.api, c.sid, 'pick', views.frameWho(upd));
    },
    /**
     * «Ещё раз» под готовым видео из рилса: та же модель, те же замены и промпт — новая генерация (платная). Заглушка и
     * шаги — в сообщении с готовым, новый вариант встанет на его место, прежний — в «Корзину» с «Сохранить».
     */
    async ragain(c) {
      const s = store.load(c.sid);
      const r = (s.results || []).find((x) => x.n === Number(c.arg));
      if (!r) return c.alert(tr({ ru: 'Это видео не найдено.', en: 'This video was not found.' }));
      if (!frame.holds(s)) return c.alert(tr({ ru: 'Эта замена закрыта — начните новую: «Новая замена» под рилсом.', en: 'This swap is closed — start a new one: “New swap” under the reel.' }));
      if (frame.busy(s)) return c.alert(tr({ ru: 'По этому рилсу уже идёт генерация — дождитесь результата.', en: 'This reel is already being generated — wait for the result.' }));
      const short = await shortOfMoney(s, r.model);
      if (short) return c.alert(short);
      const now = store.load(c.sid);
      if (!frame.holds(now) || frame.busy(now)) return c.ok();
      store.update(c.sid, (x) => {
        x.job = { model: r.model, messageId: x.frame.msgId, createdAt: Date.now(), frame: true, ...(r.swaps ? { swaps: r.swaps } : {}), ...(r.prompt ? { prompt: r.prompt } : {}) };
        x.step = 'generating';
      });
      frame.redoBegin(c.sid, c.msg);
      await c.ok(tr({ ru: 'Запускаю ещё раз', en: 'Starting again' }));
      void frame.working(c.ctx.api, c.sid, `${views.frameHead(now)}\n${tr({ ru: '🚀 Создаю задачу…', en: '🚀 Creating the task…' })}`);
      return later(() => run.runGeneration(c.ctx.api, c.sid));
    },
    async desc(c) { await c.ok(); return sendLong(c.ctx, c.s.analysis?.description_full || '—'); },
    fresh: freshSwap,
    async new(c) { await c.ok(); return menuNew(c.ctx); },

    /** «Забрать видео ещё раз»: видео готово на kie.ai, но до бота не дошло — та же задача, без новой оплаты. */
    async refetch(c) {
      const u = c.s.unfetched;
      if (!u?.taskId) return c.alert(tr({ ru: 'Это видео уже забрано (или задача не сохранилась).', en: 'This video has already been fetched (or the task was not saved).' }));
      if (c.s.job) return c.alert(tr({ ru: 'Идёт генерация — дождитесь результата.', en: 'A generation is running — wait for the result.' }));
      // Неудача показана в самом рилсе: забираем туда же.
      if (frame.holds(c.s)) {
        if (!frame.choosing(c.s)) return c.ok();
        await c.ok();
        const upd = store.update(c.sid, (x) => { x.job = { ...x.unfetched, messageId: x.frame.msgId, frame: true }; x.unfetched = null; x.step = 'generating'; });
        void frame.working(c.ctx.api, c.sid, `${views.frameHead(upd)}\n${tr({ ru: '⬇️ Забираю видео с kie.ai ещё раз…', en: '⬇️ Fetching the video from kie.ai again…' })}`);
        return later(() => run.runGeneration(c.ctx.api, c.sid));
      }
      await c.ok();
      const statusId = await c.show({ text: tr({ ru: '⬇️ Забираю видео с kie.ai ещё раз…', en: '⬇️ Fetching the video from kie.ai again…' }), noHome: true });
      store.update(c.sid, (x) => { x.job = { ...x.unfetched, messageId: statusId }; x.unfetched = null; x.step = 'generating'; });
      return later(() => run.runGeneration(c.ctx.api, c.sid));
    },
    /** «Скачать заново» — ссылка на рилс, который уже есть: всё равно новый рилс (статус — на месте этого сообщения). */
    async redl(c) {
      const url = c.s.srcUrl || c.s.reel?.source?.url;
      if (!url) return c.alert(tr({ ru: 'Ссылка этого рилса не сохранилась — пришлите её ещё раз.', en: "This reel's link was not saved — send it again." }));
      await c.ok();
      return startReel(c.ctx, { url, force: true }, c.msg?.text ? c.msg : null);
    },
  },

  /** Свой текст промпта вместо написанного агентом. */
  async onText(ctx, s, text) {
    if (s.step !== 'edit_prompt') return false;
    const upd = store.update(s.id, (x) => { x.prompt.text = text.slice(0, 20000); x.prompt.edited = true; x.step = 'menu'; });
    await reply(ctx, views.menu(upd));
    return true;
  },

  /** Фото нового персонажа для замены (кнопка «Новое фото» или пустая база) — одно фото. */
  async onPhotos(ctx, s, photos) {
    if (s.step !== 'await_photo' || !s.pendingCharacterId) return false;
    const chatId = ctx.chat.id;
    store.update(s.id, (x) => { x.step = 'creating_char'; });
    const msg = await ctx.reply(tr({ ru: '⬇️ Получаю фото…', en: '⬇️ Getting the photo…' }));
    later(async () => {
      try {
        const { c } = await createCharacterFromTelegram(ctx.api, photos[0].fileId, sessionDir('reel', s.id), chatId, msg.message_id);
        const v1 = c.variants[0];
        const upd = store.update(s.id, (x) => applySwapNew(x, c, v1));
        await showSelection(ctx.api, chatId, upd, msg.message_id);
      } catch (e) {
        console.error('[newchar]', e);
        store.update(s.id, (x) => { x.step = 'await_photo'; });
        await notifyFail(ctx.api, chatId, msg.message_id, {
          text: tr({
            ru: `✗ <b>Не удалось создать персонажа</b>\n${esc(e.message)}\n\nПришлите фото ещё раз.`,
            en: `✗ <b>Couldn't create the character</b>\n${esc(e.message)}\n\nPlease send the photo again.`,
          }),
          kb: new InlineKeyboard().text(tr({ ru: 'Отмена', en: 'Cancel' }), `unpick:${s.id}`),
        });
      }
    });
    return true;
  },

  resume: run.resume,
};

const applySwapNew = (x, c, v1) => run.applySwap(x, { charId: c.id, vid: v1.vid, photoKey: v1.sheetKey, imageKeys: chars.lookImageKeys(v1), name: c.name, variantTitle: v1.title });
