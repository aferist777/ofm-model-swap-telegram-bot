// Настройки из окружения (.env: ключи и токены). Скрипты запускаются с `node --env-file=.env`.
// Модели агентов задаются не здесь, а лесенками (src/core/ladders.js) и галочками в «Настройки».
//
// Один код — много ботов (план, раздел 11, этап 3, 2026-12-03). Без BOT_HOME — бот владельца, как раньше: .env, data/,
// tmp/ в папке проекта. С BOT_HOME=bots/<бот> — бот пользователя: свои данные (<бот>/data), рабочие файлы (<бот>/tmp)
// и свой файл ключей <бот>/bot.env. Токен, владелец, язык, ключи kie.ai, Google, Claude и R2 бот пользователя берёт
// ТОЛЬКО из своего bot.env (OWN): ключей владельца из окружения он не увидит, даже если их ему передали. Значения
// в bot.env зашифрованы мастер-ключом владельца (MASTER_KEY, src/core/secret.js). Общие на всех — yt-dlp и кэш (cache/).
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { open } from './secret.js';

//
// Отдельная программа у пользователя (план, раздел 12, этап 2, 2026-12-05): собранный exe — всё рядом с ним (data/,
// tmp/, cache/, vendor/ и файл настроек bot.env, значения — без шифрования: это папка самого пользователя). Пути — от
// места exe, не от исходника (исходник внутри exe — виртуальный, туда не писать). Из исходников тот же режим —
// BOT_DIR=<папка> (проверки). Токен — в окне программы при первом запуске, владелец — первый нажавший «Старт»
// (src/bot/firstrun.js).
/** Программа собрана в один файл: запущен не node, а сам exe. */
export const PACKAGED = !/^(node|nodejs|bun|deno)(\.exe)?$/i.test(path.basename(process.execPath));
// В собранном exe исходника на диске нет (import.meta.url пуст) — корень проекта = папка exe.
const SRC_URL = typeof import.meta.url === 'string' ? import.meta.url : '';
export const ROOT = SRC_URL && !PACKAGED ? path.resolve(path.dirname(fileURLToPath(SRC_URL)), '..', '..') : path.dirname(process.execPath);
const dirArg = String(process.env.BOT_DIR || '').trim();
/** Отдельная программа: собранный exe или BOT_DIR (npm run bot — из исходников). */
export const IS_STANDALONE = PACKAGED || !!dirArg;
const homeArg = String(process.env.BOT_HOME || '').trim();
/** Бот со своим файлом настроек (не бот владельца): bots/<бот> у владельца (BOT_HOME) или отдельная программа. */
export const IS_INSTANCE = !!homeArg || IS_STANDALONE;
/** Папка этого бота: бот владельца — папка проекта, bots/<бот> (BOT_HOME), отдельная программа — папка exe (BOT_DIR). */
export const HOME = PACKAGED ? path.dirname(process.execPath)
  : dirArg ? path.resolve(ROOT, dirArg)
    : homeArg ? path.resolve(ROOT, homeArg) : ROOT;
export const DATA_DIR = path.join(HOME, 'data');
export const TMP_DIR = path.join(HOME, 'tmp');
/** Кэш (обновляемый yt-dlp): у отдельной программы — свой, у ботов владельца — общий. */
export const CACHE_DIR = path.join(IS_STANDALONE ? HOME : ROOT, 'cache');
/** Программы из комплекта (yt-dlp): у exe — распакованы рядом с ним (этап 3), иначе — из проекта. */
export const VENDOR_DIR = path.join(PACKAGED ? HOME : ROOT, 'vendor');
/** Файл ключей этого бота: .env владельца (проект), bots/<бот>/bot.env или bot.env рядом с программой. */
export const ENV_FILE = IS_INSTANCE ? path.join(HOME, 'bot.env') : path.join(ROOT, '.env');

/** Что у бота пользователя только своё — из bot.env, никогда из окружения. */
export const OWN = ['TELEGRAM_BOT_TOKEN', 'OWNER_ID', 'BOT_LANG', 'KIE_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY',
  'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PREFIX', 'APIFY_TOKEN'];

function readOwn() {
  try { return parseEnv(fs.readFileSync(ENV_FILE, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT' && IS_STANDALONE) return {}; // первый запуск программы: файла ещё нет, токен спросит окно
    if (e.code === 'ENOENT') throw new Error(`Нет файла бота: ${ENV_FILE}`);
    throw e;
  }
}
const own = IS_INSTANCE ? readOwn() : null;

const raw = (name) => (own && OWN.includes(name) ? own[name] : process.env[name]);
const env = (name, fallback = '') => {
  const v = String(raw(name) ?? fallback).trim();
  try { return open(v, process.env.MASTER_KEY); } catch (e) {
    console.error(`[config] ${name}: ${e.message}`);
    return '';
  }
};

export const config = {
  telegramToken: env('TELEGRAM_BOT_TOKEN'),
  ownerId: env('OWNER_ID'),
  kieKey: env('KIE_API_KEY'),
  googleKey: env('GOOGLE_API_KEY'),
  anthropicKey: env('ANTHROPIC_API_KEY'), // Claude для текстов (2026-11-28); нет — лесенка Claude пропускается
  r2: {
    account: env('R2_ACCOUNT_ID'),
    key: env('R2_ACCESS_KEY_ID'),
    secret: env('R2_SECRET_ACCESS_KEY'),
    bucket: env('R2_BUCKET'),
    prefix: env('R2_PREFIX', 'reel-swap/'),
  },
  ytdlpPath: env('YTDLP_PATH'),
  lang: env('BOT_LANG', 'ru').toLowerCase(), // язык бота: ru | en (src/core/i18n.js)
  // Платформу (PLATFORM=1: группы чужих людей по доступу, их ключи kie.ai) убрали 2026-12-12 (решение владельца) —
  // бот только одного владельца; PLATFORM в bot.env больше не читается. Код — docs/archive/platform-2026-12-12.
  // Apify (владелец 2026-12-05): скачивание Instagram — src/prepare/apify.js; нет ключа — только yt-dlp.
  apifyToken: env('APIFY_TOKEN'),
};

/** Бросает понятную ошибку, если не задана нужная переменная. */
export function need(...names) {
  const missing = names.filter((n) => !env(n));
  if (missing.length) throw new Error(`В ${path.basename(ENV_FILE)} не заполнено: ${missing.join(', ')}`);
}

/** Каких переменных нет (без ошибки) — бот пользователя запускается и без ключей, их попросит мастер. */
export const missing = (...names) => names.filter((n) => !env(n));
