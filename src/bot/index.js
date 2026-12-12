// Telegram-бот. Запуск: npm start (локально, long polling — публичный адрес не нужен).
// Сам бот собирается из разделов в src/bot/app.js; здесь — только запуск, доведение задач после перезапуска и уборка
// брошенных задач группы в «Корзину» (раз в полчаса, src/bot/tasks.js).
// Тот же файл запускает бота в своей папке (BOT_HOME=bots/<id>): такой бот стартует и без ключа kie.ai — его пришлёт
// владелец бота (мастер /setup); yt-dlp обновляет бот владельца. (Запуск ботов пользователей основным ботом-лаунчером
// убран 2026-12-05; платформа — группы чужих людей в боте владельца — убрана 2026-12-12: бот только одного
// владельца, код платформы — docs/archive/platform-2026-12-12.)
// И отдельную программу у пользователя (exe или BOT_DIR, план, раздел 12, этап 2): нет токена — спросить в окне, нет
// хозяина — хозяин тот, кто первым нажмёт «Старт» (src/bot/firstrun.js); yt-dlp она обновляет сама.
// Обновления принимает grammY runner (2026-12-07): чаты обрабатываются одновременно, внутри чата — по порядку
// (src/core/queue.js); bot.start() разбирал всё по одному — пока у одного шло развёртывание, бот молчал для всех.
// Всё, что бот пишет в окно, — ещё и в logs/bot.log рядом с программой (src/core/log.js).
// Без await на верхнем уровне: из этого файла собирается exe (scripts/build/build.js), а там формат CommonJS.
import path from 'node:path';
import { run as runUpdates } from '@grammyjs/runner';
import { config, need, missing, IS_INSTANCE, IS_STANDALONE, HOME } from '../core/config.js';
import { startLog } from '../core/log.js';
import { update as updateYtdlp } from '../prepare/ytdlp.js';
import { createBot, resumeAll, ensurePult, COMMANDS } from './app.js';
import { startSweeper } from './tasks.js';
import * as group from './group.js';
import * as files from '../core/files.js';
import { startCleanup } from '../core/cleanup.js';
import { restore as restoreFromTelegram } from './media.js';
import { ensureToken, ownerHint, fatal } from './firstrun.js';
import { setBotUsername } from '../core/botname.js';


const TOKEN_CHANGED = 'Если токен меняли в @BotFather — запустите программу с --token.';

async function main() {
  const logFile = startLog(path.join(HOME, 'logs'));
  if (logFile) console.log(`[bot] журнал: ${logFile}`);
  // Ошибка в фоновой работе, которую никто не ждал, — в журнал, бот работает дальше (раньше такая роняла программу).
  process.on('unhandledRejection', (e) => console.error('[bot] необработанная ошибка:', e));
  if (IS_STANDALONE) {
    await ensureToken();
    if (missing('KIE_API_KEY').length) console.log('[bot] ключа kie.ai ещё нет — бот попросит его в Telegram после «Старт»');
  } else if (IS_INSTANCE) {
    need('TELEGRAM_BOT_TOKEN', 'OWNER_ID');
    if (!process.env.MASTER_KEY) console.warn('[bot] MASTER_KEY не задан — ключи в bot.env не расшифровать');
    const miss = missing('KIE_API_KEY');
    if (miss.length) console.warn(`[bot] ещё нет ключей: ${miss.join(', ')} — генерации не заработают, пока их не пришлют`);
  } else {
    need('TELEGRAM_BOT_TOKEN', 'OWNER_ID', 'KIE_API_KEY');
  }

  const bot = createBot();
  try {
    await bot.api.setMyCommands(COMMANDS);
    // Ник бота — до первых сообщений: пульты групп при запуске обновляются уже со ссылкой на личный чат с ботом.
    bot.botInfo = await bot.api.getMe();
    setBotUsername(bot.botInfo.username);
  } catch (e) {
    if (!IS_STANDALONE) throw e;
    throw new Error(`Telegram не принял запуск: ${e.description || e.message}. ${TOKEN_CHANGED}`);
  }
  if (!IS_INSTANCE || IS_STANDALONE) void updateYtdlp('start');
  resumeAll(bot.api);
  startSweeper(bot.api);
  // Медиа на диске — не дольше часа (src/core/cleanup.js); удалённый файл понадобился — из Telegram (src/bot/media.js).
  files.setRestorer(restoreFromTelegram);
  startCleanup();
  void ensurePult(bot.api);
  // Темы групп — с нынешними названиями и подсказками (этап К переименовал темы; без изменений — ни одного запроса).
  void group.refreshTopics(bot.api).then((n) => { if (n) console.log(`[group] темы переименованы: ${n}`); }).catch((e) => console.warn('[group] темы при запуске:', e.description || e.message));
  // Как у bot.start(): обновления берём опросом; вебхук, если его кто-то ставил, — снять.
  try { await bot.api.deleteWebhook(); } catch (e) {
    if (IS_STANDALONE) throw new Error(`${e.description || e.message}. ${TOKEN_CHANGED}`);
    throw e;
  }
  const me = bot.botInfo;
  const runner = runUpdates(bot);
  console.log(`[bot] @${me.username} запущен${IS_INSTANCE ? ` (папка ${HOME})` : ''}: владелец ${config.ownerId || 'ещё не назначен'} и админы подключённых групп`);
  if (IS_STANDALONE) {
    if (!config.ownerId) console.log(ownerHint(me.username).join('\n'));
    console.log('Бот работает, пока открыто это окно. · The bot runs while this window is open.');
  }
  // Приём обновлений остановился сам (токен отозван; запущена вторая копия бота — 409) — программа закрывается с
  // объяснением, как и раньше. Сетевые сбои runner пережидает и повторяет сам.
  runner.task()?.catch((e) => {
    if (IS_STANDALONE) return fatal(new Error(`${e.description || e.message}. ${TOKEN_CHANGED}`));
    console.error('[bot] приём обновлений остановлен:', e.description || e.message);
    return process.exit(1);
  });
}

// reels-bot --check — самопроверка без Telegram (src/bot/selfcheck.js): код выхода 0 — программы на месте.
const run = process.argv.includes('--check')
  ? import('./selfcheck.js').then(({ selfCheck }) => selfCheck()).then((ok) => process.exit(ok ? 0 : 1))
  : main();
run.catch((e) => {
  if (IS_STANDALONE) return fatal(e);
  console.error(e);
  process.exit(1);
});
