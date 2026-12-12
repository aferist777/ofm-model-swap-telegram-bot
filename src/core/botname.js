// Ник бота и ссылка на личный чат с ним (владелец 2026-12-06: в группе вместо «/start» — ссылка на бота: /start в
// группе нажимается и заново разворачивает её, а ключ kie.ai и настройки пользователя — в личном чате).
// Ник узнаётся при запуске (src/bot/index.js) и из каждого обновления (src/bot/app.js); пока не узнан — ссылки нет,
// тексты обходятся словами.
let name = '';

export const setBotUsername = (u) => { if (u) name = String(u).replace(/^@/, ''); };
export const botUsername = () => name;

/**
 * Ссылка на личный чат с ботом ('' — ник ещё не известен). payload — что открыть сразу: 'key' — экран «Ключ kie.ai»
 * (Telegram покажет кнопку «Запустить» и пришлёт боту «/start key»).
 */
export const botLink = (payload = '') => (name ? `https://t.me/${name}${payload ? `?start=${payload}` : ''}` : '');
