// Раздел «Рилсы» — долгие шаги: подготовка рилса, разбор (только когда начинают замену — этап И, 2026-12-07), промпт,
// генерация. Запускаются без await из обработчиков,
// чтобы бот не «зависал» на минуту и принимал нажатия кнопок. Всё состояние — в сессии на диске,
// поэтому генерация переживает перезапуск бота. Файлы рилса — tmp/reels/<сессия>/.
import fs from 'node:fs';
import path from 'node:path';
import * as store from '../../core/store.js';
import * as files from '../../core/files.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { prepareReel } from '../../prepare/index.js';
import { muxAudio } from '../../prepare/media.js';
import { analyzeVideo } from '../../kie/gemini.js';
import { writePrompt } from '../../kie/prompter.js';
import * as sd from '../../kie/seedance.js';
import { sendFile, editMedia, available } from '../../bot/media.js';
import * as frame from '../../bot/frame.js';
import { showChars } from '../characters/picker.js';
import { addHd } from '../hd/views.js';
import { publishReel, refreshReelCaption, linkTo, isBound } from '../../bot/group.js';
import { withDecision, asked, inTask, dropFromTrail, addTrail } from '../../bot/tasks.js';
import { HTML, TG_UPLOAD_LIMIT, edit, textInPlace, downloadTelegramFile, balanceUsd } from '../../bot/helpers.js';
import { live, typingOff } from '../../bot/live.js';
import { blocked } from '../../kie/client.js';
import { vanish } from '../../bot/status.js';
import { notifyFail, noticeLongWait, WAIT_LIMIT_MS } from '../../bot/notify.js';
import { esc, short } from '../../bot/ui.js';
import { recommend } from './pricing.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

// Файлы задачи в R2 (запасной путь) живут, пока бот ждёт задачу, — потом удаляются в любом случае.
const R2_HOLD_MS = WAIT_LIMIT_MS + 30 * 60_000;

/**
 * Записать замену для персонажа рилса, которого сейчас выбирают (x.pendingCharacterId): образ из базы или только что
 * созданный персонаж. Повторный выбор того же персонажа рилса заменяет прежний выбор. Меняет x (внутри store.update).
 */
export function applySwap(x, { charId, vid, photoKey, imageKeys, name, variantTitle }) {
  // imageKeys — картинки образа по порядку (лист v3: портреты и в рост); у старых листов и фото — одна photoKey.
  const w = { characterId: x.pendingCharacterId, charId, vid, photoKey, imageKeys: imageKeys || [photoKey], name, variantTitle };
  const prev = x.swaps.find((y) => y.characterId === w.characterId);
  if (prev) Object.assign(prev, w); else x.swaps.push({ ...w, outfit: 'video' });
  x.activeSwap = w.characterId; // ◀ ▶ и галочка одежды на экране замен — для этой замены
  x.pendingCharacterId = null;
  x.step = 'select';
}

// Одна и та же ссылка пишется по-разному (?igsh=…, www, /reels/ вместо /reel/) — сравниваем без хвостов и по id ролика.
const normUrl = (u) => {
  try { const x = new URL(u); return `${x.hostname.replace(/^(www|m)\./, '')}${x.pathname.replace(/\/+$/, '')}`.toLowerCase(); } catch { return String(u).toLowerCase(); }
};
const idInUrl = (u) => String(u).match(/(?:\/reels?\/|\/p\/|\/tv\/|\/shorts\/|\/video\/|[?&]v=|youtu\.be\/)([\w-]{5,})/)?.[1] || null;

/**
 * Рилс по этой ссылке, который уже скачан (есть видео; разобран он или ещё нет — не важно: разбор идёт при первой
 * замене), — чтобы не скачивать заново, а сразу предложить новую замену. Нет такого — null.
 */
export function findSameReel(chatId, url) {
  const key = normUrl(url);
  const id = idInUrl(url);
  return store.recentReels(chatId, 1000).find((s) => s.reel
    && available(path.join(sessionDir('reel', s.id), 'ref.mp4'))
    && ((s.srcUrl && normUrl(s.srcUrl) === key) || (s.reel.source?.url && normUrl(s.reel.source.url) === key)
      || (id && s.reel.source?.id === id))) || null;
}

/**
 * Видео рилса (ref.mp4) на диске и ссылка на него для модели. С диска его убирает уборка через час (src/core/cleanup.js):
 * тогда — из Telegram (рилс во «Входящие видео» или в чате), нет и там — заново по ссылке на пост (Apify ≈ $0.003) или из
 * присланного файла. Склейке звука после генерации файл тоже нужен на диске — поэтому не только ссылка.
 */
