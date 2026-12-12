// Журнал в файл (этап Б, 2026-12-07): всё, что бот пишет в окно (console.log / warn / error), — ещё и в
// logs/bot.log рядом с программой, с временем. Окно закрыли или бот «молчал» — видно, что было. Файл не растёт без
// конца: больше 5 МБ — bot.log становится bot.1.log, прежние сдвигаются, самый старый (bot.3.log) затирается.
// Токен бота в строке заменяется на «<токен>» (ключи бот и так пишет только последними знаками).
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';

/** Размер одного файла и сколько прежних хранить. Проверки ставят меньше. */
export const limits = { maxBytes: 5 * 1024 * 1024, keep: 3 };

const TOKEN = /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g;
const two = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

let file = null;
let size = 0;
const old = (i) => file.replace(/\.log$/, `.${i}.log`);

function rotate() {
  for (let i = limits.keep - 1; i >= 1; i--) if (fs.existsSync(old(i))) fs.renameSync(old(i), old(i + 1));
  fs.renameSync(file, old(1));
  size = 0;
}

/** Строка в журнал (level: «·» обычная, «!» предупреждение, «✗» ошибка). Сбой записи бота не роняет. */
export function write(level, args) {
  if (!file) return;
  try {
    const line = `${stamp()} ${level} ${util.format(...args).replace(TOKEN, '<токен>')}\n`;
    const bytes = Buffer.byteLength(line);
    if (size && size + bytes > limits.maxBytes) rotate();
    fs.appendFileSync(file, line);
    size += bytes;
  } catch { /* диск полон, файл занят — работаем без журнала */ }
}

let hooked = false;
/** Вести журнал в папке dir (файл bot.log). Возвращает путь к файлу или null — папку не создать. */
export function startLog(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'bot.log');
    size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  } catch { file = null; return null; }
  if (!hooked) {
    hooked = true;
    for (const [name, level] of [['log', '·'], ['info', '·'], ['warn', '!'], ['error', '✗']]) {
      const out = console[name].bind(console);
      console[name] = (...args) => { out(...args); write(level, args); };
    }
  }
  return file;
}

/** Только для проверок: перестать писать в файл. */
export const stopLog = () => { file = null; size = 0; };
