// Кадр во «Входящих фото» как рабочее место (этап Л, владелец 2026-12-07). «Фотостудия» и «Взять одежду» под кадром
// идут в САМОМ сообщении кадра — оно правится на месте, новых сообщений выбора нет:
//   свободен      — референс, прежняя подпись, «Взять одежду» и «Фотостудия»; после сохранённого результата в подписи
//                   ещё строка «✅ Использовано»;
//   выбор         — портрет персонажа (◀ ▶, «Выбрать», «Отмена»), у «Фотостудии» дальше образ («Подтвердить», «Назад»,
//                   «Отмена») и вопрос про одежду на самом референсе («Назад», «Отмена»);
//   идёт работа   — та же картинка, в подписи — шаг; кнопок нет, таймера нет, у бота «печатает…» (заглушку-анимацию
//                   убрали — владелец 2026-12-08: «гифка не очень выглядит»; правок в группе Telegram даёт около 20 в
//                   минуту, а кадров в работе может быть много сразу);
//   ждёт решения  — снова референс, в подписи — «результат ниже», кнопка-ссылка «К результату»; готовое лежит внизу
//                   темы ответом на кадр: «Сохранить», «Отменить», «Ещё раз»;
//   не получилось — референс, причина, «Ещё раз», «Назад», «Отмена».
// Кадр занят одной задачей, пока идёт выбор, работа и пока не решено всё готовое по нему; разные кадры идут
// одновременно — задача ничего не ждёт сообщением, только кнопки, и «текущей» в теме не становится.
//
// «Ещё раз» под готовым (владелец 2026-12-07: «переделка фото должна делаться не на фото референсе… а там где уже
// результат упал. именно на том сообщении») идёт в САМОМ сообщении с результатом: шаги — в его подписи, новый вариант
// встаёт на его место с теми же кнопками; кадр всё это время «ждёт решения». Прежний вариант уходит в «Корзину» с
// «Сохранить» (как по «Отменить»); не получилось переделать — прежний результат возвращается на место. В сессии на это
// время: redo = { ref, msgId, fileId, doc, video, caption, entities, markup, view, at } — каким было сообщение с результатом.
//
// Рилс во «Входящих видео» (владелец 2026-12-08: «весь процесс генерации рилса шел в сообщении присланного референса,
// как с изображениями») — такой же кадр, только видео и держит его сама сессия рилса (attach, а не begin): «Новая
// замена» → разбор (шаг в подписи) → кого заменить → портрет персонажа → образ → экран замены с моделями и ценами →
// модель нажата — промпт пишется сам и сразу генерация (шаги в подписи) → готовое встаёт НА МЕСТО рилса (владелец
// 2026-12-08: «готовое видео приходило так же вместо референса»; вид result:<ref>, в кадре — frame.result): «Сохранить»
// (видео с рилсом — в «Готовые видео», рилс снова свободен), «Отменить» (в «Корзину»), «Ещё раз» (новый вариант на том же
// месте, прежний — в «Корзину»), «1080p» (апскейл здесь же и сразу в «Готовые видео», без 480p). Подпись свободного рилса
// строится заново по сессии (group.reelCaption): после разбора в ней описание и кто в кадре, после сохранённого —
// «✅ Использовано».
//
// В сессии: frame = { msgId, threadId, fileId, doc, video, caption, entities, used, at, view, done, ci, idx, result }
//   fileId, doc, caption, entities — как выглядел кадр, когда его взяли (по ним он возвращается);
//   used — на кадре уже стояла пометка; view — что сейчас в сообщении (pick, mode, work, wait:…, fail, free);
//   done — кадр отпущен (задача его больше не держит); at — когда его трогали (брошенный выбор — через час назад);
//   result — готовое на месте рилса: { ref, caption, markup } (по ним оно возвращается после неудачного сохранения).
import { InlineKeyboard, InputMediaBuilder } from 'grammy';
import * as store from '../core/store.js';
import { asArchive } from '../core/place.js';
import { tr, inChatLang } from '../core/i18n.js';
import { editMedia } from './media.js';
import * as group from './group.js';
import { typingOn, typingOff } from './live.js';