async function reelReady(s) {
  const dir = sessionDir('reel', s.id);
  try {
    await files.ensureLocal(path.join(dir, 'ref.mp4'));
  } catch {
    const url = s.srcUrl || s.reel?.source?.url;
    const upload = ['.mp4', '.mov', '.webm', '.mkv', '.bin'].map((x) => path.join(dir, `upload${x}`)).find((f) => available(f));
    if (!url && !upload) throw new Error(tr({ ru: 'видео рилса уже нет у бота — пришлите рилс ещё раз', en: 'the reel video is no longer with the bot — please send the reel again' }));
    console.log(`[reel] ${s.id}: видео нет ни на диске, ни в Telegram — готовлю заново ${url ? 'по ссылке' : 'из присланного файла'}`);
    await prepareReel(url ? { url } : { file: await files.ensureLocal(upload) }, { id: s.id, dir });
  }
  return files.link(s.reel.r2Key);
}

/**
 * Ссылка или файл → подготовка → сразу во «Входящие видео» и «Рилс сохранён» (решение владельца 2026-11-27: замену сразу не
 * предлагаем — она под рилсом во «Входящие видео» → «Новая замена»). Видео при скачивании никто не смотрит (владелец
 * 2026-12-07: «изначально только сохранение и данные о рилсе… разбор видео агентом, только когда пользователь решил
 * сделать замену») — разбор запускают «Новая замена» и «Видеостудия» (analyze ниже). `messageId` — сообщение со статусом.
 */
export async function prepareAndSave(api, sessionId, src, messageId) {
  const s0 = store.load(sessionId);
  const dir = sessionDir('reel', sessionId);
  // step — живой статус шага (текст шага и «печатает…», src/bot/live.js); say — итог на месте статуса (останавливает статус).
  const step = (text) => live(api, s0.chatId, messageId, text);
  try {
    if (src.telegramFileId) {
      step(tr({ ru: '⬇️ Получаю видео…', en: '⬇️ Getting the video…' }));
      const { file } = await downloadTelegramFile(api, src.telegramFileId, path.join(dir, 'upload'), '.mp4');
      src = { file };
    }
    const reel = await prepareReel(src, { id: sessionId, dir, onStep: (st) => step(views.STEPS[st]) });
    store.update(sessionId, (s) => {
      s.reel = { id: reel.id, duration: reel.duration, width: reel.width, height: reel.height, hasAudio: reel.hasAudio, r2Key: reel.r2Key, source: reel.source };
      s.step = 'ready';
    });
  } catch (e) {
    console.error('[prepare]', e);
    store.update(sessionId, (s) => { s.step = 'error'; s.error = e.message; });
    return failDownload(api, sessionId, messageId, e, 'рилс');
  }
  return saveReel(api, sessionId, messageId);
}

/**
 * Скачанный рилс — сразу во «Входящие видео» группы (с данными источника: автор, длина, подпись, ссылка), без разбора.
 * Сообщение пользователя убирается: ссылка — всегда, видео файлом — когда рилс лёг в тему (иначе видео у человека
 * пропало бы из чата). Ссылка и видео для «Видеостудии» (s.look) остаются в переписке замены: уйдут в «Корзину» с ней
 * или по «Закрыть» (владелец 2026-12-05) — и сразу начинается замена этим образом (она и запустит разбор).
 */
export async function saveReel(api, sessionId, messageId) {
  const s = store.load(sessionId);
  if (isBound(s.chatId)) live(api, s.chatId, messageId, tr({ ru: '📤 Кладу во «Входящие видео»…', en: '📤 Putting it in “Inbox Videos”…' }));
  const rec = await publishReel(api, s);
  if (s.look) {
    const { lookIntoReel } = await import('../characters/lookreel.js'); // characters → reels: без круга при загрузке
    return lookIntoReel(api, s.chatId, sessionId, s.look, messageId);
  }
  if (s.srcUrl || rec) await dropLink(api, s);
  // Группа: рилс в теме «Входящие видео» — в General короткая заметка со ссылкой туда, через 10 секунд исчезает
  // (владелец 2026-12-06). Личный чат или выложить не вышло — экран «Рилс сохранён».
  const link = linkTo(s.chatId, rec);
  if (link) {
    const note = views.savedNote(link);
    await edit(api, s.chatId, messageId, note.text, note.kb);
    vanish(api, s.chatId, messageId, () => dropFromTrail(sessionId, [messageId]));
    return undefined;
  }
  const v = views.saved(s, null);
  return edit(api, s.chatId, messageId, v.text, v.kb);
}

/** Удалить сообщение пользователя со ссылкой или видео (s.srcMsgId) и забыть его в переписке задачи. */
export async function dropLink(api, s) {
  const id = s?.srcMsgId;
  if (!Number.isInteger(id)) return;
  await api.deleteMessage(s.chatId, id).catch(() => {});
  dropFromTrail(s.id, [id]);
  store.update(s.id, (x) => { delete x.srcMsgId; });
}

