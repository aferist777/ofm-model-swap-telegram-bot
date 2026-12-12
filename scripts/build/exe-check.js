// Проверка собранного exe (план, раздел 12, этап 3) — настоящий файл из dist/, без трат. Копия папки сборки — в
// tmp/tests/exe-check/<метка>/; запуск — из другой папки (пути должны браться от места exe, не от текущей папки).
// Копию прогон убирает за собой (владелец 2026-12-06: «удаляем и учим»): это 247 МБ на запуск, за 17 прогонов набежало
// 4,2 ГБ. Нужна копия для разбора — запуск с --keep.
// Проверяет: --check (папка exe, ffmpeg / ffprobe / yt-dlp рядом находятся и запускаются); без токена и без окна —
// выход с подсказкой, data/ — рядом с exe; токен из окружения не берётся (только bot.env); выдуманный токен в bot.env —
// «Telegram не принял запуск» и выход. Linux-сборку здесь не запустить — её проверяют на сервере: ./reels-bot --check.
//   npm run exe-check [-- --keep]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const SRC = path.join(ROOT, 'dist', `reels-bot-${PKG.version}-win-x64`);
if (!fs.existsSync(path.join(SRC, 'reels-bot.exe'))) { console.error('Нет сборки — сначала npm run build -- win'); process.exit(1); }
const tag = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
const RUN = path.join(ROOT, 'tmp', 'tests', 'exe-check', tag);
const KEEP = process.argv.includes('--keep');
let cleaned = false;
/** Убрать копию сборки (один раз). Не вышло — сказать, где она осталась: прогон из-за этого не падает. */
function cleanup() {
  if (KEEP || cleaned) return;
  cleaned = true;
  try {
    fs.rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    console.log(`· копию сборки убрать не удалось (${e.code || e.message}) — осталась в ${path.relative(ROOT, RUN)}`);
  }
}
process.on('exit', cleanup); // и при ошибке посреди прогона копия не остаётся
fs.cpSync(SRC, RUN, { recursive: true });
const EXE = path.join(RUN, 'reels-bot.exe');

let failed = 0;
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? '✓' : '✗'} ${name}${more ? ` ${more}` : ''}`); };
const run = (args, env = {}) => new Promise((resolve) => {
  const child = spawn(EXE, args, { cwd: os.tmpdir(), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => child.kill(), 120_000);
  child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
});

const c = await run(['--check']);
check('--check: папка программы — папка exe', c.out.includes(`Папка программы: ${RUN} (exe)`), `\n${c.out.trim()}`);
check('--check: ffmpeg, ffprobe и yt-dlp рядом с exe запускаются', c.code === 0 && /✓ ffmpeg: ffmpeg version/.test(c.out) && /✓ ffprobe: ffprobe version/.test(c.out) && /✓ yt-dlp: \d{4}\./.test(c.out));
check('--check: токена ещё нет', /✗ токен бота — нет/.test(c.out));

const n = await run([], { TELEGRAM_BOT_TOKEN: `7000011:${'E'.repeat(35)}`, OWNER_ID: '1' });
check('без токена и без окна — выход с подсказкой (токен из окружения не взят)', n.code === 1 && /Нет токена бота/.test(n.out), `(код ${n.code}) ${n.out.trim().slice(0, 200)}`);
check('data/ — рядом с exe, bot.env не создан', fs.existsSync(path.join(RUN, 'data')) && !fs.existsSync(path.join(RUN, 'bot.env')));
check('в текущей папке ничего не появилось', !fs.existsSync(path.join(os.tmpdir(), 'data', 'sessions')) && !fs.existsSync(path.join(os.tmpdir(), 'bot.env')));

fs.writeFileSync(path.join(RUN, 'bot.env'), `TELEGRAM_BOT_TOKEN=7000012:${'F'.repeat(35)}\n`);
const f = await run([]);
// Ответ самого Telegram (401 / 404), а не «Network request failed»: так видно, что запросы из exe доходят (2026-12-05 —
// сжатие кода ломало их, а проверка этого не замечала).
check('выдуманный токен в bot.env — Telegram ответил «не принял» (401/404), выход', f.code === 1 && /Telegram не принял запуск/.test(f.out)
  && /Telegram не принял запуск: (Unauthorized|Not Found)/.test(f.out) && !/Network request/.test(f.out) && /--token/.test(f.out), `(код ${f.code}) ${f.out.trim().slice(0, 300)}`);

cleanup();
console.log(`\n${failed ? `✗ не прошло: ${failed}` : '✓ все шаги прошли'} · копия сборки ${fs.existsSync(RUN) ? `осталась в ${path.relative(ROOT, RUN)}` : 'убрана'}`);
process.exit(failed ? 1 : 0);