// resultMs — готовое на месте рилса без решения: через сутки — в «Корзину» с «Сохранить», рилс свободен (как брошенная задача).
export const timing = { abandonMs: 60 * 60 * 1000, noteMs: 60_000, retries: 3, maxWaitS: 45, resultMs: 24 * 60 * 60 * 1000 };
const CAPTION_MAX = 1024;
const MARKS = ['✅ Использовано', '✅ Used'];
const mark = () => tr({ ru: MARKS[0], en: MARKS[1] });
const tgText = (e) => String(e?.description || e?.message || e);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── что с задачей ─────────────────────────────────────────────────────────

const BUSY_STEPS = new Set(['generating', 'generating_image', 'editing']);
// У рилса работа в кадре — ещё разбор видео и промпт (до генерации).
const REEL_BUSY = new Set(['analyzing', 'prompting']);
const isReel = (s) => (s?.kind || 'reel') === 'reel';
/** Идёт генерация по этой задаче (у рилса — и 1080p). */
export const busy = (s) => !!s && (!!s.job || !!s.hdJob || BUSY_STEPS.has(s.step) || (isReel(s) && REEL_BUSY.has(s.step)));
// Готовое по кадру: фото, видео и 1080p (у рилса).
const itemsOf = (s) => [...(s.images || []), ...(s.results || []), ...(s.results || []).map((r) => r.hd).filter(Boolean)];
/** Готовое, под которым ещё не нажали «Сохранить» или «Отменить». */
export const undecided = (s) => itemsOf(s).filter((x) => x.ask && !x.decision);
const anySaved = (s) => itemsOf(s).some((x) => x.decision === 'saved');
/** Задача держит кадр. */
export const holds = (s) => !!s?.frame && !s.frame.done;
/** Готовое, которое стоит на месте самого кадра (рилс), или null. */
export const resultIn = (s) => (holds(s) ? undecided(s).find((x) => x.msgId === s.frame.msgId) || null : null);
/** Задача идёт в кадре: фотостудия и переодевание — всегда (их сессия — один кадр), рилс — пока держит свой кадр. */
export const inFrame = (s) => !!s?.frame && (!isReel(s) || !s.frame.done);
/** Идёт выбор (персонаж, образ, одежда) или показана неудача: можно листать, идти назад, отменять. */
export const choosing = (s) => holds(s) && !busy(s) && !undecided(s).length;

// ── какой кадр у какой задачи ─────────────────────────────────────────────

const keyOf = (chatId, msgId) => `${Number(chatId)}:${Number(msgId)}`;
let index = null; // «чат:сообщение» → сессия, которая держит кадр (после перезапуска — из сессий)
function holders() {
  if (!index) {
    index = new Map();
    for (const s of store.all()) if (holds(s)) index.set(keyOf(s.chatId, s.frame.msgId), s.id);
  }
  return index;
}
/** Задача, которая сейчас держит кадр messageId, или null. */
export function holderOf(chatId, messageId) {
  const sid = holders().get(keyOf(chatId, messageId));
  const s = sid ? store.load(sid) : null;
  if (holds(s) && s.frame.msgId === messageId) return s;
  if (sid) index.delete(keyOf(chatId, messageId));
  return null;
}
/** Сообщение messageId — кадр задачи sid (его не убирать вместе с перепиской задачи). */
export const isFrameOf = (sid, messageId) => !!messageId && store.load(sid)?.frame?.msgId === messageId;

/** Каким кадр был в сообщении m: файл, подпись с разметкой, стояла ли пометка. Не кадр (нет картинки или видео) — null. */
export function capture(m) {
  const photo = m?.photo?.at(-1);
  const video = !photo ? m?.video || null : null;
  const doc = !photo && !video && /^image\//.test(m?.document?.mime_type || '') ? m.document : null;
  const f = photo || video || doc;
  if (!f) return null;
  let caption = m.caption || '';
  let used = false;
  for (const x of MARKS) {
    if (caption !== x && !caption.endsWith(`\n${x}`)) continue;
    caption = caption.slice(0, caption.length - x.length).replace(/\n+$/, '');
    used = true;
    break;
  }
  const entities = (m.caption_entities || []).filter((e) => e.offset + e.length <= caption.length);
  return {
    msgId: m.message_id, threadId: m.is_topic_message ? m.message_thread_id : null, fileId: f.file_id, size: f.file_size || 0,
    doc: !!doc, ...(video ? { video: true } : {}), caption, entities, used, at: Date.now(), view: 'pick', done: false,
  };
}

/**
 * Взять кадр из сообщения m под задачу kind (photo — «Фотостудия», wardrobe — «Взять одежду»).
 * { s } — новая сессия держит кадр; { busy } — кадр уже держит другая задача; null — в сообщении нет картинки.
 */