/**
 * Не скачалось (владелец 2026-12-04): вместо двух сообщений («✗ Не получилось — подробности ниже» + подробности) —
 * одно, новым сообщением (со звуком): почему, что сделать, кнопка «Открыть в Instagram». Статус и сообщение со
 * ссылкой — удалить. what — 'рилс' | 'пост'.
 */
export async function failDownload(api, sid, statusId, e, what = 'рилс') {
  const s = store.load(sid);
  if (!s) return null;
  if (statusId) {
    await api.deleteMessage(s.chatId, statusId).catch(() => {});
    dropFromTrail(sid, [statusId]);
  }
  await dropLink(api, s);
  const v = views.downloadFailed(e, what, s.srcUrl || null, { noKey: !!(await blocked()) });
  return api.sendMessage(s.chatId, v.text, { ...HTML, link_preview_options: { is_disabled: true }, reply_markup: v.kb })
    .catch((err) => console.warn('[tg] неудача скачивания:', err.description || err.message));
}

// Рилсы, которые сейчас смотрит модель: второе нажатие «Новой замены» не запускает второй разбор (и вторую оплату).
// В памяти: после перезапуска бота разбор можно начать заново.
const analyzing = new Set();
export const isAnalyzing = (sid) => analyzing.has(sid);

/** Посмотреть видео рилса лесенкой моделей → { analysis, model, usd }. */
async function watchReel(s0, onFallback) {
  const reel = { videoUrl: await reelReady(s0), file: path.join(sessionDir('reel', s0.id), 'ref.mp4') };
  try {
    return await analyzeVideo(reel, { onFallback });
  } catch (e) {
    // Модели не открыли видео по ссылке kie.ai — ещё раз той же лесенкой, ссылкой из R2 (владелец 2026-12-06).
    if (files.isR2Url(reel.videoUrl) || !files.linkFailed(e.message) || !files.retryViaR2({ code: e.code, message: e.message })) throw e;
    console.warn(`[analyze] ${s0.id}: видео по ссылке kie.ai не открылось — повторяю ссылкой R2`);
    try {
      return await analyzeVideo({ ...reel, videoUrl: await files.r2Link(s0.reel.r2Key) }, { onFallback });
    } finally { files.releaseR2([s0.reel.r2Key]); }
  }
}
// Бесплатные проверки подставляют свой «просмотр» (настоящий платный и ходит в сеть); без аргумента — настоящий.
let watch = watchReel;
export const useWatcher = (fn = null) => { watch = fn || watchReel; };
// Промпт замены — тоже подставной в проверках (настоящий ходит в сеть и платный): usePrompter(fn), без fn — настоящий.
let prompter = writePrompt;
export const usePrompter = (fn = null) => { prompter = fn || writePrompt; };

/**
 * Разбор рилса по лесенке моделей, которые смотрят видео, — один раз на рилс, в момент первой замены (этап И): его
 * запускают «Новая замена» под рилсом и «Видеостудия» образа, не скачивание. Зачем начали — в s.next: { look } —
 * замена этим образом, иначе — экран «Новая замена» («Кого заменить?»). После разбора подпись рилса во «Входящих видео»
 * дополняется описанием и людьми в кадре. Не вышло — кнопка «Повторить анализ» (s.next остаётся — продолжит то же).
 * `messageId` — сообщение со статусом: на его месте встаёт экран замены.
 */
export async function analyze(api, sessionId, messageId) {
  const s0 = store.load(sessionId);
  // Без сообщения статуса, а рилс — кадр задачи (замена в самом рилсе «Входящих видео», 2026-12-08): шаги — в нём.
  const inFrame = !messageId && frame.holds(s0);
  const step = (text) => (inFrame ? void frame.working(api, sessionId, `${views.frameHead(s0)}\n${text}`) : live(api, s0.chatId, messageId, text));
  analyzing.add(sessionId);
  try {
    step(views.STEPS.analyze);
    const r = await watch(s0, (from, to) => step(views.fallback(from, to, 'video')));
    const next = store.load(sessionId)?.next || {};
    const s = store.update(sessionId, (x) => {
      x.analysis = r.analysis; x.analysisModel = r.model; x.step = 'ready'; x.spent.analysis += r.usd;
      delete x.error; delete x.next; delete x.ask;
    });
    analyzing.delete(sessionId);
    // Рилс из прежних сборок мог не лечь в тему (разбор тогда шёл до выкладки) — кладём; лежит — второй раз не кладётся.
    await publishReel(api, s);
    await refreshReelCaption(api, s);
    // Разбор начала «Видеостудия» образа — сразу замена этим образом.
    if (next.look) {
      const { lookIntoReel } = await import('../characters/lookreel.js'); // characters → reels: без круга при загрузке
      return await lookIntoReel(api, s.chatId, sessionId, next.look, messageId);
    }
    if (inFrame) return await showWho(api, sessionId);
    // «Новая замена»: прежние замены и промпт черновика забываются, на месте статуса — «Кого заменить?».
    const upd = store.update(sessionId, (x) => { x.swaps = []; x.prompt = null; x.pendingCharacterId = null; x.pendingLook = null; x.step = 'choose'; });
    return await textInPlace(api, s.chatId, messageId, views.analysis(upd));
  } catch (e) {
    console.error('[analyze]', e.message);
    store.update(sessionId, (s) => { s.step = 'analyze_failed'; s.error = e.message; });
    if (inFrame) {
      return frame.fail(api, sessionId, `${views.frameHead(s0)}\n${tr({ ru: '✗ <b>Не получилось посмотреть видео</b>', en: "✗ <b>Couldn't watch the video</b>" })}\n`
        + `${esc(short(e.message, 300))}\n${tr({ ru: 'Нажмите «Ещё раз» через пару минут.', en: 'Tap “Redo” in a couple of minutes.' })}`);
    }
    return notifyFail(api, s0.chatId, messageId, views.analyzeFailed(s0, e));
  } finally {
    analyzing.delete(sessionId);
  }
}

