// Прогон мастера настройки бота пользователя (src/sections/setup) без Telegram и без трат: в папке прогона
// tmp/tests/setup-check/<метка>/ заводится выдуманный бот пользователя без ключей и групп, и этот же скрипт запускается
// ещё раз уже как он (BOT_HOME). Telegram — заглушка; kie.ai, Google и R2 — заглушки (ничего в сеть не уходит).
// Настоящие .env, data/ и bots/ не трогаются.
// Проверяет первый запуск (владелец 2026-12-12): /start без группы — «добавьте меня админом в группу с темами»; группа
// развёрнута — экран ключа kie.ai в личный чат (не ключ, не подошёл, подошёл — сообщение удалено, ключ зашифрован в
// bot.env) → «Готово»; /start после настройки — пульт; /setup — ключи подряд; в «Ключах» нет хранилища R2; файлы для
// моделей — через kie.ai (загрузка, повторная через 20 ч); запасной путь R2 из bot.env (src/core/files.js); английский.
//   npm run setup-check
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tracer } from './trace.js';

const T = tracer(import.meta.url); // BOT_TRACE — страница сообщений бота

const SELF = fileURLToPath(import.meta.url);

if (!process.env.BOT_HOME) {
  // ── снаружи: завести бота пользователя и запустить прогон в нём ──
  const { ROOT, config, OWN } = await import('../../src/core/config.js');
  const { seal } = await import('../../src/core/secret.js');
  const { testDir } = await import('../../src/core/paths.js');
  const tag = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const RUN = testDir('setup-check', tag);
  process.env.MASTER_KEY = 'setup-check-master';
  // Выдуманный бот со своим файлом настроек: папка с data/ и bot.env (токен зашифрован мастер-ключом), ключей нет.
  const HOME = path.join(RUN, 'bots', '7100001');
  fs.mkdirSync(path.join(HOME, 'data'), { recursive: true });
  fs.writeFileSync(path.join(HOME, 'bot.env'),
    `TELEGRAM_BOT_TOKEN=${seal(`7100001:${'S'.repeat(35)}`, process.env.MASTER_KEY)}\nOWNER_ID=555000222\nBOT_LANG=ru\n`);
  // Окружение прогона: без ключей владельца (бот берёт их только из своего bot.env) и с BOT_HOME.
  const childEnv = { ...process.env, SETUP_CHECK_RUN: RUN };
  for (const n of OWN) delete childEnv[n];
  childEnv.BOT_HOME = HOME;
  const r = spawnSync(process.execPath, [SELF], { env: childEnv, stdio: 'inherit', cwd: ROOT });
  let failed = r.status === 0 ? 0 : 1;
  console.log(`\n${failed ? '✗ не прошло' : '✓ все шаги прошли'} · папка прогона: ${path.relative(ROOT, RUN)}`);
  process.exit(failed ? 1 : 0);
}

// ── внутри: это бот пользователя без ключей ──
const { config, ENV_FILE } = await import('../../src/core/config.js');
const { createBot } = await import('../../src/bot/app.js');
const { idle } = await import('../../src/core/queue.js');
const views = await import('../../src/sections/setup/views.js');
const OWNER = Number(config.ownerId);
const GOOD_KIE = `goodkie${'1'.repeat(30)}`;
const BAD_KIE = `badkie${'2'.repeat(30)}`;
const ACC = 'abcdef0123456789abcdef0123456789';
const GOOD_ID = 'a'.repeat(32);
const BAD_ID = 'b'.repeat(32);
const SECRET = 's'.repeat(64);

