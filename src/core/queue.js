// Очередь обновлений и фоновые работы (этап Б, 2026-12-07; владелец: «придёт одновременно 10 пользователей — они не
// должны ждать друг друга»). До этого бот разбирал всё по одному: пока у одного разворачивалась группа (≈ 20 с),
// молчал для всех. Теперь обновления принимает grammY runner (src/bot/index.js) — разные чаты обрабатываются
// одновременно, а внутри одного чата — по порядку (sequential): два нажатия в одной группе не наступают друг на друга.
// Долгое внутри чата (развёртывание, «Сохранить», уборка переписки в «Корзину») уходит в фон (background) — чат на это
// время тоже отвечает; одна и та же работа дважды не запускается (single).
// Место и язык обработки живут в AsyncLocalStorage (src/core/place.js, i18n.js) — фоновая работа их наследует.
import { AsyncLocalStorage } from 'node:async_hooks';

/** Пороги для журнала: обновление долго ждало своей очереди / обработчик долго работал. Проверки ставят свои. */
export const timing = { slowWaitMs: 3000, slowWorkMs: 15000 };

const lane = new AsyncLocalStorage(); // { key, active } — идёт обработка обновления этого чата
const tails = new Map(); // ключ → хвост очереди (обещание последнего обновления)

/**
 * Промежуточный обработчик: обновления с одним ключом (чат) — строго по очереди, с разными — одновременно.
 * Обработку, начатую изнутри обработчика того же чата (перенос сообщения из темы в General зовёт bot.handleUpdate),
 * пропускает сразу: она — часть той же очереди, иначе ждала бы сама себя.
 */
export function sequential(keyOf) {
  return (ctx, next) => {
    const key = keyOf(ctx);
    if (key == null) return next();
    const cur = lane.getStore();
    if (cur?.active && cur.key === key) return next();
    const token = { key, active: true };
    const queuedAt = Date.now();
    const run = (tails.get(key) || Promise.resolve()).then(async () => {
      const startedAt = Date.now();
      if (startedAt - queuedAt > timing.slowWaitMs) console.warn(`[очередь] чат ${key}: обновление ждало ${Math.round((startedAt - queuedAt) / 1000)} с`);
      try { return await lane.run(token, next); } finally {
        token.active = false; // таймеры и фоновые работы, начатые отсюда, — уже не «внутри обработчика»
        if (Date.now() - startedAt > timing.slowWorkMs) console.warn(`[очередь] чат ${key}: обработчик работал ${Math.round((Date.now() - startedAt) / 1000)} с`);
      }
    });
    const tail = run.catch(() => {});
    tails.set(key, tail);
    void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
  };
}

const jobs = new Set();
/**
 * Долгая работа — в фон: обработчик возвращается сразу, чат отвечает дальше. Ошибка — в журнал (what — что делали).
 * Место и язык — те же, что у вызвавшего.
 */
export function background(what, fn) {
  const p = Promise.resolve().then(fn).catch((e) => { console.error(`[фон] ${what}:`, e); });
  jobs.add(p);
  void p.finally(() => jobs.delete(p));
}

/** Дождаться всех фоновых работ (проверки; перед остановкой). */
export async function idle() {
  while (jobs.size) await Promise.allSettled([...jobs]);
}

const running = new Map();
/** Одна работа на ключ: пока она идёт, повторный вызов получает её же обещание (вторая не начинается). */
export function single(key, fn) {
  const cur = running.get(key);
  if (cur) return cur;
  const p = Promise.resolve().then(fn).finally(() => running.delete(key));
  running.set(key, p);
  return p;
}
/** Идёт ли работа с этим ключом. */
export const isRunning = (key) => running.has(key);