/**
 * Пишет промпт и показывает меню моделей. `mode` — edit | reference (по умолчанию — по рекомендованной модели).
 * `confirmKey` — после промпта сразу показать подтверждение этой модели (промпт переписывали под её режим).
 */
export async function buildPrompt(api, sessionId, messageId, { mode, confirmKey } = {}) {
  let s = store.load(sessionId);
  const say = (text, kb) => edit(api, s.chatId, messageId, text, kb);
  try {
    live(api, s.chatId, messageId, tr({ ru: '✍️ Пишу промпт — около минуты…', en: '✍️ Writing the prompt — about a minute…' }));
    s = await writeSwapPrompt(sessionId, { mode, onFallback: (from, to) => live(api, s.chatId, messageId, views.fallback(from, to, 'prompt')) });
    s = store.update(sessionId, (x) => { x.step = confirmKey ? 'confirm' : 'menu'; });
    const v = confirmKey ? views.confirm(s, confirmKey, await balanceUsd()) : views.menu(s);
    await say(v.text, v.kb);
  } catch (e) {
    console.error('[prompt]', e);
    await notifyFail(api, s.chatId, messageId, {
      text: tr({
        ru: `✗ <b>Промпт не написался</b>\n${esc(e.message)}\n\nНажмите «Написать промпт» ещё раз или поменяйте замены.`,
        en: `✗ <b>The prompt wasn't written</b>\n${esc(e.message)}\n\nTap “Write the prompt” again or change the swaps.`,
      }),
      kb: views.selection(s).kb,
    });
  }
}

/**
 * Промпт замены — в сессию (x.prompt), без показа. mode — edit | reference (по умолчанию — по рекомендованной модели).
 * Возвращает свежую сессию; не вышло — бросает ошибку.
 */
async function writeSwapPrompt(sessionId, { mode, onFallback } = {}) {
  let s = store.load(sessionId);
  // Старые сессии помнят режим edit, а моделей с правкой с 2026-11-28 нет — тогда пишем reference.
  const anyEdit = Object.values(sd.MODELS).some((m) => m.edit);
  const editMode = anyEdit && (mode ? mode === 'edit' : sd.MODELS[recommend(s.analysis, s.swaps.length).key].edit);
  // Картинки замен — по текущим листам образов (образ могли перерисовать в листы v3): промпт и генерация берут одни и те же.
  s = store.update(sessionId, (x) => {
    for (const w of x.swaps) {
      const cv = w.charId ? chars.variant(w.charId, w.vid) : null;
      if (cv) { w.photoKey = cv.variant.sheetKey; w.imageKeys = chars.lookImageKeys(cv.variant); }
    }
  });
  const p = await prompter({
    analysis: s.analysis,
    duration: s.reel.duration,
    swaps: await Promise.all(s.swaps.map(async (w) => {
      const cv = w.charId ? chars.variant(w.charId, w.vid) : null;
      return {
        characterId: w.characterId, outfit: w.outfit, imageUrls: await files.links(w.imageKeys || [w.photoKey]),
        identityText: cv ? chars.lookIdentity(cv) : 'the person exactly as on the reference image',
        outfitText: cv?.variant.outfitText || '', name: cv?.character.name,
        sheet: cv ? chars.lookKind(cv.variant) : 'photo',
        tattoos: cv ? chars.lookTattoos(cv) : '',
      };
    })),
    editMode, onFallback,
  });
  return store.update(sessionId, (x) => {
    x.prompt = { text: p.prompt, notes: p.notes, mode: editMode ? 'edit' : 'reference', edited: false, model: p.model };
    x.spent.prompt += p.usd;
  });
}

