// Прогон отдельной программы у пользователя (план, раздел 12, этап 2) без Telegram и без трат: режим BOT_DIR (как exe,
// только из исходников) в папке прогона tmp/tests/standalone-check/<метка>/.
// Проверяет: всё ложится в папку программы (data/, tmp/, cache/, bot.env), ключи владельца из .env не видны; токен —
// в окне (не похоже на токен, Telegram не принял, нет связи, принят — в bot.env без шифрования, второй раз не
// спрашивает, --token — спросить заново), без окна — понятная ошибка; хозяин — первый «Старт» (владелец 2026-12-12;
// до него текст в личке — «нажмите /start», группа — тишина; «Старт» — хозяин записан в bot.env, экран «добавьте меня
// админом в группу с темами»; после этого чужие — тишина, хозяин не меняется); настоящий процесс без токена и без окна
// завершается с подсказкой.
//   npm run standalone-check
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tag = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
// Папка прогона — от места скрипта: config.js (и paths.js) до BOT_DIR загружать нельзя — режим выбирается при загрузке.
const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp', 'tests', 'standalone-check', tag);
fs.mkdirSync(RUN, { recursive: true });
process.env.BOT_DIR = RUN; // до config.js: программа «живёт» в папке прогона
const cfg = await import('../../src/core/config.js');
const { config, ROOT } = cfg;
const envBefore = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
const firstrun = await import('../../src/bot/firstrun.js');