export function begin(chatId, kind, m) {
  const f = capture(m);
  if (!f) return null;
  if (holderOf(chatId, f.msgId)) return { busy: true };
  const s = store.create(chatId, kind, { step: 'pick', frame: f }, { current: false });
  holders().set(keyOf(chatId, f.msgId), s.id);
  return { s };
}

/**
 * Рилс во «Входящих видео»: сообщение m (видео рилса) становится кадром самой сессии рилса sid — новой сессии нет.
 * { s } — кадр взят; { busy } — кадр уже держит задача (эта же — own); null — в сообщении нет видео.
 */
export function attach(sid, m) {
  const s0 = store.load(sid);
  const f = capture(m);
  if (!s0 || !f?.video) return null;
  const other = holderOf(s0.chatId, f.msgId);
  if (other) return { busy: true, own: other.id === sid };
  const s = store.update(sid, (x) => { x.frame = f; x.redo = null; });
  holders().set(keyOf(s.chatId, f.msgId), sid);
  return { s };
}

/** Кадр тронули: идёт выбор (персонаж или образ). */
export function touch(sid, view = 'pick') {
  try { return store.update(sid, (x) => { if (x.frame) { x.frame.view = view; x.frame.at = Date.now(); if (view === 'pick' && !isReel(x)) x.step = 'pick'; } }); } catch { return null; }
}

// ── правки сообщения ──────────────────────────────────────────────────────

// Сообщение кадра правят из разных мест (шаги генерации, готовое, решение) — по одной правке на кадр.
const tails = new Map();
function locked(key, fn) {
  const run = (tails.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return run;
}

/** Правка с повтором после «подождите» (429): без неё кадр застрял бы в чужом виде. «Не изменилось» — не ошибка. */
async function tg(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (/not modified/i.test(tgText(e))) return true;
      const wait = e?.error_code === 429 ? Number(e.parameters?.retry_after || 3) : 0;
      if (!wait || i >= timing.retries || wait > timing.maxWaitS) throw e;
      await sleep((wait + 1) * 1000);
    }
  }
}
const gone = (e) => /message to edit not found|MESSAGE_ID_INVALID|message can't be edited/i.test(tgText(e));

/** Подпись кадра с добавкой (пометка, «результат ниже»); не влезает в лимит Telegram — добавка одна. */
function withTail(f, tail) {
  if (!tail) return { caption: f.caption || undefined, caption_entities: f.caption ? f.entities : undefined };
  const full = f.caption ? `${f.caption}\n${tail}` : tail.trim();
  return full.length <= CAPTION_MAX ? { caption: full, caption_entities: f.caption ? f.entities : undefined } : { caption: tail.trim() };
}
const original = (f, opts) => (f.video ? InputMediaBuilder.video(f.fileId, { ...opts, supports_streaming: true })
  : (f.doc ? InputMediaBuilder.document : InputMediaBuilder.photo)(f.fileId, opts));
/** Подпись кадра с добавкой tail: у фото — какой была (с пометкой — в tail), у рилса — заново по сессии (с пометкой). */
const captionOf = (s, f, tail) => (f.video ? { caption: group.reelCaption(s, tail.trim()), parse_mode: 'HTML' } : withTail(f, tail));
/** Кнопки свободного кадра: под фото — «Взять одежду», «Фотостудия»; под рилсом — «Новая замена». */
const freeKb = (s, f) => (f.video ? group.reelKb(s.id) : group.inboxPhotoKb());

function patch(sid, fn) {
  try { return store.update(sid, (x) => { if (x.frame) fn(x.frame, x); }); } catch { return null; }
}

/** Работа с кадром задачи sid — на языке хозяина группы, по одной правке на сообщение. Нет кадра — ничего. */
function withFrame(sid, fn) {
  const s0 = store.load(sid);
  if (!s0?.frame) return Promise.resolve(null);
  return inChatLang(s0.chatId, () => locked(keyOf(s0.chatId, s0.frame.msgId), async () => {
    const s = store.load(sid);
    return s?.frame ? fn(s, s.frame) : null;
  }));
}

/**
 * Свободен: референс, прежняя подпись (с пометкой, если по кадру что-то сохранили), прежние кнопки. Кадр отпущен.
 * Сообщения уже нет (его удалили) — тоже отпущен. Правка не прошла — кадр остаётся за задачей, уборка вернёт позже.
 */