// ── замена в самом рилсе «Входящих видео» (владелец 2026-12-08; кадр — src/bot/frame.js) ─────────────────────

/** Кадр рилса: кого заменить. Человек в кадре один — сразу его портреты (выбирать не из кого). */
export async function showWho(api, sessionId) {
  const s = store.update(sessionId, (x) => { x.swaps = []; x.prompt = null; x.pendingCharacterId = null; x.pendingLook = null; x.step = 'choose'; });
  const people = s.analysis?.characters || [];
  if (people.length !== 1) return frame.show(api, sessionId, 'pick', views.frameWho(s));
  const upd = store.update(sessionId, (x) => { x.pendingCharacterId = people[0].id; x.step = 'pick_char'; });
  typingOff(`frame:${sessionId}`);
  frame.touch(sessionId);
  return showChars(api, s.chatId, upd, 'swap', 0, s.frame.msgId);
}

/**
 * Модель нажата на экране замены в рилсе: промпт пишется сам (не показываем — владелец 2026-12-08) и сразу генерация.
 * Промпт уже есть (не вышла генерация, «Ещё раз») — второй раз не пишется.
 */
export async function frameGo(api, sessionId, key) {
  const head = () => views.frameHead(store.load(sessionId) || {});
  const step = (t) => void frame.working(api, sessionId, `${head()}\n${t}`);
  if (!store.load(sessionId)?.prompt) {
    try {
      step(tr({ ru: '✍️ Пишу промпт — около минуты…', en: '✍️ Writing the prompt — about a minute…' }));
      await writeSwapPrompt(sessionId, { mode: sd.MODELS[key]?.edit ? 'edit' : 'reference', onFallback: (from, to) => step(views.fallback(from, to, 'prompt')) });
    } catch (e) {
      console.error('[prompt]', e);
      store.update(sessionId, (x) => { x.step = 'select'; });
      return frame.fail(api, sessionId, `${head()}\n${tr({ ru: '✗ <b>Промпт не написался</b>', en: "✗ <b>The prompt wasn't written</b>" })}\n${esc(short(e.message, 300))}`);
    }
  }
  store.update(sessionId, (x) => { x.job = { model: key, messageId: x.frame.msgId, createdAt: Date.now(), frame: true }; x.step = 'generating'; });
  step(tr({ ru: '🚀 Создаю задачу…', en: '🚀 Creating the task…' }));
  return runGeneration(api, sessionId);
}

/**
 * Генерация: создаёт задачу (если ещё нет), ждёт, присылает видео. Безопасно вызывать после перезапуска.
 * Оповещения (решение владельца 2026-11-27): неудача — новым сообщением со звуком (что не вышло, списаны ли деньги);
 * kie.ai держит задачу дольше 30 минут — сообщение, что ждём дальше; через 6 часов бот перестаёт ждать.
 * Видео готово, но до бота не дошло (скачивание, звук, R2) — задача остаётся в сессии (unfetched),
 * «Забрать видео ещё раз» берёт его с kie.ai заново, без новой оплаты.
 */
