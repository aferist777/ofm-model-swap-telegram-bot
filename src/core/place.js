// Где идёт работа (решение владельца 2026-12-02: задача идёт там, где её начали). Место — чат и тема группы, откуда
// пришло сообщение или нажатие, и задача (сессия), к которой относится то, что бот пишет дальше. Живёт на время
// обработки и во всех фоновых шагах, начатых из неё (AsyncLocalStorage): бот отвечает в ту же тему, а его сообщения
// записываются в переписку задачи — когда задачу разобрали, переписка уезжает в «Корзину» (src/bot/tasks.js).
//   { chatId, threadId, track, sid, incoming, userId, archive }
//   track    — место в подключённой группе: переписку записываем (в личном чате — нет);
//   incoming — id сообщения владельца, с которого началась обработка;
//   userId   — кто пишет или нажимает (владелец или админ группы, 2026-12-03);
//   archive  — выкладка в архивные темы и «Корзину»: такие сообщения в переписку не попадают.
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

const als = new AsyncLocalStorage();

/** Текущее место или null (вне обработки сообщений — скрипты, проверки). */
export const here = () => als.getStore() || null;

export const runIn = (place, fn) => als.run(place, fn);

/** Выкладка в архив: в переписку задачи не записывается и в тему задачи не перенаправляется. */
export const asArchive = (fn) => als.run({ archive: true }, fn);

/**
 * Место «группа chatId целиком» — для того, что бот делает в группе сам, не по сообщению из неё (пульт, развёртывание):
 * General, без задачи (в переписку ничего не пишется), кнопка под служебным сообщением — «Закрыть», как везде в группе.
 */
export const groupPlace = (chatId) => ({ chatId, threadId: null, track: true, sid: null, incoming: [] });

/** Дальше в этом потоке бот пишет по задаче sid. */
export function bindTask(sid) {
  const p = als.getStore();
  if (p && !p.archive) p.sid = sid;
}

/** Это место — в чате chatId (а не, например, выкладка в другой чат). */
export const isHere = (chatId) => { const p = als.getStore(); return !!p && !p.archive && Number(p.chatId) === Number(chatId); };

/** Тема текущего места в чате chatId (null — General группы или личный чат). */
export const threadHere = (chatId) => (isHere(chatId) ? als.getStore().threadId || null : null);

/**
 * Ключ «текущей сессии»: чат, а в теме группы — чат и тема (у каждой темы своя текущая задача). У админа группы
 * (не владельца, 2026-12-03) — ещё и он сам: двое в одной теме не перехватывают друг у друга фото и текст, которых
 * ждёт задача. У владельца ключ прежний — его текущие задачи после обновления на месте.
 */
export function placeKey(chatId) {
  const t = threadHere(chatId);
  const base = t ? `${chatId}:${t}` : String(chatId);
  const u = isHere(chatId) ? als.getStore().userId : null;
  return u && String(u) !== String(config.ownerId) ? `${base}:u${u}` : base;
}