export function free(api, sid) {
  typingOff(`frame:${sid}`);
  return withFrame(sid, async (s, f) => {
    const used = f.used || anySaved(s);
    try {
      await tg(() => api.editMessageMedia(s.chatId, f.msgId, original(f, captionOf(s, f, used && !f.video ? mark() : '')), { reply_markup: freeKb(s, f) }));
    } catch (e) {
      if (!gone(e)) {
        console.warn('[frame] кадр не вернулся в свободный вид:', tgText(e));
        patch(sid, (x) => { x.pending = 'free'; });
        return false;
      }
    }
    patch(sid, (x) => { x.view = 'free'; x.done = true; x.used = used; x.pending = null; x.at = Date.now(); });
    holders().delete(keyOf(s.chatId, f.msgId));
    return true;
  });
}

/** Референс с подписью v.text (HTML) и кнопками v.kb: вопрос про одежду (view 'mode'), неудача ('fail'). */
export function show(api, sid, view, v) {
  typingOff(`frame:${sid}`);
  return withFrame(sid, async (s, f) => {
    if (f.done) return false;
    try {
      await tg(() => api.editMessageMedia(s.chatId, f.msgId, original(f, { caption: v.text, parse_mode: 'HTML' }), { reply_markup: v.kb }));
    } catch (e) {
      console.warn(`[frame] вид «${view}» не показан:`, tgText(e));
      return false;
    }
    patch(sid, (x) => { x.view = view; x.at = Date.now(); });
    return true;
  });
}

/**
 * Идёт работа: картинка (видео) та же, в подписи — шаг (HTML), кнопок нет, у бота «печатает…» (заглушку-анимацию убрали —
 * владелец 2026-12-08). Шаг не показался (лимит правок) — не беда: работа идёт, следующий шаг или готовое встанут на место.
 */
export function working(api, sid, text) {
  return withFrame(sid, async (s, f) => {
    if (f.done) return false;
    typingOn(api, s.chatId, `frame:${sid}`, f.threadId); // «печатает…» в теме, пока идёт работа (src/bot/live.js)
    // «Ещё раз» под готовым: шаги — в сообщении с результатом, кадр остаётся «ждёт решения».
    const r = s.redo;
    const msgId = r ? r.msgId : f.msgId;
    const first = (r ? r.view : f.view) !== 'work';
    try {
      // Без reply_markup Telegram снимает кнопки — на время работы их и не нужно.
      await (first ? tg : (fn) => fn())(() => api.editMessageCaption(s.chatId, msgId, { caption: text, parse_mode: 'HTML' }));
      if (first) patch(sid, (x, all) => { if (r) { if (all.redo) all.redo.view = 'work'; } else x.view = 'work'; x.at = Date.now(); });
    } catch (e) {
      if (!/not modified/i.test(tgText(e))) console.warn('[frame] шаг не показан:', tgText(e));
      return false;
    }
    return true;
  }).catch(() => false);
}

/**
 * Готовое рилса — на место самого рилса (владелец 2026-12-08): видео, подпись и кнопки решения. Вызывать без замка кадра
 * (не из redoPlace). Возвращает сообщение от Telegram; false — встать не вышло (вызывающий пришлёт готовое ответом).
 */
export function placeResult(api, sid, ref, { file, filename, caption, kb }) {
  typingOff(`frame:${sid}`);
  return withFrame(sid, async (s, f) => {
    if (f.done) return false;
    let m = false;
    try {
      m = await tg(() => editMedia(api, s.chatId, f.msgId, { type: 'video', file, filename, caption, extra: { supports_streaming: true } }, kb));
    } catch (e) { console.warn('[frame] готовое не встало на место рилса:', tgText(e)); }
    if (m) markResult(sid, ref, caption, kb);
    return m;
  });
}

/** Готовое стоит на месте рилса: запомнить, как оно выглядит (по этому оно возвращается после неудачного сохранения). */
export function markResult(sid, ref, caption, kb) {
  const markup = kb?.inline_keyboard ? { inline_keyboard: kb.inline_keyboard } : kb || null;
  patch(sid, (x) => { x.view = `result:${ref}`; x.result = { ref, caption, markup }; x.at = Date.now(); });
}

/**
 * Сохранить или 1080p не вышло: готовое на месте рилса снова с подписью и кнопками; note (HTML) — причина заметкой
 * ответом на рилс на минуту.
 */