export async function runGeneration(api, sessionId) {
  let s = store.load(sessionId);
  const { chatId } = s;
  const statusId = s.job.messageId;
  // Замена в самом рилсе «Входящих видео» (2026-12-08): шаги — в рилсе, неудача — в нём же с «Ещё раз», готовое —
  // ответом на рилс с «Сохранить», «Отменить», «Ещё раз», «1080p».
  const inFrame = !!s.job.frame && frame.holds(s);
  const say = (text, kb) => edit(api, chatId, statusId, text, kb);
  const fail = (why, opts = {}) => (inFrame
    ? frame.fail(api, sessionId, `${views.frameHead(store.load(sessionId) || s)}\n${views.frameFailed(s, why, opts.paid)}`)
    : notifyFail(api, chatId, statusId, views.failed(store.load(sessionId) || s, why, opts)));
  const stop = (extra = {}) => store.update(sessionId, (x) => { x.job = null; x.step = inFrame ? 'select' : 'menu'; Object.assign(x, extra); });
  // Запасной путь (владелец 2026-12-06: «сделай сразу с фолбеком r2 мой»): Seedance не взял видео или листы по ссылке
  // kie.ai — та же задача ещё раз ссылками из R2. Ключи файлов в R2 — в s.job.r2Keys: после задачи транзит удаляется
  // (и после перезапуска бота тоже); s.job.viaR2 — второй раз не повторяем.
  const release = () => files.releaseR2(store.load(sessionId)?.job?.r2Keys || []);
  const start = async (viaR2) => {
    const cur = store.load(sessionId);
    const keys = (cur.job.swaps || cur.swaps).flatMap((w) => w.imageKeys || [w.photoKey]);
    const kieVideo = await reelReady(cur); // видео на диске (склейке звука нужен файл) и ссылка kie.ai
    if (viaR2) store.update(sessionId, (x) => { x.job.viaR2 = true; x.job.r2Keys = [x.reel.r2Key, ...keys]; });
    const taskId = await sd.generate(cur.job.model, {
      prompt: cur.job.prompt?.text || cur.prompt.text,
      videoUrl: viaR2 ? await files.r2Link(cur.reel.r2Key, R2_HOLD_MS) : kieVideo,
      imageUrls: viaR2 ? await files.r2Links(keys, R2_HOLD_MS) : await files.links(keys),
      inputSeconds: cur.reel.duration,
    });
    // Снимок замен и промпта — у задачи: готовое видео запишет именно их, даже если черновик потом поменяют.
    s = store.update(sessionId, (x) => {
      x.job.taskId = taskId;
      if (!viaR2 || !x.job.startedAt) x.job.startedAt = Date.now(); // повтор через R2 — таймер идёт от первой задачи
      x.job.swaps ||= x.swaps.map((w) => ({ ...w, label: views.charById(x, w.characterId)?.label }));
      if (x.job.prompt === undefined) x.job.prompt = x.prompt ? { ...x.prompt } : null;
    });
  };
  const notAccepted = (e) => {
    console.error('[generate] задача не создана:', e.message);
    release();
    stop();
    return fail(tr({ ru: `kie.ai не принял задачу: ${e.message}`, en: `kie.ai didn't accept the task: ${e.message}` }), { paid: 0 });
  };
  // Живой статус: текст шага и «печатает…» от отправки задачи; опрос kie.ai только меняет строку состояния (src/bot/live.js).
  let shown = null; // в кадре — только когда шаг сменился: правок в группе мало
  const status = (st) => {
    if (!inFrame) return live(api, chatId, statusId, views.status(s, st, { time: false }), { startedAt: s.job.startedAt });
    const text = views.frameStatus(s, st);
    if (text !== shown) { shown = text; void frame.working(api, sessionId, text); }
    return undefined;
  };
  const waitTask = async () => {
    status('waiting');
    return sd.wait(s.job.taskId, {
      every: 12000, timeout: WAIT_LIMIT_MS,
      onPoll: (st) => { status(st); void noticeLongWait(api, sessionId, tr({ ru: 'Замена в рилсе', en: 'Reel swap' })); },
    });
  };
  const viaR2Again = async (why) => {
    console.warn(`[generate] ${sessionId}: ${why} — повторяю ссылками R2`);
    store.update(sessionId, (x) => { x.job.taskId = null; });
    await start(true);
  };

  if (!s.job.taskId) {
    try {
      await start(false);
    } catch (e) {
      if (!files.retryViaR2({ viaR2: s.job.viaR2, code: e.code, message: e.message })) return notAccepted(e);
      try { await viaR2Again(`kie.ai не принял задачу (${e.message})`); } catch (e2) { return notAccepted(e2); }
    }
  }

  let res;
  try {
    res = await waitTask();
    if (res.state !== 'success' && files.retryViaR2({ viaR2: s.job.viaR2, credits: res.credits, message: `${res.failMsg || ''} ${res.failCode || ''}` })) {
      try { await viaR2Again(`Seedance: ${res.failMsg || res.failCode || 'отказ'}`); } catch (e2) { return notAccepted(e2); }
      res = await waitTask();
    }
  } catch (e) {
    console.error('[generate] не дождались:', e.message);
    release();
    stop();
    return fail(tr({ ru: `kie.ai не отдал видео за ${Math.round(WAIT_LIMIT_MS / 3600000)} ч — бот перестал ждать.`, en: `kie.ai didn't return the video within ${Math.round(WAIT_LIMIT_MS / 3600000)} h — the bot stopped waiting.` }), { paid: null });
  }
  release();
  if (res.state !== 'success') {
    stop();
    return fail(`Seedance: ${res.failMsg || tr({ ru: 'без объяснения причины', en: 'no reason given' })}${res.failCode ? tr({ ru: ` (код ${res.failCode})`, en: ` (code ${res.failCode})` }) : ''}`, { paid: res.usd });
  }

  // Результат: скачать, наложить исходный звук, положить в R2 и в «Готовые».
  let result;
  let body;
  try {
    const n = s.results.length + 1;
    const dir = sessionDir('reel', sessionId);
    const raw = path.join(dir, `gen-${n}-${s.job.model}-raw.mp4`);
    const out = path.join(dir, `gen-${n}-${s.job.model}.mp4`);
    const got = await fetch(res.urls[0]);
    if (!got.ok) throw new Error(tr({ ru: `не удалось скачать результат: HTTP ${got.status}`, en: `couldn't download the result: HTTP ${got.status}` }));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(raw, Buffer.from(await got.arrayBuffer()));
    await muxAudio(raw, path.join(dir, 'ref.mp4'), out, s.reel.hasAudio);
    const r2Key = `reels/${sessionId}/gen-${n}-${s.job.model}.mp4`;
    body = fs.readFileSync(out);
    files.keep(r2Key, out); // ссылка kie.ai — только для 1080p

    // У каждого готового видео — снимок его замен и промпта: по нему подпись и имя файла — кого на кого заменили,
    // даже если потом по рилсу делали другие замены.
    // Снимок берётся у задачи (сделан при запуске); у задач до 2026-11-27 его нет — тогда текущие замены.
    const swaps = s.job.swaps || s.swaps.map((w) => ({ ...w, label: views.charById(s, w.characterId)?.label }));
    result = {
      n, model: s.job.model, taskId: s.job.taskId, usd: res.usd, seconds: res.seconds, file: out, r2Key, at: new Date().toISOString(),
      swaps, prompt: s.job.prompt || (s.prompt ? { ...s.prompt } : null), ...(s.job.viaR2 ? { viaR2: true } : {}),
    };
    s = store.update(sessionId, (x) => { x.results.push(result); x.spent.generation += res.usd; x.job = null; x.unfetched = null; x.step = 'result'; });
  } catch (e) {
    console.error('[generate] результат не забран:', e);
    const job = store.load(sessionId)?.job;
    stop({ unfetched: job ? { ...job, longNotified: true } : null });
    return fail(tr({ ru: `Видео готово, но до бота не дошло: ${e.message}`, en: `The video is ready, but it didn't reach the bot: ${e.message}` }), { paid: res.usd, retry: true });
  }

  // Прислать — ответом на статус этого рилса: когда в чате несколько рилсов, видно, к какому пришло видео.
  // Файлом, не видео (решение владельца 2026-11-28): сохраняется как есть, с понятным именем.
  if (inFrame) {
    try {
      await sendFrameResult(api, store.load(sessionId), result, body.length);
    } catch (e) {
      console.error('[generate] не отправлено:', e);
      return fail(tr({ ru: `Видео готово и сохранено у бота, но Telegram его не принял: ${e.description || e.message}`, en: `The video is ready and saved by the bot, but Telegram didn't accept it: ${e.description || e.message}` }),
        { paid: res.usd, saved: true });
    }
    return frame.settle(api, sessionId); // готовое на месте рилса — рилс не трогается; ответом (больше 50 МБ) — «результат ниже»
  }
  try {
    const v = views.result(s, result);
    await say(`${tr({ ru: `✅ Готово за ${res.seconds} с — файл ниже.`, en: `✅ Done in ${res.seconds} s — the file is below.` })}\n${views.reelTag(s)}`);
    // «Сохранить» — в «Готовые видео» группы (со ссылкой на рилс во «Входящих видео»), «Не нужно» — в «Корзину» (src/bot/tasks.js).
    const kb = withDecision(v.kb, s.id, `v${result.n}`);
    const opts = { ...HTML, reply_markup: kb, reply_parameters: { message_id: statusId, allow_sending_without_reply: true } };
    const sent = body.length <= TG_UPLOAD_LIMIT
      ? await sendFile(api, chatId, result.file, { filename: views.resultFileName(s, result), caption: v.caption, kb, replyTo: statusId })
      : await api.sendMessage(chatId, `${v.caption}\n\n${tr({ ru: 'Файл больше 50 МБ', en: 'The file is over 50 MB' })} — ${await files.longLinkHtml(result.r2Key)}`, opts);
    asked(s.id, `v${result.n}`, sent);
  } catch (e) {
    console.error('[generate] не отправлено:', e);
    return fail(tr({ ru: `Видео готово и сохранено у бота, но Telegram его не принял: ${e.description || e.message}`, en: `The video is ready and saved by the bot, but Telegram didn't accept it: ${e.description || e.message}` }),
      { paid: res.usd, saved: true });
  }
}