// Сеть — заглушки: kie.ai (баланс, загрузка файлов), Google (список моделей), R2 (запись, чтение, удаление).
const r2Calls = [];
const kieUploads = [];
const tgFiles = {}; // file_id → содержимое (заглушка Telegram для возврата файлов)
let kieDown = false; // загрузка kie.ai «лежит» — проверка транзита через R2
let stored = null;
const kieTasks = []; // задачи kie.ai (createTask) — запасной путь R2: что ушло моделям
let kieResults = []; // ответы recordInfo по порядку задач: { state, failMsg, credits }
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.includes('api.kie.ai/api/v1/jobs/createTask')) {
    kieTasks.push(JSON.parse(opts.body));
    return json({ code: 200, data: { taskId: `t${kieTasks.length}` } });
  }
  if (u.includes('api.kie.ai/api/v1/jobs/recordInfo')) {
    const n = Number(decodeURIComponent(u.split('taskId=')[1]).slice(1));
    const r = kieResults[n - 1] || { state: 'fail', failMsg: 'setup-check: нет ответа' };
    return json({ code: 200, data: { state: r.state, failMsg: r.failMsg, creditsConsumed: r.credits || 0 } });
  }
  if (u.includes('api.kie.ai')) {
    const ok = String(opts.headers?.Authorization || '').includes(GOOD_KIE);
    return json(ok ? { code: 200, data: 2000 } : { code: 401, msg: 'You do not have access permissions' });
  }
  if (u.includes('generativelanguage.googleapis.com')) return json({ models: [] });
  // Telegram: вернуть файл по file_id (src/bot/media.js → restore) — getFile и сам файл.
  if (u.includes('api.telegram.org/bot') && u.includes('/getFile?file_id=')) {
    const id = decodeURIComponent(u.split('file_id=')[1]);
    return json(tgFiles[id] ? { ok: true, result: { file_path: `docs/${id}.bin` } } : { ok: false, description: 'Bad Request: invalid file_id' });
  }
  if (u.includes('api.telegram.org/file/bot')) {
    const id = u.match(/docs\/(.+)\.bin$/)?.[1];
    return tgFiles[id] ? new Response(tgFiles[id], { status: 200 }) : new Response('', { status: 404 });
  }
  if (u.includes('kieai.redpandaai.co/api/file-stream-upload')) {
    if (kieDown) return json({ code: 500, msg: 'upload service is down' }, 500);
    const name = opts.body?.get?.('fileName') || 'x';
    kieUploads.push(name);
    return json({ code: 200, msg: 'ok', data: { downloadUrl: `https://tempfile.redpandaai.co/check/${opts.body?.get?.('uploadPath')}/${name}`, fileName: name } });
  }
  if (u.includes('.r2.cloudflarestorage.com')) {
    const method = opts.method || 'GET';
    const auth = String(opts.headers?.Authorization || '') + u;
    r2Calls.push(method);
    if (!u.includes(`${ACC}.r2.cloudflarestorage.com/mybucket/`)) return new Response('<Error><Code>NoSuchBucket</Code></Error>', { status: 404 });
    if (auth.includes(BAD_ID)) return new Response('<Error><Code>SignatureDoesNotMatch</Code></Error>', { status: 403 });
    if (method === 'PUT') { stored = String(opts.body); return new Response('', { status: 200 }); }
    if (method === 'DELETE') { stored = null; return new Response(null, { status: 204 }); }
    return stored != null ? new Response(stored, { status: 200 }) : new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
  }
  throw new Error(`setup-check: сеть не нужна (${u.slice(0, 60)})`);
};

let nextId = 100;
let calls = [];
const errors = [];
const chat = { id: OWNER, type: 'private', first_name: 'Пользователь' };
const from = { id: OWNER, is_bot: false, first_name: 'Пользователь' };
const fakeTelegram = async (prev, method, payload) => {
  calls.push({ method, payload });
  T.call(method, payload);
  if (/^(send|edit)/.test(method) && method !== 'sendChatAction') return { ok: true, result: { message_id: nextId++, date: 0, chat, text: payload.text } };
  return { ok: true, result: true };
};
const bot = createBot('7100001:setup-check', { before: [fakeTelegram] });
// Фоновые работы обработчика (развёртывание, «Сохранить», уборка в «Корзину» — src/core/queue.js) ждём здесь же:
// шаг проверки видит готовое состояние, как раньше, когда обработчик сам ждал их.
{ const handle = bot.handleUpdate.bind(bot); bot.handleUpdate = async (u, ...r) => { T.update(u); const res = await handle(u, ...r); await idle(); return res; }; }
bot.botInfo = { id: 7100001, is_bot: true, first_name: 'bot', username: 'setup_check_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };
bot.catch((e) => errors.push(e.error || e));

const say = (text, who = from) => bot.handleUpdate({ update_id: nextId++, message: { message_id: nextId++, date: 0, chat: { ...chat, id: who.id }, from: who, text,
  ...(text.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] } : {}) } });