export function resultBack(api, sid, note = '') {
  typingOff(`frame:${sid}`);
  return withFrame(sid, async (s, f) => {
    const r = f.result;
    if (f.done || !r) return false;
    try {
      await tg(() => api.editMessageCaption(s.chatId, f.msgId, { caption: r.caption, parse_mode: 'HTML', reply_markup: r.markup || undefined }));
    } catch (e) { console.warn('[frame] готовое не вернулось на место:', tgText(e)); }
    patch(sid, (x) => { x.view = `result:${r.ref}`; x.at = Date.now(); });
    if (note) await noteUnder(api, s, f.msgId, note);
    return true;
  });
}

/** Заметка ответом на сообщение кадра на минуту (причина неудачи, когда кнопки остаются на месте). */
async function noteUnder(api, s, msgId, text) {
  const f = s.frame;
  const m = await asArchive(() => api.sendMessage(s.chatId, text, {
    parse_mode: 'HTML', disable_notification: true, ...(f?.threadId ? { message_thread_id: f.threadId } : {}),
    reply_parameters: { message_id: msgId, allow_sending_without_reply: true },
  })).catch(() => null);
  if (m) setTimeout(() => { api.deleteMessage(s.chatId, m.message_id).catch(() => {}); }, timing.noteMs).unref?.();
}

const linkTo = (s, f, msgId) => `https://t.me/c/${String(s.chatId).replace(/^-100/, '')}/${f.threadId ? `${f.threadId}/` : ''}${msgId}`;

/** Ждёт решения: референс, «результат ниже», ссылка на последнее неразобранное готовое. */
function waiting(api, sid) {
  typingOff(`frame:${sid}`);
  return withFrame(sid, async (s, f) => {
    const und = undecided(s).filter((x) => x.msgId);
    if (f.done || !und.length) return false;
    // Готовое стоит на месте самого рилса — рилс и есть «ждёт решения», его не трогаем.
    if (und.some((x) => x.msgId === f.msgId)) return true;
    const last = und.at(-1);
    const view = `wait:${last.msgId}:${und.length}`;
    if (f.view === view) return true;
    const note = und.length > 1
      ? tr({ ru: `\n⏳ Результаты ниже (${und.length}) — сохраните или отмените каждый.`, en: `\n⏳ The results are below (${und.length}) — save or cancel each.` })
      : tr({ ru: '\n⏳ Результат ниже — сохраните или отмените его.', en: '\n⏳ The result is below — save or cancel it.' });
    const kb = new InlineKeyboard().url(tr({ ru: 'К результату', en: 'To the result' }), linkTo(s, f, last.msgId));
    try {
      await tg(() => api.editMessageMedia(s.chatId, f.msgId, original(f, captionOf(s, f, note)), { reply_markup: kb }));
    } catch (e) {
      console.warn('[frame] «ждёт решения» не показано:', tgText(e));
      return false;
    }
    patch(sid, (x) => { x.view = view; x.at = Date.now(); });
    return true;
  });
}

/**
 * Кнопки под неудачей: «Ещё раз», «Назад» (фотостудия — к вопросу про одежду, одежда — к персонажам, рилс — к экрану
 * замены), «Отмена». У рилса, если видео готово, но до бота не дошло, — ещё «Забрать видео ещё раз» (без новой оплаты).
 */
export function failKb(s) {
  if (isReel(s)) {
    const kb = new InlineKeyboard();
    if (s.unfetched?.taskId) kb.text(tr({ ru: 'Забрать видео ещё раз', en: 'Fetch the video again' }), `refetch:${s.id}`).row();
    kb.text(tr({ ru: 'Ещё раз', en: 'Redo' }), `rretry:${s.id}`).row();
    if (s.analysis) kb.text(tr({ ru: 'Назад', en: 'Back' }), `rback:${s.id}`);
    return kb.text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`);
  }
  const wardrobe = s.kind === 'wardrobe';
  return new InlineKeyboard()
    .text(tr({ ru: 'Ещё раз', en: 'Redo' }), wardrobe ? `wagain:${s.id}` : `pagain:${s.id}`).row()
    .text(tr({ ru: 'Назад', en: 'Back' }), wardrobe ? `pc:${s.id}:${s.frame?.ci || 0}` : `fq:${s.id}`)
    .text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`);
}