/**
 * Готовое по кадру рилса — видео НА МЕСТЕ самого рилса (владелец 2026-12-08: «готовое видео приходило так же вместо
 * референса»; «Ещё раз» — на месте прежнего варианта, прежний — в «Корзину»): «Сохранить», «Отменить», «Ещё раз» и
 * «1080p» с ценой (пока можно — час). Встать на место не вышло или файл больше 50 МБ — ответом на рилс, как раньше.
 */
export async function sendFrameResult(api, s, result, size) {
  const v = views.result(s, result);
  const ref = `v${result.n}`;
  const kb = addHd(frame.resultKb(s, ref, `ragain:${s.id}:${result.n}`), s.id, result, s.reel?.duration);
  const filename = views.resultFileName(s, result);
  const fits = size <= TG_UPLOAD_LIMIT;
  const asVideo = { type: 'video', file: result.file, filename, caption: v.caption, extra: { supports_streaming: true } };
  if (fits && s.redo) {
    const at = await frame.redoPlace(api, s.id, (msgId) => editMedia(api, s.chatId, msgId, asVideo, kb));
    if (at) {
      if (at === s.frame.msgId) frame.markResult(s.id, ref, v.caption, kb);
      asked(s.id, ref, { message_id: at });
      return;
    }
  } else if (s.redo) await frame.redoBack(api, s.id);
  if (fits && await frame.placeResult(api, s.id, ref, { file: result.file, filename, caption: v.caption, kb })) {
    asked(s.id, ref, { message_id: s.frame.msgId });
    return;
  }
  const to = { ...(s.frame.threadId ? { message_thread_id: s.frame.threadId } : {}) };
  const sent = fits
    ? await sendFile(api, s.chatId, result.file, { filename, caption: v.caption, kb, replyTo: s.frame.msgId, extra: to })
    : await api.sendMessage(s.chatId, `${v.caption}\n\n${tr({ ru: 'Файл больше 50 МБ', en: 'The file is over 50 MB' })} — ${await files.longLinkHtml(result.r2Key)}`,
      { ...HTML, ...to, reply_markup: kb, reply_parameters: { message_id: s.frame.msgId, allow_sending_without_reply: true } });
  asked(s.id, ref, sent);
  addTrail(s.id, [sent?.message_id]);
}

