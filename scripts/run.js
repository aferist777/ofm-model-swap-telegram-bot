// Запуск из исходников как отдельная программа: всё бота — в папке bot/ рядом (data/, tmp/, cache/, logs/, bot.env).
// Первый раз спросит токен в терминале; хозяин — тот, кто первым нажмёт «Старт» в Telegram (src/bot/firstrun.js).
// Другая папка — BOT_DIR=<папка>.
//   npm run bot
// Run from source as a standalone program: everything lives in ./bot (or BOT_DIR). Asks for the token on first run;
// the first person to tap "Start" in Telegram becomes the owner.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.BOT_DIR = path.resolve(ROOT, String(process.env.BOT_DIR || '').trim() || 'bot');
fs.mkdirSync(process.env.BOT_DIR, { recursive: true });
// Режим выбирается при загрузке src/core/config.js — поэтому импорт только после BOT_DIR.
await import('../src/bot/index.js');