/**
 * Не получилось (text — HTML с причиной). По кадру нет неразобранного готового — причина и кнопки в самом кадре;
 * есть (не вышло «Ещё раз») — кадр снова «ждёт решения», причина — заметкой под ним на минуту.
 */
export async function fail(api, sid, text) {
  const s = store.load(sid);
  if (!holds(s)) return false;
  // Переделывали в сообщении с результатом — прежний результат на место; причина — заметкой под ним.
  const at = s.redo?.msgId || null;
  if (at) await redoBack(api, sid);
  if (!undecided(s).length) return inChatLang(s.chatId, () => show(api, sid, 'fail', { text, kb: failKb(s) }));
  await noteUnder(api, s, at || s.frame.msgId, text);
  return waiting(api, sid);
}

// ── «Ещё раз» в сообщении с результатом ───────────────────────────────────

const refOf = (s, x) => ((s.images || []).includes(x) ? `p${x.n}` : `${s.kind === 'wardrobe' ? 'w' : 'v'}${x.n}`);
const byRef = (s, ref) => (ref[0] === 'p' ? s.images : s.results)?.find((x) => x.n === Number(ref.slice(1))) || null;
const was = (r) => (r.video ? InputMediaBuilder.video : r.doc ? InputMediaBuilder.document : InputMediaBuilder.photo)(r.fileId,
  { caption: r.caption || undefined, caption_entities: r.caption ? r.entities : undefined, ...(r.video ? { supports_streaming: true } : {}) });

/**
 * «Ещё раз» нажали под сообщением m. В нём неразобранное готовое этой задачи — запомнить, каким оно было (файл, подпись,
 * кнопки): работа пойдёт в этом сообщении, а если переделать не выйдет — оно вернётся как было. false — в сообщении не
 * готовое («Ещё раз» под неудачей в самом кадре): работа идёт в кадре, как раньше.
 */
export function redoBegin(sid, m) {
  const s = store.load(sid);
  if (!holds(s) || !m?.message_id) return false;
  const item = undecided(s).find((x) => x.msgId === m.message_id);
  const photo = m.photo?.at(-1);
  const video = !photo ? m.video || null : null;
  const file = photo || video || m.document;
  if (!item || !file?.file_id) return false;
  const redo = {
    ref: refOf(s, item), msgId: m.message_id, fileId: file.file_id, doc: !photo && !video, ...(video ? { video: true } : {}), caption: m.caption || '',
    entities: m.caption_entities || [], markup: m.reply_markup || null, view: null, at: Date.now(),
  };
  try { store.update(sid, (x) => { x.redo = redo; }); } catch { return false; }
  return true;
}

/** Прежний результат — на место, с его подписью и кнопками (без замка: зовут уже под ним). true — вернулся или его нет. */
async function backIn(api, s) {
  const r = s.redo;
  if (!r) return false;
  try {
    await tg(() => api.editMessageMedia(s.chatId, r.msgId, was(r), { reply_markup: r.markup || undefined }));
  } catch (e) {
    if (!gone(e)) {
      // Правка не прошла (лимит группы): сообщение осталось заглушкой — уборка вернёт позже (sweep).
      console.warn('[frame] прежний результат не вернулся на место:', tgText(e));
      return false;
    }
  }
  try { store.update(s.id, (x) => { x.redo = null; }); } catch { /* сессию удалили */ }
  return true;
}

/** Переделать не вышло (или бот перезапускали): в сообщении с результатом — снова прежний результат и его кнопки. */
export function redoBack(api, sid) {
  typingOff(`frame:${sid}`);
  return withFrame(sid, (s) => backIn(api, s));
}

/**
 * Переделка удалась: прежний вариант — в «Корзину» с «Сохранить» (как по «Отменить» — ничего не теряется), новый — на
 * его место: put(messageId) ставит новое готовое в сообщение с кнопками. Возвращает id сообщения с новым готовым;
 * null — на месте не вышло, новое вызывающий пришлёт обычным ответом на кадр: прежний не ушёл в «Корзину» — он
 * возвращается на место (станет два результата, как раньше); ушёл, а новое не встало — сообщение убирается.
 */
