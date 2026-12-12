// Первый запуск отдельной программы у пользователя (план, раздел 12, этап 2; решения владельца 2026-12-05).
// 1. Токен бота — в окне программы (Windows) или в терминале (сервер): «вставьте токен из @BotFather». Не похоже на
//    токен или Telegram не принял — спросить снова; нет связи — сказать и спросить снова. Принят — в bot.env рядом с
//    программой, дальше не спрашивается. Сменить — запустить с --token.
// 2. Хозяин — первый, кто нажал «Старт» в личном чате с ботом (решение владельца 2026-12-12: «пользователь просто
//    запускает бота… нажимает старт… бот полностью пользователя»; раньше был код из окна). OWNER_ID — в bot.env, дальше
//    не меняется. Ник нового бота знает только тот, кто его создал, — окно показывает ссылку на бота. До хозяина: в
//    личном чате на всё, кроме «Старт», — «нажмите /start», в группах — тишина.
// Тексты окна и ответов до владельца — сразу по-русски и по-английски: язык бота ещё не выбран.
// Окно Windows закрывается при выходе — при ошибке программа ждёт Enter, чтобы текст можно было прочитать.
import readline from 'node:readline';
import path from 'node:path';
import { config, PACKAGED, ENV_FILE } from '../core/config.js';
import { saveEnv } from '../core/keys.js';

const TOKEN_RE = /^\d{5,}:[\w-]{30,}$/;
const say = (out, ...lines) => { for (const l of lines) out.write(`${l}\n`); };

/** Проверка токена (getMe): { ok: true, username } или { ok: false, network } — network: Telegram не ответил. */
export async function checkToken(token) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(15_000) });
    const j = await res.json().catch(() => ({}));
    if (j?.ok) return { ok: true, username: j.result?.username || '' };
    return { ok: false, network: !j?.error_code || j.error_code >= 500 || j.error_code === 429 };
  } catch {
    return { ok: false, network: true };
  }
}

/**
 * Токен бота: есть и сменить не просили (--token) — он; иначе — спросить в окне и сохранить в bot.env. Окна нет
 * (служба, вывод в файл) — ошибка с подсказкой. input / output / check / interactive — для проверок.
 */
export async function ensureToken({
  force = process.argv.includes('--token'), input = process.stdin, output = process.stdout, check = checkToken,
  interactive = !!process.stdin.isTTY,
} = {}) {
  if (config.telegramToken && !force) return config.telegramToken;
  if (!interactive) {
    throw new Error(`Нет токена бота. Запустите программу один раз в окне или терминале — она спросит токен и сохранит его (${ENV_FILE}).`
      + ' · No bot token. Run the program once in a window or terminal — it will ask for the token and save it.');
  }
  say(output, '', '── Первый запуск · First launch ──',
    'Вставьте токен бота из @BotFather и нажмите Enter (в окне Windows вставка — правой кнопкой мыши).',
    'Paste your bot token from @BotFather and press Enter (in a Windows window paste with a right click).');
  const rl = readline.createInterface({ input, terminal: false });
  try {
    output.write('> ');
    for await (const raw of rl) {
      const token = raw.trim();
      if (!TOKEN_RE.test(token)) {
        say(output, '✗ Это не похоже на токен — он выглядит так: 123456789:AAH… Скопируйте его из @BotFather целиком.',
          '✗ This does not look like a token — it looks like 123456789:AAH… Copy it from @BotFather in full.');
        output.write('> ');
        continue;
      }
      say(output, '… проверяю · checking');
      const r = await check(token);
      if (r.ok) {
        saveEnv({ TELEGRAM_BOT_TOKEN: token });
        config.telegramToken = token;
        say(output, `✓ Бот @${r.username} — токен сохранён рядом с программой (${path.basename(ENV_FILE)}), больше спрашивать не буду.`,
          `✓ Bot @${r.username} — the token is saved next to the program, I will not ask again.`, '');
        return token;
      }
      say(output, r.network
        ? '✗ Нет связи с Telegram — проверьте интернет и вставьте токен ещё раз. · No connection to Telegram — check the internet and paste the token again.'
        : '✗ Telegram не принял токен — скопируйте его целиком: @BotFather → /mybots → ваш бот → API Token. · Telegram did not accept the token — copy it in full: @BotFather → /mybots → your bot → API Token.');
      output.write('> ');
    }
    throw new Error('Токен не введён — окно закрыто. · No token entered.');
  } finally {
    rl.close();
  }
}

// ── хозяин — первый «Старт» ───────────────────────────────────────────────

/** Строки для окна: как стать хозяином. */
export const ownerHint = (username) => [
  '',
  '── Хозяин бота · Bot owner ──',
  `Откройте бота в Telegram и нажмите «Старт»: https://t.me/${username} — кто нажмёт первым, тот и хозяин.`,
  `Open the bot in Telegram and tap “Start”: https://t.me/${username} — whoever taps first becomes the owner.`,
  '',
];

const NOT_SET = '🔒 Бот ещё не настроен. Если это ваш бот — нажмите /start.\n'
  + '🔒 This bot is not set up yet. If it is yours — tap /start.';

/** /start (или /start@бот, с параметром или без). */
const isStart = (text) => /^\/start(?:@\w+)?(?:\s|$)/i.test(text);

/**
 * Пока хозяина нет: «Старт» в личном чате — хозяин записан (OWNER_ID в bot.env) и дальше обычный /start
 * (ctx.justClaimed — приветствие хозяину); остальное в личном чате — «нажмите /start»; вне личного чата — тишина.
 * Хозяин есть — пропускает всё дальше.
 */
export function claimMiddleware() {
  return async (ctx, next) => {
    if (config.ownerId) return next();
    if (ctx.chat?.type !== 'private' || !ctx.from || ctx.from.is_bot) return undefined;
    if (ctx.callbackQuery) return ctx.answerCallbackQuery({ text: NOT_SET, show_alert: true }).catch(() => {});
    if (!isStart(String(ctx.message?.text || '').trim())) return ctx.reply(NOT_SET).catch(() => {});
    const id = ctx.from.id;
    saveEnv({ OWNER_ID: String(id) });
    config.ownerId = String(id);
    console.log(`[bot] хозяин бота — первый «Старт»: ${[ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ')} (id ${id})`);
    ctx.justClaimed = true;
    return next();
  };
}

/** Ошибка запуска программы: текст — в окно; у exe окно ждёт Enter, чтобы не закрылось сразу. */
export async function fatal(e) {
  console.error(`✗ ${e?.message || e}`);
  if (PACKAGED && process.stdin.isTTY) {
    console.error('Нажмите Enter, чтобы закрыть окно · Press Enter to close');
    await new Promise((r) => { process.stdin.once('data', r); });
  }
  process.exit(1);
}