let failed = 0;
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? '✓' : '✗'} ${name}${more ? ` ${more}` : ''}`); };
const inRun = (p) => path.resolve(p).startsWith(path.resolve(RUN));

// ── папка программы ──
check('режим отдельной программы (не exe)', cfg.IS_STANDALONE && !cfg.PACKAGED && cfg.IS_INSTANCE);
check('data/, tmp/, cache/ и bot.env — в папке программы', inRun(cfg.DATA_DIR) && inRun(cfg.TMP_DIR) && inRun(cfg.CACHE_DIR) && cfg.ENV_FILE === path.join(RUN, 'bot.env'));
check('без bot.env — запускается: токена и владельца нет, ключи из .env владельца не видны', !config.telegramToken && !config.ownerId && !config.kieKey);

// ── токен в окне ──
const TOKEN = `7000009:${'T'.repeat(35)}`;
const TOKEN2 = `7000010:${'U'.repeat(35)}`;
let threw = '';
try { await firstrun.ensureToken({ interactive: false }); } catch (e) { threw = e.message; }
check('без окна (служба) — ошибка «запустите один раз в окне»', /Запустите программу один раз в окне/.test(threw));

async function ask(lines, answers, opts = {}) {
  const input = new PassThrough();
  const out = [];
  const output = { write: (s) => { out.push(s); return true; } };
  const queue = [...answers];
  const checkFn = async () => queue.shift() || { ok: false, network: true };
  const p = firstrun.ensureToken({ input, output, check: checkFn, interactive: true, ...opts });
  input.write(lines.map((l) => `${l}\n`).join(''));
  const token = await p;
  input.end();
  return { token, text: out.join('') };
}
const r1 = await ask(['привет', `${TOKEN.slice(0, 20)}x`, TOKEN, TOKEN, TOKEN],
  [{ ok: false, network: false }, { ok: false, network: true }, { ok: true, username: 'my_reels_bot' }], { force: false });
check('окно: просьба вставить токен (вставка — правой кнопкой)', /Вставьте токен бота из @BotFather/.test(r1.text) && /правой кнопкой мыши/.test(r1.text));
check('окно: «не похоже на токен» на обычный текст и обрывок', (r1.text.match(/не похоже на токен/g) || []).length === 2);
check('окно: «Telegram не принял» и «нет связи» — спросить снова', /Telegram не принял токен/.test(r1.text) && /Нет связи с Telegram/.test(r1.text));
check('окно: принят — «Бот @my_reels_bot», токен сохранён', r1.token === TOKEN && /Бот @my_reels_bot/.test(r1.text) && config.telegramToken === TOKEN);
const envText = () => (fs.existsSync(cfg.ENV_FILE) ? fs.readFileSync(cfg.ENV_FILE, 'utf8') : '');
check('bot.env: токен как есть, без шифрования', envText().includes(`TELEGRAM_BOT_TOKEN=${TOKEN}`) && !envText().includes('enc:'));
const r2 = await firstrun.ensureToken({ interactive: true, output: { write: () => { throw new Error('спросил снова'); } } });
check('второй запуск — не спрашивает', r2 === TOKEN);
const r3 = await ask([TOKEN2], [{ ok: true, username: 'new_bot' }], { force: true });
check('--token — спрашивает и меняет токен', r3.token === TOKEN2 && envText().includes(`TELEGRAM_BOT_TOKEN=${TOKEN2}`) && !envText().includes(TOKEN));

// ── владелец по коду ──
const { createBot } = await import('../../src/bot/app.js');
let nextId = 100;
let calls = [];
const errors = [];
const fakeTelegram = async (prev, method, payload) => {
  calls.push({ method, payload });
  if (/^(send|edit)/.test(method)) return { ok: true, result: { message_id: nextId++, date: 0, chat: { id: payload.chat_id, type: 'private' }, text: payload.text } };
  if (method === 'getChatMember') return { ok: true, result: { status: 'member', user: { id: payload.user_id } } };
  return { ok: true, result: true };
};
const bot = createBot('7000010:standalone-check', { before: [fakeTelegram] });
bot.botInfo = { id: 7000010, is_bot: true, first_name: 'b', username: 'new_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };
bot.catch((e) => errors.push(e.error || e));
const U1 = { id: 990001, is_bot: false, first_name: 'Чужой' };
const U2 = { id: 990002, is_bot: false, first_name: 'Хозяин', last_name: 'Бота' };
const chatOf = (u) => ({ id: u.id, type: 'private', first_name: u.first_name });
const say = (u, text, chat = chatOf(u)) => bot.handleUpdate({ update_id: nextId++, message: { message_id: nextId++, date: 0, chat, from: u, text,
  ...(text.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] } : {}) } });
async function step(name, fn, expect) {
  calls = [];
  const before = errors.length;
  try { await fn(); } catch (e) { errors.push(e); }
  const all = calls.map((c) => `${c.method} → ${c.payload.chat_id ?? ''} ${c.payload.text || ''} ${JSON.stringify(c.payload.reply_markup || '')}`).join('\n');
  const problems = [];
  if (errors.length > before) problems.push(`ошибка: ${errors.at(-1)?.message || errors.at(-1)}`);
  for (const e of [].concat(expect)) {
    if (e.startsWith('!')) { if (all.includes(e.slice(1))) problems.push(`лишнее «${e.slice(1)}»`); continue; }
    if (!all.includes(e)) problems.push(`нет «${e}»`);
  }
  if (problems.length) { failed++; console.log(`✗ ${name}: ${problems.join('; ')}\n   ответы: ${all.slice(0, 500).replace(/\n/g, ' ⏎ ')}`); } else console.log(`✓ ${name}`);
}
{
  const hint = firstrun.ownerHint('new_bot').join('\n');
  check('окно: ссылка на бота и «нажмите Старт» — без кода', hint.includes('https://t.me/new_bot ') && /«Старт»/.test(hint) && !/\?start=|\d{6}/.test(hint));
}
await step('Пишут текстом до хозяина — «ещё не настроен, нажмите /start»', () => say(U1, 'привет'), ['ещё не настроен', 'нажмите /start', '!Добавить в группу']);
await step('В группе до владельца — тишина', () => say(U1, '/start', { id: -100777, type: 'supergroup', title: 'г' }), ['!sendMessage']);
await step('Кнопка до владельца — объяснение', () => bot.handleUpdate({ update_id: nextId++, callback_query: { id: 'q1', from: U1, chat_instance: 'x', data: 'm:mychars',
  message: { message_id: 5, date: 0, chat: chatOf(U1), text: 'x' } } }), ['answerCallbackQuery', 'ещё не настроен']);
check('хозяин ещё не назначен', !config.ownerId);
await step('Первый «Старт» — хозяин; экран «добавьте меня админом в группу с темами»', () => say(U2, '/start'),
  ['Вы — хозяин бота', 'администратором в группу с темами', 'Добавить в группу', 'startgroup=', '!kie.ai/api-key']);
check('хозяин записан в bot.env и сразу в работе', config.ownerId === String(U2.id) && envText().includes(`OWNER_ID=${U2.id}`));
await step('Чужой после хозяина — тишина (раздачи у бота пользователя нет)', () => say(U1, 'привет'), ['!sendMessage']);
await step('Чужой жмёт «Старт» после хозяина — тишина, хозяин тот же', () => say(U1, '/start'), ['!sendMessage']);
check('хозяин не сменился', config.ownerId === String(U2.id) && envText().includes(`OWNER_ID=${U2.id}`) && !envText().includes(`OWNER_ID=${U1.id}`));
await step('Хозяин жмёт «Старт» снова — тот же экран группы, без «Вы — хозяин»', () => say(U2, '/start'), ['Добавить в группу', '!Вы — хозяин бота']);

// ── настоящий процесс без токена и без окна ──
const RUN2 = path.join(RUN, 'no-token');
fs.mkdirSync(RUN2, { recursive: true });
const proc = await new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'bot', 'index.js')], { cwd: ROOT, env: { ...process.env, BOT_DIR: RUN2 }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => child.kill(), 60_000);
  child.on('exit', (codeOut) => { clearTimeout(timer); resolve({ code: codeOut, out }); });
});
check('процесс без токена и без окна — выход с подсказкой', proc.code === 1 && /Нет токена бота/.test(proc.out), `(код ${proc.code})`);
check('процесс ничего не записал в bot.env', !fs.existsSync(path.join(RUN2, 'bot.env')));
check('настоящий .env не тронут', fs.readFileSync(path.join(ROOT, '.env'), 'utf8') === envBefore);

console.log(`\n${failed ? `✗ не прошло: ${failed}` : '✓ все шаги прошли'} · папка прогона: ${path.relative(ROOT, RUN)}`);
process.exit(failed ? 1 : 0);