export function redoPlace(api, sid, put) {
  typingOff(`frame:${sid}`);
  return withFrame(sid, async (s) => {
    const r = s.redo;
    if (!r) return null;
    let trashed = false;
    try {
      const kb = new InlineKeyboard().text(tr({ ru: 'Сохранить', en: 'Save' }), `keep:${sid}:${r.ref}`);
      await group.sendTo(api, s.chatId, 'trash', (to, thread) => {
        const o = { message_thread_id: thread, caption: r.caption || undefined, caption_entities: r.caption ? r.entities : undefined, reply_markup: kb, disable_notification: true };
        if (r.video) return api.sendVideo(to, r.fileId, { ...o, supports_streaming: true });
        return r.doc ? api.sendDocument(to, r.fileId, { ...o, disable_content_type_detection: true }) : api.sendPhoto(to, r.fileId, o);
      });
      trashed = true;
    } catch (e) { console.warn('[frame] прежний вариант не ушёл в «Корзину»:', tgText(e)); }
    if (!trashed) { await backIn(api, s); return null; }
    let ok = false;
    try { ok = !!await tg(() => put(r.msgId)); } catch (e) { console.warn('[frame] новый вариант не встал на место прежнего:', tgText(e)); }
    // Не встало: сообщение с прежним (уже в «Корзине») убрать; если это сам рилс — не удалять, рилс вернётся сам (settle).
    if (!ok && r.msgId !== s.frame?.msgId) await api.deleteMessage(s.chatId, r.msgId).catch(() => {});
    try {
      store.update(sid, (x) => {
        const old = byRef(x, r.ref);
        if (old && !old.decision) old.decision = 'dropped';
        x.redo = null;
        if (!ok && x.frame && r.msgId === x.frame.msgId) { x.frame.view = 'work'; x.frame.result = null; }
        if (!ok) x.trail = (x.trail || []).filter((id) => id !== r.msgId);
      });
    } catch { /* сессию удалили */ }
    return ok ? r.msgId : null;
  });
}

/** Пометка на уже отпущенном кадре: результат сохранили позже (из «Корзины»). Кадр занят другой задачей — ей и нести. */
function lateMark(api, sid) {
  return withFrame(sid, async (s, f) => {
    patch(sid, (x) => { x.used = true; });
    const other = holderOf(s.chatId, f.msgId);
    if (other && other.id !== sid) { patch(other.id, (x) => { x.used = true; }); return true; }
    try {
      await tg(() => api.editMessageCaption(s.chatId, f.msgId, { ...captionOf(s, f, f.video ? '' : mark()), reply_markup: freeKb(s, f) }));
    } catch (e) { if (!gone(e)) console.warn('[frame] пометка не поставлена:', tgText(e)); }
    return true;
  });
}

/**
 * Привести кадр в порядок по делам задачи: идёт генерация или выбор — не трогать; есть неразобранное готовое — «ждёт
 * решения»; всё решено — свободен (с пометкой, если хоть что-то сохранили). Зовут после готового, после «Сохранить» /
 * «Отменить» и после уборки брошенной задачи (src/bot/tasks.js).
 */
export async function settle(api, sid) {
  const s = store.load(sid);
  if (!s?.frame || busy(s)) return undefined;
  const f = s.frame;
  if (f.done) return anySaved(s) && !f.used ? lateMark(api, sid) : undefined;
  if (undecided(s).length) return waiting(api, sid);
  if (['pick', 'mode', 'fail'].includes(f.view)) return undefined; // идёт выбор
  return free(api, sid);
}

/** «Отмена» на шаге выбора или под неудачей: кадр свободен, задача закрыта. false — сейчас отменять нечего. */
export async function cancel(api, sid) {
  const s = store.load(sid);
  if (!choosing(s)) return false;
  // Рилс — заготовка, по нему будут другие замены: он снова «готов», не «отменён».
  store.update(sid, (x) => { x.step = isReel(x) ? 'ready' : 'cancelled'; x.trail = (x.trail || []).filter((id) => id !== x.frame.msgId); if (isReel(x)) x.pendingCharacterId = null; });
  return free(api, sid);
}

/** Кнопки под готовым по кадру: «Сохранить», «Отменить» и «Ещё раз» (again — её callback_data). */
export const resultKb = (s, ref, again) => new InlineKeyboard()
  .text(tr({ ru: 'Сохранить', en: 'Save' }), `keep:${s.id}:${ref}`).text(tr({ ru: 'Отменить', en: 'Cancel' }), `drop:${s.id}:${ref}`).row()
  .text(tr({ ru: 'Ещё раз', en: 'Redo' }), again);