const press = (data) => bot.handleUpdate({ update_id: nextId++, callback_query: { id: String(nextId++), from, chat_instance: 'x', data, message: { message_id: 50, date: 0, chat, text: 'экран' } } });

let failed = 0;
async function step(name, fn, expect) {
  calls = [];
  T.step(name);
  const errBefore = errors.length;
  try { await fn(); } catch (e) { errors.push(e); }
  const all = calls.map((c) => `${c.method} ${c.payload.text || ''} ${JSON.stringify(c.payload.reply_markup || '')}`).join('\n');
  const problems = [];
  if (errors.length > errBefore) problems.push(`ошибка: ${errors.at(-1)?.message || errors.at(-1)}`);
  for (const e of [].concat(expect)) {
    if (typeof e === 'string' && e.startsWith('!')) { if (all.includes(e.slice(1))) problems.push(`лишнее «${e.slice(1)}»`); continue; }
    if (!(e instanceof RegExp ? e.test(all) : all.includes(e))) problems.push(`нет «${e}»`);
  }
  if (problems.length) { failed++; console.log(`✗ ${name}: ${problems.join('; ')}\n   ответы: ${all.slice(0, 600).replace(/\n/g, ' ⏎ ')}`); } else console.log(`✓ ${name}`);
}
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? '✓' : '✗'} ${name}${more ? ` ${more}` : ''}`); };
const envText = () => fs.readFileSync(ENV_FILE, 'utf8');

// Первый запуск (владелец 2026-12-12): «Старт» → «добавьте меня админом в группу с темами» → бот развернулся → ключ
// kie.ai в личный чат → «Готово». Хранилища R2 в мастере нет.
const setupH = await import('../../src/sections/setup/handlers.js');
await step('/start без группы и ключа — «добавьте меня админом в группу с темами», ключ пока не просит', () => say('/start'),
  ['администратором в группу с темами', 'Добавить в группу', 'startgroup=setup', 'manage_topics+pin_messages+delete_messages', '/start@setup_check_bot',
    '!Пульт', '!kie.ai/api-key', '!Вы — хозяин бота', '!Cloudflare']);
await step('Текст, пока группы нет — мастер ключ не ждёт', () => say(BAD_KIE), ['!не подошёл', '!Ключ kie.ai сохранён']);
check('без группы ключ не сохранён', !config.kieKey && !/KIE_API_KEY/.test(envText()));
// Группа подключена и развёрнута (само развёртывание проверяет flow-check) — запись группы, как после group.bind.
const GROUP_ID = -1007100001;
fs.mkdirSync(path.join(process.env.BOT_HOME, 'data', 'groups'), { recursive: true });
fs.writeFileSync(path.join(process.env.BOT_HOME, 'data', 'groups', `${GROUP_ID}.json`), JSON.stringify({ chatId: GROUP_ID, title: 'Проверка', boundAt: new Date().toISOString(), ownerId: OWNER, topics: {}, posted: {} }));
await step('После развёртывания — экран ключа kie.ai в личный чат: «Группа готова»', () => setupH.askKieAfterDeploy(bot.api, OWNER),
  ['Группа готова', 'Ключ kie.ai — обязательно', 'kie.ai/api-key', '!su:skip:kie', '!Cloudflare']);
await step('Обычный текст — подсказка, сообщение не удаляется', () => say('привет как дела'), ['не похоже на ключ', '!deleteMessage']);
await step('Неверный ключ kie.ai — удалён, «не подошёл», тот же шаг', () => say(BAD_KIE), ['deleteMessage', 'не подошёл', 'Ключ kie.ai — обязательно']);
check('неверный ключ не сохранён', !config.kieKey && !/KIE_API_KEY/.test(envText()));
await step('Верный ключ kie.ai — удалён, сохранён, «Готово — бот работает»', () => say(GOOD_KIE),
  ['deleteMessage', 'Ключ kie.ai сохранён', '…1111', 'баланс 2\u00a0000\u00a0кредитов', 'Готово — бот работает', 'nav:root', '!su:skip:google', '!Cloudflare']);
check('ключ kie.ai — в bot.env зашифрованным и уже в работе', /KIE_API_KEY=enc:v1:/.test(envText()) && !envText().includes(GOOD_KIE) && config.kieKey === GOOD_KIE);
await step('Ключ уже есть — после развёртывания экрана ключа нет', () => setupH.askKieAfterDeploy(bot.api, OWNER), ['!sendMessage']);
await step('Ключ после настройки — мастер больше не ждёт (текст — обычный)', () => say('просто текст'), ['Пришлите ссылку на рилс', '!не похоже на ключ']);
await step('/start после настройки — пульт, без мастера', () => say('/start'), ['Пульт', '!администратором в группу']);

// ── файлы для моделей без R2: через kie.ai (src/core/files.js) ──
const files = await import('../../src/core/files.js');
const { HOME } = await import('../../src/core/config.js');
const img = path.join(HOME, 'tmp', 'files-check', 'sheet.png');
fs.mkdirSync(path.dirname(img), { recursive: true });
fs.writeFileSync(img, 'png');
kieUploads.length = 0;
const u1 = await files.put('characters/c1/v1-body.png', img);
const u2 = await files.link('characters/c1/v1-body.png');
check('без R2 — через kie.ai: файл загружен, ссылка kie.ai; повторная ссылка — без новой загрузки', files.mode() === 'kie' && kieUploads.length === 1
  && u1.startsWith('https://tempfile.redpandaai.co/') && u1.includes('reel-swap/characters/c1') && u2 === u1, `(${kieUploads.length})`);
const idx = path.join(HOME, 'data', 'files.json');
const ix = JSON.parse(fs.readFileSync(idx, 'utf8'));
ix['characters/c1/v1-body.png'].at = Date.now() - 21 * 3600 * 1000;
fs.writeFileSync(idx, JSON.stringify(ix));
const u3 = await files.link('characters/c1/v1-body.png');
check('ссылке больше 20 часов — файл загружается заново с диска', kieUploads.length === 2 && u3 !== u1 && ix['characters/c1/v1-body.png'].file === 'tmp/files-check/sheet.png');
const both = await Promise.all([files.link('x/none.png').catch((e) => e.message), files.links(['characters/c1/v1-body.png', 'characters/c1/v1-body.png'])]);
check('файла нет на диске — понятная ошибка; две ссылки разом — одна загрузка', /уже нет у бота/.test(both[0]) && both[1][0] === both[1][1] && kieUploads.length === 2);
check('ссылка «скачать» без R2 — на сутки, с предупреждением об удалении', (await files.longLinkHtml('characters/c1/v1-body.png')).includes('ссылка работает сутки: скачайте файл, потом он удалится'));

// ── /setup: ключи подряд; «Настройки» → «Ключи» — без хранилища R2 ──
await step('/setup — с ключа kie.ai, ключ уже есть: «Дальше»', () => say('/setup'), ['Ключ kie.ai — обязательно', 'Сейчас: …1111', 'su:next:kie']);
await step('«Дальше» — Google (все ключи подряд)', () => press('su:next:kie'), ['Ключ Google AI Studio', 'su:skip:google']);
await step('Пропустить Google — Claude', () => press('su:skip:google'), ['Ключ Claude', 'su:skip:claude']);
await step('Пропустить Claude — «Готово»', () => press('su:skip:claude'), ['Готово — бот работает', 'nav:root']);
await step('«Настройки» → «Ключи» — kie.ai, Google, Claude; хранилища R2 нет', () => press('nav:keys'), ['Настройки · Ключи', 'key:kie', 'key:claude', '!Хранилище R2', '!su:r2']);
// Запасной путь через R2 остался в коде (src/core/files.js) и включается, только если R2_* задали в bot.env руками —
// в мастере и «Настройках» его нет (владелец 2026-12-12). Проверка R2 тем же кодом — напрямую.
const keysMod = await import('../../src/core/keys.js');
const r2 = await import('../../src/core/r2.js');
r2Calls.length = 0;
check('R2 из bot.env: неверный ключ — проба не проходит', !(await r2.probe({ account: ACC, bucket: 'mybucket', key: BAD_ID, secret: SECRET })).ok);
r2Calls.length = 0;
check('R2 из bot.env: проба — запись, чтение по ссылке, удаление', (await r2.probe({ account: ACC, bucket: 'mybucket', key: GOOD_ID, secret: SECRET })).ok
  && r2Calls.join(',') === 'PUT,GET,DELETE', `(${r2Calls.join(',')})`);
keysMod.saveR2({ account: ACC, bucket: 'mybucket', key: GOOD_ID, secret: SECRET });
const env = envText();
check('R2 — в bot.env, ключ и секрет зашифрованы, в работе; файлы моделям по-прежнему через kie.ai', /R2_ACCESS_KEY_ID=enc:v1:/.test(env) && /R2_SECRET_ACCESS_KEY=enc:v1:/.test(env)
  && !env.includes(SECRET) && !env.includes(GOOD_ID) && /R2_BUCKET=/.test(env) && config.r2.bucket === 'mybucket' && config.r2.account === ACC
  && config.r2.secret === SECRET && files.mode() === 'kie' && (await files.link('characters/c1/v1-body.png')).startsWith('https://tempfile.redpandaai.co/'));

// ── хранение (владелец 2026-12-06): kie.ai → транзит R2 на час, «скачать» — R2 на сутки, уборка через час, возврат из Telegram ──
{
  const cleanup = await import('../../src/core/cleanup.js');
  const media = await import('../../src/bot/media.js');
  const hdViews = await import('../../src/sections/hd/views.js');
  const TRANSIT = path.join(HOME, 'data', 'transit.json');
  const transit = () => { try { return JSON.parse(fs.readFileSync(TRANSIT, 'utf8')); } catch { return []; } };
  const big = path.join(HOME, 'tmp', 'files-check', 'gen-1.mp4');
  fs.writeFileSync(big, 'video-bytes');
  r2Calls.length = 0;
  kieDown = true;
  const viaR2 = await files.put('reels/r1/gen-1.mp4', big);
  kieDown = false;
  check('kie.ai не принял файл — транзит через R2 (transit/…), удалить через час',
    viaR2.includes(`${ACC}.r2.cloudflarestorage.com/mybucket/reel-swap/transit/reels/r1/gen-1.mp4`) && r2Calls.includes('PUT')
    && transit().some((x) => x.key === 'transit/reels/r1/gen-1.mp4' && Math.abs(x.until - Date.now() - files.TRANSIT_MS) < 60_000));
  const html = await files.longLinkHtml('reels/r1/gen-1.mp4');
  check('ссылка «скачать» с R2 — на сутки, «скачайте, потом удалится», объект download/… удалить через сутки',
    html.includes('/mybucket/reel-swap/download/reels/r1/gen-1.mp4') && html.includes('ссылка работает сутки')
    && transit().some((x) => x.key === 'download/reels/r1/gen-1.mp4' && x.until - Date.now() > 23 * 3600_000));
  r2Calls.length = 0;
  const gone1 = await files.sweepTransit(Date.now() + 2 * 3600_000);
  check('через 2 часа — транзит из R2 удалён, ссылка «скачать» ещё живёт', gone1 === 1 && r2Calls.join(',') === 'DELETE'
    && transit().length === 1 && transit()[0].key.startsWith('download/'));
  const gone2 = await files.sweepTransit(Date.now() + 25 * 3600_000);
  check('через сутки — и ссылка «скачать» удалена из R2', gone2 === 1 && transit().length === 0);

  // Уборка: папка прогона с выдуманными сессиями
  const root = path.join(HOME, 'tmp', 'cleanup-check');
  const mk = (rel, ageMin, body = 'x') => {
    const f = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
    const t = new Date(Date.now() - ageMin * 60_000);
    fs.utimesSync(f, t, t);
    return f;
  };
  const oldRef = mk('reels/s-old/ref.mp4', 90);
  const oldJson = mk('reels/s-old/reel.json', 90, '{}');
  const freshRes = mk('reels/s-fresh/gen-1.mp4', 30);
  const busyRef = mk('reels/s-busy/ref.mp4', 300);
  const touchedRef = mk('photos/s-touched/ref.jpg', 120);
  const beforeOn = mk('anims/s-before/video-1.mp4', 60 * 24 * 3);
  const orphan = mk('posts/no-session/1.jpg', 70);
  const sessions = {
    's-old': { updatedAt: new Date(Date.now() - 80 * 60_000).toISOString() },
    's-fresh': { updatedAt: new Date(Date.now() - 80 * 60_000).toISOString() },
    's-busy': { updatedAt: new Date(Date.now() - 300 * 60_000).toISOString(), job: { model: 'x' } },
    's-touched': { updatedAt: new Date(Date.now() - 10 * 60_000).toISOString() },
    's-before': { updatedAt: new Date(Date.now() - 60 * 24 * 3 * 60_000).toISOString() },
  };
  const swept = await cleanup.sweep({ root, from: Date.now() - 24 * 3600_000, load: (id) => sessions[id] || null });
  const ex = (f) => fs.existsSync(f);
  check('уборка: медиа старше часа в брошенной сессии — удалены, JSON остался', !ex(oldRef) && ex(oldJson));
  check('уборка: файл моложе часа — остался', ex(freshRes));
  check('уборка: идёт генерация — не трогает', ex(busyRef));
  check('уборка: сессию трогали меньше часа назад — не трогает', ex(touchedRef));
  check('уборка: файлы до включения уборки — не трогает (только по «да» владельца)', ex(beforeOn));
  check('уборка: папка без сессии — по времени файла', !ex(orphan) && swept.files === 2);
  const first = cleanup.since();
  check('уборка: дата включения запомнена и не сдвигается', first === cleanup.since(Date.now() + 3600_000));

  // Возврат из Telegram: файл прислал человек → удалён уборкой → вернулся по file_id; ссылка модели — заново через kie.ai
  const photo = path.join(HOME, 'tmp', 'files-check', 'photo-in.jpg');
  fs.writeFileSync(photo, 'jpeg-from-user');
  media.rememberIncoming(photo, 'TGFILE1');
  tgFiles.TGFILE1 = 'jpeg-from-user';
  files.setRestorer(media.restore);
  kieUploads.length = 0;
  const p1 = await files.put('photos/s1/ref.jpg', photo);
  const size = fs.statSync(photo).size;
  fs.unlinkSync(photo);
  check('удалённый файл виден как «есть в Telegram», размер известен', media.available(photo) && media.knownSize(photo) === size);
  const ix2 = JSON.parse(fs.readFileSync(idx, 'utf8'));
  ix2['photos/s1/ref.jpg'].at = Date.now() - 21 * 3600 * 1000;
  fs.writeFileSync(idx, JSON.stringify(ix2));
  const p2 = await files.link('photos/s1/ref.jpg');
  check('ссылка на удалённый файл: вернулся из Telegram и загружен в kie.ai заново', fs.existsSync(photo)
    && fs.readFileSync(photo, 'utf8') === 'jpeg-from-user' && kieUploads.length === 2 && p2 !== p1 && p2.startsWith('https://tempfile.redpandaai.co/'));
  const lost = path.join(HOME, 'tmp', 'files-check', 'never-sent.png');
  check('файла нет ни на диске, ни в Telegram — понятная ошибка', /уже нет у бота/.test(await files.ensureLocal(lost).then(() => '', (e) => e.message)));

  // 1080p — только час после генерации
  const now = Date.now();
  const r30 = { n: 1, at: new Date(now - 30 * 60_000).toISOString() };
  const r61 = { n: 2, at: new Date(now - 61 * 60_000).toISOString() };
  check('1080p: через 30 минут кнопка есть, через 61 — нет', hdViews.hdOpen(r30) && !hdViews.hdOpen(r61)
    && JSON.stringify(hdViews.addHd(new (await import('grammy')).InlineKeyboard(), 'sid', r61).inline_keyboard) === '[[]]');
  const stripped = hdViews.withoutHd({ inline_keyboard: [[{ text: 'Сохранить', callback_data: 'keep:a:v1' }], [{ text: '1080p · 16\u00a0кредитов', callback_data: 'hd:a:1' }, { text: 'Новый рилс', callback_data: 'new:a' }]] });
  check('1080p: после часа кнопку убирает из сообщения, остальные на месте', JSON.stringify(stripped)
    === JSON.stringify({ inline_keyboard: [[{ text: 'Сохранить', callback_data: 'keep:a:v1' }], [{ text: 'Новый рилс', callback_data: 'new:a' }]] }));

  // ── запасной путь R2 (владелец 2026-12-06: «сделай сразу с фолбеком r2 мой») ──
  check('R2-повтор: отказ без списания — да; списано, уже через R2, фильтр, баланс, без R2 — нет',
    files.retryViaR2({ message: 'Failed to download the reference video' }) && files.retryViaR2({ message: 'internal error' })
    && !files.retryViaR2({ credits: 12, message: 'x' }) && !files.retryViaR2({ viaR2: true, message: 'x' })
    && !files.retryViaR2({ message: 'The content may contain sensitive information' }) && !files.retryViaR2({ code: 402, message: 'x' })
    && !files.retryViaR2({ message: 'insufficient credits' }));
  check('R2-повтор анализа — только когда видео не открылось', files.linkFailed('• Gemini: модель не смогла открыть видео')
    && files.linkFailed('Failed to fetch the video') && files.linkFailed('HTTP 403') && !files.linkFailed('ответ не JSON: {') && !files.linkFailed('нет посекундной раскладки'));
  const vid = path.join(HOME, 'tmp', 'files-check', 'r9.mp4');
  fs.writeFileSync(vid, 'reel-bytes');
  await files.put('reels/r9/ref.mp4', vid);
  r2Calls.length = 0;
  const viaR2a = await files.r2Link('reels/r9/ref.mp4', 6 * 3600_000);
  const viaR2b = await files.r2Link('reels/r9/ref.mp4');
  const linkNow = await files.link('reels/r9/ref.mp4');
  check('r2Link: файл в R2 transit/… на время задачи, повторно — та же ссылка без новой загрузки; link() пока отдаёт её же',
    viaR2a.includes('/mybucket/reel-swap/transit/reels/r9/ref.mp4') && viaR2b === viaR2a && linkNow === viaR2a && r2Calls.join(',') === 'PUT'
    && transit().some((x) => x.key === 'transit/reels/r9/ref.mp4' && x.until - Date.now() > 5.5 * 3600_000));
  files.releaseR2(['reels/r9/ref.mp4']);
  const afterRelease = await files.link('reels/r9/ref.mp4');
  r2Calls.length = 0;
  const goneR9 = await files.sweepTransit(Date.now() + 1000);
  check('после задачи: транзит удаляется при ближайшей уборке, ссылка — снова kie.ai',
    afterRelease.startsWith('https://tempfile.redpandaai.co/') && goneR9 === 1 && r2Calls.join(',') === 'DELETE' && !transit().length);

  // Замена в рилсе: Seedance не взял файлы по ссылке kie.ai → та же задача ссылками R2 (выдуманная сессия и kie.ai)
  const store = await import('../../src/core/store.js');
  const { sessionDir } = await import('../../src/core/paths.js');
  const reelsRun = await import('../../src/sections/reels/run.js');
  const hdRun = await import('../../src/sections/hd/run.js');
  const mkReel = () => {
    const s = store.create(OWNER, 'reel', {
      step: 'generating', analysis: { characters: [{ id: 'p1', label: 'the woman' }] },
      reel: { r2Key: '', duration: 5, hasAudio: false, source: { url: 'https://www.instagram.com/reel/SETUPCHECK/' } },
      swaps: [{ characterId: 'p1', imageKeys: ['characters/c1/v1-body.png'], photoKey: 'characters/c1/v1-body.png', outfit: 'video' }],
      prompt: { text: 'replace @Video1 person', mode: 'reference' }, job: { model: 'flash', messageId: 77, createdAt: Date.now() },
    }, { current: false });
    const dir = sessionDir('reel', s.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ref.mp4'), 'reel-bytes');
    return store.update(s.id, (x) => { x.reel.r2Key = `reels/${s.id}/ref.mp4`; });
  };
  const genRun = async (results) => {
    const s = mkReel();
    kieTasks.length = 0; kieResults = results; calls = [];
    await reelsRun.runGeneration(bot.api, s.id);
    return { s, sent: calls.map((c) => c.payload.text || '').join('\n') };
  };
  const g1 = await genRun([{ state: 'fail', failMsg: 'Failed to download reference video' }, { state: 'fail', failMsg: 'internal error' }]);
  const [t1, t2] = kieTasks;
  check('замена: отказ по ссылке kie.ai — молча вторая задача с видео и листами из R2, неудача — сообщением, R2 отпущен',
    kieTasks.length === 2 && t1.input.reference_video_urls[0].startsWith('https://tempfile.redpandaai.co/')
    && t2.input.reference_video_urls[0].includes(`/mybucket/reel-swap/transit/reels/${g1.s.id}/ref.mp4`)
    && t2.input.reference_image_urls.every((x) => x.includes('/mybucket/reel-swap/transit/characters/c1/'))
    && g1.sent.includes('Seedance: internal error') && !/R2|запасн/.test(g1.sent) && !store.load(g1.s.id).job
    && transit().every((x) => x.until <= Date.now()), `(задач: ${kieTasks.length})`);
  await files.sweepTransit(Date.now() + 1000);
  await genRun([{ state: 'fail', failMsg: 'The content may contain sensitive information' }]);
  const n2 = kieTasks.length;
  await genRun([{ state: 'fail', failMsg: 'Failed to download', credits: 40 }]);
  check('замена: отказ фильтра или задача со списанием — через R2 не повторяется', n2 === 1 && kieTasks.length === 1);

  // 1080p: апскейл не взял видео по ссылке kie.ai → ссылкой R2
  const sh = mkReel();
  const gen = path.join(sessionDir('reel', sh.id), 'gen-1-flash.mp4');
  fs.writeFileSync(gen, 'gen-bytes');
  files.keep(`reels/${sh.id}/gen-1-flash.mp4`, gen);
  store.update(sh.id, (x) => { x.job = null; x.results = [{ n: 1, model: 'flash', file: gen, r2Key: `reels/${sh.id}/gen-1-flash.mp4`, at: new Date().toISOString(), usd: 0.5 }]; x.hdJob = { n: 1, statusId: 78, startedAt: Date.now() }; });
  kieTasks.length = 0; kieResults = [{ state: 'fail', failMsg: 'video url is not accessible' }, { state: 'fail', failMsg: 'internal error' }];
  await hdRun.runHd(bot.api, sh.id);
  check('1080p: отказ по ссылке kie.ai — вторая задача с видео из R2, R2 отпущен', kieTasks.length === 2
    && kieTasks[0].input.video_url.startsWith('https://tempfile.redpandaai.co/') && kieTasks[1].input.video_url.includes(`/transit/reels/${sh.id}/gen-1-flash.mp4`)
    && !store.load(sh.id).hdJob && transit().every((x) => x.until <= Date.now()), `(задач: ${kieTasks.length})`);
  await files.sweepTransit(Date.now() + 1000);
}
await step('Чужой в личном чате — тишина', () => say('/start', { id: 990001, is_bot: false, first_name: 'Чужой' }), ['!sendMessage']);
config.lang = 'en';
check('английский: шаги мастера', views.keyStep('kie').text.includes('kie.ai key — required') && views.groupStep('x').text.includes('Add me as an admin to a group with Topics')
  && views.groupStep('x', { claimed: true }).text.includes('You are the owner of this bot') && views.doneStep().text.includes('Done — the bot is running')
  && views.NOTE.groupReady().includes('The group is ready') && typeof views.r2Step === 'undefined');
config.lang = 'ru';
T.save();
process.exit(failed ? 1 : 0);