/** Генерацию в рилсе оборвал перезапуск бота (задача kie.ai не создалась или шёл разбор, промпт): в рилсе — причина и «Ещё раз». */
const interruptedInFrame = (s, what) => `${views.frameHead(s)}\n⚠️ ${what}`;

/** После перезапуска: довести генерации, которые шли. */
export function resume(api) {
  for (const s of store.all()) {
    // Замена в самом рилсе «Входящих видео»: разбор или промпт оборвались — в рилсе причина и «Ещё раз».
    if ((s.kind || 'reel') === 'reel' && !s.job && frame.holds(s) && ['analyzing', 'prompting'].includes(s.step)) {
      const was = s.step;
      const upd = store.update(s.id, (x) => { x.step = was === 'analyzing' ? 'ready' : 'select'; });
      void inTask(upd, () => frame.fail(api, s.id, interruptedInFrame(upd, was === 'analyzing'
        ? tr({ ru: 'Бот перезапускался — разбор видео оборвался. Нажмите «Ещё раз».', en: 'The bot was restarted — the video analysis was interrupted. Tap “Redo”.' })
        : tr({ ru: 'Бот перезапускался — промпт не дописался. Нажмите «Ещё раз».', en: 'The bot was restarted — the prompt was not finished. Tap “Redo”.' })))).catch(() => {});
      continue;
    }
    // Разбор видео шёл, когда бот остановили: сам он не продолжится — рилс снова «готов», «Новая замена» начнёт заново
    // (иначе шаг «смотрю видео» остался бы навсегда, и переписка такой замены не убиралась бы в «Корзину»).
    if ((s.kind || 'reel') === 'reel' && !s.job && s.step === 'analyzing' && s.reel) store.update(s.id, (x) => { x.step = 'ready'; });
    if (!s.job || (s.kind || 'reel') !== 'reel') continue;
    if (!s.job.taskId && s.job.frame && frame.holds(s)) {
      // Задача не успела создаться — не создаём вслепую, чтобы не заплатить дважды: в рилсе «Ещё раз».
      const upd = store.update(s.id, (x) => { x.job = null; x.step = 'select'; });
      void inTask(upd, () => frame.fail(api, s.id, interruptedInFrame(upd, tr({ ru: 'Бот перезапускался — генерация не успела начаться, кредиты не списаны. Нажмите «Ещё раз».', en: 'The bot was restarted — the generation had not started, no credits were charged. Tap “Redo”.' })))).catch(() => {});
      continue;
    }
    if (s.job.taskId) {
      console.log(`[resume] генерация ${s.id} (${s.job.taskId})`);
      void inTask(s, () => runGeneration(api, s.id));
    } else {
      // Задача не успела создаться — не создаём вслепую, чтобы не заплатить дважды.
      store.update(s.id, (x) => { x.job = null; x.step = 'menu'; });
      void inTask(s, () => api.sendMessage(s.chatId, tr({ ru: 'Бот перезапускался, генерация не успела начаться. Выберите модель ещё раз.', en: 'The bot was restarted and the generation had not started yet. Pick the model again.' }), {
        reply_markup: views.menu(store.load(s.id)).kb,
      })).catch(() => {});
    }
  }
}