/** Куда слать готовое по кадру: ответом на кадр, в его тему. */
export const replyOpts = (s) => ({
  ...(s.frame?.threadId ? { message_thread_id: s.frame.threadId } : {}),
  reply_parameters: { message_id: s.frame.msgId, allow_sending_without_reply: true },
});

/**
 * Уборка: выбор, брошенный на час (персонаж, образ, одежда, неудача без ответа), — кадр свободен; кадр, который не
 * удалось вернуть раньше, — ещё попытка. Генерацию и неразобранное готовое не трогает (его через сутки уберёт уборка
 * задач — тогда кадр освободит settle).
 */
export async function sweep(api) {
  for (const s of store.all()) {
    // Сообщение с результатом осталось заглушкой (переделка оборвалась, правка не прошла) — прежний результат на место.
    if (holds(s) && !busy(s) && s.redo && Date.now() - (s.redo.at || 0) > timing.noteMs) await redoBack(api, s.id).catch((e) => console.warn('[frame] уборка:', tgText(e)));
    // Готовое на месте рилса сутки без решения — в «Корзину» с «Сохранить», рилс свободен.
    const here = !busy(s) && !s.redo ? resultIn(s) : null;
    if (here && Date.now() - (s.frame.at || 0) > timing.resultMs) { await abandonResult(api, s.id).catch((e) => console.warn('[frame] уборка:', tgText(e))); continue; }
    if (!holds(s) || busy(s) || undecided(s).length) continue;
    const f = s.frame;
    const stale = Date.now() - (f.at || 0) > timing.abandonMs;
    if (f.pending === 'free' || (stale && ['pick', 'mode', 'fail', 'work'].includes(f.view)) || f.view?.startsWith('wait:')) {
      if (['pick', 'mode', 'fail'].includes(f.view)) { try { store.update(s.id, (x) => { x.step = isReel(x) ? 'ready' : 'cancelled'; }); } catch { /* сессию удалили */ } }
      await free(api, s.id).catch((e) => console.warn('[frame] уборка:', tgText(e)));
    }
  }
}

/**
 * После перезапуска бота: генерация, которая шла по кадру, оборвана — в кадре причина и «Ещё раз» (или «ждёт решения»,
 * если по нему лежит неразобранное готовое). interrupted(s) — текст причины (HTML).
 */
export async function resume(api, interrupted) {
  for (const s of store.all()) {
    // Готовое на месте рилса, а в подписи остался шаг (сохранение оборвал перезапуск) — снова готовое с кнопками.
    if (isReel(s) && !busy(s) && !s.redo && s.frame?.view === 'work' && resultIn(s)) {
      await inChatLang(s.chatId, () => resultBack(api, s.id)).catch((e) => console.warn('[frame] после перезапуска:', tgText(e)));
      continue;
    }
    if (!holds(s) || !busy(s) || s.job || isReel(s)) continue; // рилс — своё продолжение (src/sections/reels/run.js, resume)
    try {
      const upd = store.update(s.id, (x) => { x.step = x.kind === 'wardrobe' ? 'pick' : 'choose_mode'; });
      await inChatLang(upd.chatId, () => fail(api, upd.id, interrupted(upd)));
    } catch (e) { console.warn('[frame] после перезапуска:', tgText(e)); }
  }
}

/** Брошенное готовое на месте рилса: копия в «Корзину» с «Сохранить», готовое — «отменено», рилс свободен. */
async function abandonResult(api, sid) {
  const ok = await inChatLang(store.load(sid)?.chatId, () => withFrame(sid, async (s, f) => {
    const it = resultIn(s);
    if (!it) return false;
    const ref = refOf(s, it);
    const kb = new InlineKeyboard().text(tr({ ru: 'Сохранить', en: 'Save' }), `keep:${sid}:${ref}`);
    try {
      await group.sendTo(api, s.chatId, 'trash', (to, thread) => api.copyMessage(to, s.chatId, f.msgId,
        { message_thread_id: thread, reply_markup: kb, disable_notification: true }));
    } catch (e) {
      if (!gone(e) && !/message to copy not found/i.test(tgText(e))) { console.warn('[frame] брошенное готовое не ушло в «Корзину»:', tgText(e)); return false; }
    }
    try { store.update(sid, (x) => { const y = byRef(x, ref); if (y && !y.decision) y.decision = 'dropped'; }); } catch { return false; }
    return true;
  }));
  return ok ? settle(api, sid) : false;
}

/** Только для проверок: забыть, что помнится в памяти. */
export const reset = () => { index = null; tails.clear(); };
