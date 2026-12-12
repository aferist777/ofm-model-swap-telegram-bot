// Задачи в группе (решение владельца 2026-12-02). Задача идёт там, где её начали (General или тема бота): бот отвечает
// туда же (src/core/place.js). Под готовым — «Сохранить» (в свою тему: фото — «Готовые фото», видео и 1080p — «Готовые видео»,
// раздевалка — в базу и «Персонажи») и «Отменить» (до 2026-12-04 — «Не нужно»; копией в «Корзину», там — «Сохранить», если передумали).
// Когда всё готовое разобрано и ничего не генерируется, вся переписка задачи — сообщения владельца и бота — уезжает
// в «Корзину»: копией туда, оригиналы удаляются (переносить между темами Telegram не умеет). Брошенная задача уезжает
// сама через сутки: удалять сообщения Telegram даёт боту только первые 48 часов.
//
// В сессии: trail — id сообщений переписки в чате задачи, trailAt — когда писали последний раз. У готового (фото,
// видео, 1080p, лист раздевалки): msgId — сообщение с кнопками, ask — кнопки были, decision — 'saved' | 'dropped'.
// Переписка пишется только в подключённой группе; в личном чате кнопок «Сохранить» / «Не нужно» нет — архива там нет.
// Групп у бота может быть много (2026-12-03): «Корзина» и темы — той группы, где идёт задача (s.chatId).
import { InlineKeyboard } from 'grammy';
import * as store from '../core/store.js';
import { here, runIn } from '../core/place.js';
import * as group from './group.js';
import { esc, when } from './ui.js';
import { tr, inChatLang } from '../core/i18n.js';
import * as live from './live.js';
import { background, single, isRunning } from '../core/queue.js';
import { openStatus } from './status.js';
import * as frame from './frame.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// Правки и удаления, перед которыми живой статус этого сообщения надо остановить (src/bot/live.js).
const LIVE_STOPS = new Set(['editMessageText', 'editMessageCaption', 'editMessageMedia', 'editMessageReplyMarkup', 'deleteMessage', 'deleteMessages']);
const NO_KB = { inline_keyboard: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tgText = (e) => String(e?.description || e?.message || e);

// ── место и переписка ─────────────────────────────────────────────────────

const SENDS = new Set(['sendMessage', 'sendPhoto', 'sendVideo', 'sendDocument', 'sendAnimation', 'sendAudio', 'sendVoice',
  'sendMediaGroup', 'copyMessage', 'sendSticker']);
// Что ещё повторяем после «подождите» (429), кроме отправок: шаги развёртывания. Тема не создалась или подсказка не
// закрепилась из-за лимита — группа оставалась недостроенной до следующего /start (2026-12-06).
const RETRY_TOO = new Set(['createForumTopic', 'editForumTopic', 'pinChatMessage']);

/** Добавить сообщения в переписку задачи. */
export function addTrail(sid, ids) {
  const add = [].concat(ids).filter((x) => Number.isInteger(x));
  if (!sid || !add.length) return;
  try { store.update(sid, (x) => { x.trail = [...new Set([...(x.trail || []), ...add])]; x.trailAt = Date.now(); }); } catch { /* сессию удалили */ }
}
/** Убрать сообщения из переписки задачи (их удалили — копировать в «Корзину» нечего). */
export const dropFromTrail = (sid, ids) => {
  try { store.update(sid, (x) => { x.trail = (x.trail || []).filter((i) => !ids.includes(i)); }); } catch { /* сессию удалили */ }
};

/**
 * Перехватчик отправки (bot.api.config.use): сообщение в чат текущего места без темы — в тему места; отправленное по
 * задаче в группе — в её переписку. «Подождите» от Telegram (429) — подождать и повторить (до 2 раз, не дольше минуты):
 * отправки, создание и переименование темы, закрепление.
 */
export async function placeTransformer(prev, method, payload, signal) {
  // Живые статусы: свой кадр (__live) — пометку снять и отправить; любая другая правка или удаление сообщения —
  // сначала остановить его анимацию и дождаться кадра в пути, чтобы он не перезаписал готовое (src/bot/live.js).
  if (LIVE_STOPS.has(method)) {
    if (payload.__live) {
      const { __live, ...rest } = payload;
      payload = rest;
    } else await live.release(payload.chat_id, payload.message_id ?? payload.message_ids);
  }
  const p = here();
  const send = SENDS.has(method);
  const mine = send && !!p && !p.archive && Number(payload.chat_id) === Number(p.chatId);
  const pl = mine && p.threadId && payload.message_thread_id === undefined ? { ...payload, message_thread_id: p.threadId } : payload;
  let res;
  for (let i = 0; ; i++) {
    res = await prev(method, pl, signal);
    const wait = (send || RETRY_TOO.has(method)) && res?.ok === false && res.error_code === 429 ? Number(res.parameters?.retry_after || 5) : 0;
    if (!wait || i >= 2 || wait > 60) break;
    // В журнал: по нему видно, какие шаги развёртывания упирались в лимит (тема не видна в списке — 2026-12-07).
    console.warn(`[tg] ${method}${payload?.chat_id ? ` (чат ${payload.chat_id})` : ''}: Telegram просит подождать ${wait} с — повторю`);
    await sleep((wait + 1) * 1000);
  }
  if (res?.ok && mine && p.track && p.sid) addTrail(p.sid, [].concat(res.result).map((m) => m?.message_id));
  return res;
}

/**
 * Ответ на нажатие кнопки не срывает действие (владелец 2026-12-06: кнопка в личном чате «молчала»). Telegram ждёт
 * ответа на нажатие недолго; бот был занят — «query is too old», и эта ошибка обрывала обработчик раньше, чем он
 * показывал экран. Ответ лишь снимает «часики» с кнопки: не приняли или не ушёл — запись в журнал, действие идёт дальше.
 */
export async function answerTransformer(prev, method, payload, signal) {
  if (method !== 'answerCallbackQuery') return prev(method, payload, signal);
  try {
    const res = await prev(method, payload, signal);
    if (res?.ok !== false) return res;
    console.warn('[tg] ответ на кнопку не принят:', res.description || res.error_code);
  } catch (e) { console.warn('[tg] ответ на кнопку не ушёл:', e.message); }
  return { ok: true, result: true };
}

// Сообщения, которые уходят вместе с перепиской, когда по кнопке под ними начали задачу (пересланное владельцем).
const companions = new Map();
export const attachCompanions = (messageId, ids) => { companions.set(messageId, ids); if (companions.size > 200) companions.delete(companions.keys().next().value); };

/**
 * Промежуточный обработчик: место (чат и тема) на всю обработку обновления. После неё, если обработка шла по задаче
 * (в группе), её сообщения — в переписку задачи: сообщение владельца и сообщение с нажатой кнопкой (карточка, вопрос),
 * кроме выложенного в архив и пульта.
 */
export function placeMiddleware() {
  return (ctx, next) => {
    const chatId = ctx.chat?.id;
    const g = group.load(chatId);
    const m = ctx.msg;
    const place = {
      chatId, threadId: m?.is_topic_message ? m.message_thread_id : null, track: !!g,
      sid: null, incoming: ctx.message ? [ctx.message.message_id] : [], userId: ctx.from?.id || null,
    };
    return runIn(place, async () => {
      await next();
      if (!place.track || !place.sid) return;
      const ids = [...place.incoming];
      const cb = ctx.callbackQuery?.message?.message_id;
      // Кадр «Входящих фото», в котором идёт задача (этап Л), — не её переписка: он остаётся в теме.
      if (cb && cb !== g.pultId && !group.isArchived(chatId, cb) && !frame.isFrameOf(place.sid, cb)) ids.push(cb, ...(companions.get(cb) || []));
      addTrail(place.sid, ids);
    });
  };
}

/** Фоновая работа по сессии s в её месте (после перезапуска бота: статусы — туда же, в переписку). */
export function inTask(s, fn) {
  return runIn({ chatId: s.chatId, threadId: s.threadId || null, track: group.isBound(s.chatId), sid: s.id, incoming: [] }, fn);
}

/**
 * Подсказка «вне задачи» (например, «Пришлите ссылку…»): в группе через минуту исчезает вместе с сообщением владельца,
 * на которое ответили, — General остаётся чистым. ttlMs — через сколько убрать (по умолчанию минута).
 */
export async function tempReply(ctx, text, opts = {}, ttlMs = 60_000) {
  const m = await ctx.reply(text, opts);
  const p = here();
  if (p?.track && !p.sid) {
    const ids = [m.message_id, ...p.incoming];
    setTimeout(() => { ctx.api.deleteMessages(p.chatId, ids).catch(() => {}); }, ttlMs).unref?.();
  }
  return m;
}

// ── готовое: «Сохранить» / «Не нужно» ─────────────────────────────────────

/**
 * Ссылка на готовое: p<n> — фото, v<n> — видео, h<n> — 1080p, w<n> — лист раздевалки (новым образом). r<n> — старая
 * кнопка «вместо образа» (убрана 2026-12-05): тоже новым образом.
 */
function itemOf(s, ref) {
  const n = Number(ref.slice(1));
  const r = (s.results || []).find((x) => x.n === n);
  switch (ref[0]) {
    case 'p': return { kind: 'photo', item: (s.images || []).find((x) => x.n === n) };
    case 'v': return { kind: 'video', item: r };
    case 'h': return { kind: 'hd', item: r?.hd, r };
    case 'w': case 'r': return { kind: 'wardrobe', item: r };
    default: return {};
  }
}
const setItem = (sid, ref, patch) => store.update(sid, (x) => { const it = itemOf(x, ref).item; if (it) Object.assign(it, patch); });

/**
 * Кнопки «Сохранить» и «Не нужно» первым рядом (если задача идёт в подключённой группе — сохранять есть куда). without — убрать
 * кнопки, которые они заменяют (у раздевалки — «Сохранить в базу»: «Сохранить» делает то же и кладёт лист в тему).
 */
const inGroup = (sid) => group.isBound(store.load(sid)?.chatId);

export function withDecision(kb, sid, ref, without = null, rows = null) {
  if (!inGroup(sid)) return kb;
  const k = kb || new InlineKeyboard();
  if (without) k.inline_keyboard = k.inline_keyboard.filter((row) => !row.some((b) => without.test(b.callback_data || '')));
  // «В меню» под готовым в группе не нужно (пульт закреплён), а «Закрыть» убрало бы готовое мимо «Корзины».
  k.inline_keyboard = k.inline_keyboard.map((row) => row.filter((b) => !/^home(:|$)/.test(b.callback_data || ''))).filter((row) => row.length);
  // rows — свои кнопки решения вместо «Сохранить | Не нужно» (раздевалка: новым образом / вместо этого / не нужно).
  k.inline_keyboard.unshift(...(rows || [[{ text: tr({ ru: 'Сохранить', en: 'Save' }), callback_data: `keep:${sid}:${ref}` }, { text: tr({ ru: 'Отменить', en: 'Cancel' }), callback_data: `drop:${sid}:${ref}` }]]));
  return k;
}

/** Готовое отправлено с кнопками: запомнить сообщение (msg — то, что вернул Telegram). */
export function asked(sid, ref, msg) {
  if (!msg?.message_id || !inGroup(sid)) return;
  try { setItem(sid, ref, { msgId: msg.message_id, ask: true, decision: undefined }); } catch { /* сессию удалили */ }
}

const keepKb = (sid, ref) => new InlineKeyboard().text(tr({ ru: 'Сохранить', en: 'Save' }), `keep:${sid}:${ref}`);

/**
 * «Закрыть» под сообщением, которое владелец сам решит убрать (владелец 2026-12-04: черновик после «Отменить» /
 * «Сохранить»): в группе — копией в «Корзину» и из чата долой, в личном чате — просто удалить.
 */
export const closeToTrashKb = () => new InlineKeyboard().text(tr({ ru: 'Закрыть', en: 'Close' }), 'trc');
export const closeToTrashNote = () => tr({ ru: '\n\n<i>«Закрыть» — сообщение уйдёт в «Корзину».</i>', en: '\n\n<i>“Close” — the message goes to “Trash”.</i>' });
const where = (kind) => ({
  photo: tr({ ru: 'Готовые фото', en: 'Ready Photos' }), video: tr({ ru: 'Готовые видео', en: 'Ready Videos' }),
  hd: tr({ ru: 'Готовые видео', en: 'Ready Videos' }), wardrobe: tr({ ru: 'Образы', en: 'Looks' }),
})[kind];

/** Всё ли готовое разобрано. */
function undecided(s) {
  const items = [...(s.images || []), ...(s.results || []), ...(s.results || []).map((r) => r.hd).filter(Boolean)];
  return items.filter((x) => x.ask && !x.decision);
}
/** Ссылка на неразобранное готовое по id его сообщения (для брошенной задачи). */
function refByMessage(s, id) {
  const img = (s.images || []).find((x) => x.msgId === id && x.ask && !x.decision);
  if (img) return `p${img.n}`;
  for (const r of s.results || []) {
    if (r.msgId === id && r.ask && !r.decision) return `${s.kind === 'wardrobe' ? 'w' : 'v'}${r.n}`;
    if (r.hd?.msgId === id && r.hd.ask && !r.hd.decision) return `h${r.n}`;
  }
  return null;
}

// Шаги, на которых что-то ещё делается: переписку не убираем.
const BUSY_STEPS = new Set(['preparing', 'analyzing', 'prompting', 'generating', 'generating_image', 'editing', 'creating_char', 'generating_video', 'downloading', 'publishing']);

/**
 * Копия сообщения группы chatId в её «Корзину» (kb — кнопки копии; без них — без кнопок). true — получилось.
 * Без звука (владелец 2026-12-04): «Корзина» — не то, о чём надо уведомлять. Сообщения уже нет (бот или человек его
 * удалил раньше) — молча пропускаем: копировать нечего, это не ошибка.
 */
async function toTrash(api, chatId, messageId, kb = NO_KB) {
  try {
    await group.sendTo(api, chatId, 'trash', (to, thread) => api.copyMessage(to, chatId, messageId,
      { message_thread_id: thread, reply_markup: kb, disable_notification: true }));
    return true;
  } catch (e) {
    if (!/message to copy not found/i.test(tgText(e))) console.warn('[tasks] в «Корзину» не скопировано:', tgText(e));
    return false;
  }
}

/**
 * Закрыть сообщение: в подключённой группе — копией в «Корзину» без кнопок и из чата долой, в личном чате — просто
 * удалить. Кнопка «Закрыть» (trc) и лист нового персонажа после «Сохранить» / «Отменить», когда его задачи уже нет.
 */
export async function closeToTrash(api, chatId, messageId) {
  if (group.isBound(chatId)) await toTrash(api, chatId, messageId);
  return api.deleteMessage(chatId, messageId).catch(() => {});
}

const TITLE = {
  reel: (s) => `${tr({ ru: 'Рилс', en: 'Reel' })}${s.reel?.source?.author ? ` · ${s.reel.source.author}` : ''}`,
  photo: (s) => `${tr({ ru: 'Фотостудия', en: 'Photo Studio' })} · ${s.charName || ''}`,
  wardrobe: (s) => `${tr({ ru: 'Переодевание', en: 'Dressing' })} · ${s.charName || ''}`,
  anim: (s) => `${tr({ ru: 'Анимация', en: 'Animation' })} · ${s.charName || ''}`,
  addchar: () => tr({ ru: 'Новый персонаж', en: 'New character' }),
  post: (s) => `${tr({ ru: 'Пост', en: 'Post' })}${s.post?.author ? ` · @${s.post.author}` : ''}`,
  inbox: () => tr({ ru: 'Фото', en: 'Photo' }),
};

const finishing = new Set();
/**
 * Задача разобрана — переписка в «Корзину». Не трогает, пока что-то генерируется или не всё готовое разобрано
 * (sweep — брошенная задача: убрать всё; неразобранное готовое ляжет в «Корзину» с «Сохранить»).
 * Сначала статус, потом уборка (владелец 2026-12-06): пока переписка копируется и удаляется, в месте задачи стоит
 * «Убираю переписку в «Корзину»…» с «печатает…». status — уже открытый статус вызвавшего (тогда свой не открываем, а
 * закрывает его вызвавший); quiet — без статуса (фоновая уборка брошенного: на неё никто не смотрит).
 */
export function finishTask(api, sid, opts = {}) {
  // Заголовок и кнопки в «Корзине» — на языке хозяина группы (в том числе из фоновой уборки).
  return inChatLang(store.load(sid)?.chatId, () => finishTaskIn(api, sid, opts));
}
/**
 * То же в фоне (2026-12-07): переписка копируется в «Корзину» по одному сообщению — у длинной задачи это долго, а
 * обработчик, который её закончил, уже сделал своё; чат на это время отвечает.
 */
export function finishLater(api, sid, opts = {}) {
  // opts.status — статус вызвавшего: закрывается здесь, когда уборка закончилась (или оказалась не нужна).
  if (sid) background('уборка в «Корзину»', async () => { try { await finishTask(api, sid, opts); } finally { await opts.status?.close(); } });
  else void opts.status?.close();
}
const CLEANING = () => tr({ ru: '🧹 Убираю переписку в «Корзину»…', en: '🧹 Moving the conversation to “Trash”…' });
async function finishTaskIn(api, sid, { sweep = false, quiet = false, status = null } = {}) {
  if (finishing.has(sid)) return;
  finishing.add(sid);
  let own = null; // статус, который открыли здесь сами
  try {
    const s = store.load(sid);
    const g = group.load(s?.chatId);
    if (!s || !g || !s.trail?.length) return;
    if (s.job || s.hdJob || BUSY_STEPS.has(s.step)) return;
    if (!sweep && undecided(s).length) return;
    const ids = s.trail.filter((id) => id !== s.frame?.msgId).sort((a, b) => a - b); // кадр «Входящих фото» — не переписка
    if (!ids.length) { dropFromTrail(sid, s.trail); return; }
    // Отменённая задача («Отмена» в «Что сделать с фото?»): её сообщения уже удалены — без «Корзины» и заголовка.
    if (s.step === 'cancelled') {
      await api.deleteMessages(g.chatId, ids).catch(() => {});
      dropFromTrail(sid, ids);
      return;
    }
    // Пересланное владельцем и предложение под ним (вид fwd): через час без действий — удалить, не в «Корзину».
    // Если по кнопке начали задачу, эти сообщения — уже в её переписке: их не трогаем, уйдут вместе с задачей.
    if (s.kind === 'fwd') {
      const taken = new Set(store.all().filter((x) => x.id !== sid).flatMap((x) => x.trail || []));
      const mine = ids.filter((i) => !taken.has(i));
      if (mine.length) await api.deleteMessages(g.chatId, mine).catch(() => {});
      dropFromTrail(sid, ids);
      return;
    }
    if (status) status.set(CLEANING());
    else if (!quiet) own = await openStatus(api, g.chatId, CLEANING(), { threadId: s.threadId || null });
    const title = (TITLE[s.kind || 'reel'] || TITLE.reel)(s);
    await group.sendTo(api, g.chatId, 'trash', (chatId, thread) => api.sendMessage(chatId,
      `🧹 <b>${esc(title)}</b> · ${when(new Date().toISOString())}${sweep ? tr({ ru: ' · <i>брошено</i>', en: ' · <i>abandoned</i>' }) : ''}`,
      { parse_mode: 'HTML', message_thread_id: thread, disable_notification: true })).catch((e) => console.warn('[tasks] заголовок:', tgText(e)));
    for (const id of ids) {
      const ref = refByMessage(s, id);
      const copied = await toTrash(api, g.chatId, id, ref ? keepKb(sid, ref) : NO_KB);
      if (ref && copied) setItem(sid, ref, { decision: 'dropped' });
    }
    for (let i = 0; i < ids.length; i += 100) {
      await api.deleteMessages(g.chatId, ids.slice(i, i + 100)).catch((e) => console.warn('[tasks] переписка не удалена:', tgText(e)));
    }
    dropFromTrail(sid, ids);
  } catch (e) {
    console.error('[tasks] переписка не убрана:', e);
  } finally {
    await own?.close();
    finishing.delete(sid);
    // Задача шла в кадре «Входящих фото» (этап Л): всё решено — кадр свободен, с пометкой, если что-то сохранили.
    await frame.settle(api, sid).catch((e) => console.warn('[tasks] кадр:', tgText(e)));
  }
}

/**
 * Брошенные задачи (сутки без движения) во всех подключённых группах — в «Корзину». Новый персонаж без «Сохранить» /
 * «Отменить» (шаг draft) — уже через час (владелец 2026-12-04): переписка уходит, персонаж остаётся в «Черновиках».
 */
export function sweep(api) {
  const bound = new Set(group.all().map((g) => Number(g.chatId)));
  if (!bound.size) return;
  for (const s of store.all()) {
    const ttl = quick(s) ? DRAFT_MS : DAY_MS;
    if (s.trail?.length && bound.has(Number(s.chatId)) && Date.now() - (s.trailAt || 0) > ttl) void finishTask(api, s.id, { sweep: true, quiet: true });
  }
  // Выбор, брошенный в кадре «Входящих фото» (этап Л): через час кадр возвращается в свободный вид.
  void frame.sweep(api).catch((e) => console.warn('[tasks] кадры:', tgText(e)));
}
const DRAFT_MS = 60 * 60 * 1000;
/**
 * Через час, а не через сутки (владелец 2026-12-04): черновик нового персонажа, вопрос «Что сделать с фото?» без ответа,
 * видео без ответа «Во «Входящие видео»?», скачанный пост (готовое уже во «Входящие фото»).
 */
// С 2026-12-07 (этап К) — и выбор персонажа, начатый кнопкой под фото во «Входящих фото» и брошенный на первом шаге:
// тема возвращается к прежнему виду через час, а не через сутки.
const quick = (s) => (s.kind === 'addchar' && ['draft', 'portraits'].includes(s.step)) || s.kind === 'inbox' || s.kind === 'post'
  || ((s.kind || 'reel') === 'reel' && s.step === 'offer') || s.kind === 'fwd'
  || (['photo', 'wardrobe'].includes(s.kind) && s.step === 'pick' && !!s.inbox);
export function startSweeper(api) {
  sweep(api);
  setInterval(() => sweep(api), 10 * 60 * 1000).unref?.();
}

/** Опубликовать готовое по ссылке в его тему. Возвращает запись выложенного (или null — не вышло). */
async function publishItem(api, sid, ref) {
  const s = store.load(sid);
  const { kind, item, r } = itemOf(s, ref);
  if (kind === 'photo') return group.publishPhoto(api, s, item);
  if (kind === 'video') return group.publishVideo(api, s, item);
  if (kind === 'hd') return group.publishHd(api, s, r);
  if (kind === 'wardrobe') {
    // В базу — новым образом: он в пульте → «Персонажи» → «Образы» (в тему «Персонажи» с 2026-12-05 не выкладывается).
    // Импорт на месте: раздевалка сама подключает этот модуль.
    const { saveWardrobe } = await import('../sections/wardrobe/run.js');
    const { r: r2 } = await saveWardrobe(sid, item.n);
    return { saved: true, vid: r2.vid };
  }
  return null;
}

/** Тема, в которой лежит сообщение (null — General или личный чат). */
const threadOfMsg = (m) => (m?.is_topic_message ? m.message_thread_id : null);

export function register(bot) {
  // «Закрыть» (closeToTrashKb): в группе — копия в «Корзину» без кнопок, сообщение из чата убирается.
  bot.callbackQuery('trc', async (ctx) => {
    const m = ctx.callbackQuery.message;
    if (!m) return ctx.answerCallbackQuery();
    const inGrp = group.isBound(m.chat.id);
    await ctx.answerCallbackQuery(inGrp ? { text: tr({ ru: 'Убираю в «Корзину»', en: 'Moving to “Trash”' }) } : undefined);
    return closeToTrash(ctx.api, m.chat.id, m.message_id);
  });

  // «Сохранить»: в свою тему; сообщение с готовым убирается (в теме — чистая копия), задача — дальше или в «Корзину».
  // Своим обработчиком, не действием раздела: сессия не переезжает (нажать можно и в «Корзине»).
  bot.callbackQuery(/^keep:([\w-]+):([pvhwr]\d+)$/, async (ctx) => {
    const [, sid, ref] = ctx.match;
    const s = store.load(sid);
    const found = s ? itemOf(s, ref) : {};
    if (!found.item) return ctx.answerCallbackQuery({ text: tr({ ru: 'Это готовое не найдено', en: 'This result was not found' }), show_alert: true });
    if (!group.isBound(s.chatId)) return ctx.answerCallbackQuery({ text: tr({ ru: 'Группа не подключена — сохранять некуда.', en: 'The group is not connected — nowhere to save.' }), show_alert: true });
    // Выкладка и уборка — в фоне (2026-12-07): большое видео выкладывается долго, чат на это время отвечает.
    // Нажали ещё раз, пока идёт, — второй выкладки нет.
    const job = `item:${sid}:${ref}`;
    if (isRunning(job)) return ctx.answerCallbackQuery({ text: tr({ ru: 'Уже сохраняю…', en: 'Already saving…' }) });
    const already = found.item.decision === 'saved'; // повторное нажатие — просто убрать сообщение
    await ctx.answerCallbackQuery({ text: already ? tr({ ru: 'Уже сохранено', en: 'Already saved' })
      : tr({ ru: `Сохраняю в «${where(found.kind)}»…`, en: `Saving to “${where(found.kind)}”…` }) });
    const m = ctx.callbackQuery.message;
    // Готовое стоит на месте самого рилса (владелец 2026-12-08): статус — в его подписи, сообщение не удаляется — после
    // выкладки рилс возвращается свободным, с «✅ Использовано» (frame.settle в finishTask).
    const inFrame = !!m && frame.isFrameOf(sid, m.message_id) && frame.holds(s);
    const saving = tr({ ru: `💾 Сохраняю в «${where(found.kind)}»…`, en: `💾 Saving to “${where(found.kind)}”…` });
    const work = single(job, async () => {
      // Сначала статус, потом выкладка, потом уборка готового и переписки (владелец 2026-12-06).
      if (inFrame && !already) await frame.working(ctx.api, sid, saving);
      const st = already || inFrame ? null : await openStatus(ctx.api, m?.chat.id ?? s.chatId, saving, { threadId: threadOfMsg(m) });
      try {
        if (!already) {
          let rec = null;
          try { rec = await publishItem(ctx.api, sid, ref); } catch (e) { console.error('[keep]', e); }
          const again = tr({ ru: 'Не получилось сохранить — нажмите «Сохранить» ещё раз.', en: 'Could not save — tap “Save” again.' });
          if (!rec && inFrame) return await frame.resultBack(ctx.api, sid, again);
          if (!rec) return await ctx.reply(again).catch(() => {});
          setItem(sid, ref, { decision: 'saved' });
        }
        if (m && !inFrame) {
          await ctx.api.deleteMessage(m.chat.id, m.message_id).catch(() => {});
          dropFromTrail(sid, [m.message_id]);
        }
        return await finishTask(ctx.api, sid, { status: st });
      } finally { await st?.close(); }
    });
    background('«Сохранить»', () => work);
    return undefined;
  });

  // «Не нужно»: копия — в «Корзину» с «Сохранить», сообщение убирается; задача — дальше или в «Корзину» целиком.
  bot.callbackQuery(/^drop:([\w-]+):([pvhw]\d+)$/, async (ctx) => {
    const [, sid, ref] = ctx.match;
    const s = store.load(sid);
    const found = s ? itemOf(s, ref) : {};
    if (!found.item) return ctx.answerCallbackQuery({ text: tr({ ru: 'Это готовое не найдено', en: 'This result was not found' }), show_alert: true });
    if (!group.isBound(ctx.chat?.id)) return ctx.answerCallbackQuery({ text: tr({ ru: 'Группа не подключена — «Корзины» нет.', en: 'The group is not connected — there is no “Trash”.' }), show_alert: true });
    const m = ctx.callbackQuery.message;
    const job = `item:${sid}:${ref}`;
    if (isRunning(job)) return ctx.answerCallbackQuery({ text: tr({ ru: 'Уже убираю…', en: 'Already moving…' }) });
    await ctx.answerCallbackQuery({ text: tr({ ru: 'Убираю в «Корзину»', en: 'Moving to “Trash”' }) });
    // Готовое на месте рилса: копия в «Корзину», сам рилс не удаляется — возвращается свободным (frame.settle).
    const inFrame = !!m && frame.isFrameOf(sid, m.message_id) && frame.holds(s);
    // Копия в «Корзину» и уборка переписки — в фоне (2026-12-07); повторное нажатие второй копии не даёт.
    const work = single(job, async () => {
      const st = m && !inFrame ? await openStatus(ctx.api, m.chat.id, tr({ ru: '🗑 Убираю в «Корзину»…', en: '🗑 Moving to “Trash”…' }), { threadId: threadOfMsg(m) }) : null;
      try {
        if (!m || !await toTrash(ctx.api, m.chat.id, m.message_id, keepKb(sid, ref))) {
          return await ctx.reply(tr({ ru: 'Не получилось убрать — нажмите «Отменить» ещё раз.', en: 'Could not remove — tap “Cancel” again.' })).catch(() => {});
        }
        setItem(sid, ref, { decision: 'dropped' });
        if (!inFrame) {
          await ctx.api.deleteMessage(m.chat.id, m.message_id).catch(() => {});
          dropFromTrail(sid, [m.message_id]);
        }
        return await finishTask(ctx.api, sid, { status: st });
      } finally { await st?.close(); }
    });
    background('«Отменить»', () => work);
    return undefined;
  });
}
