// Прогон бота без Telegram и без трат: настоящие обработчики (src/bot/app.js) получают выдуманные сообщения и нажатия,
// а вместо Telegram — заглушка, которая запоминает ответы бота. Проверяет главное меню и экраны меню в том же сообщении,
// настройки и ключи (выдуманный ключ отклоняется, настоящий .env не меняется; запись ключа — в копию .env),
// «Персонажи» (персонаж, «Образы», удаление образа на выдуманном персонаже), листание без дублей карточки,
// «Видеостудию» (шаблон, отмена, промпт → карточка запуска, без «Запустить»), «Изменить» и
// «Фотостудию» с карточки образа, «Добавить персонажа» (без фото — это платно), оповещение о неудаче, а рилс в «Видеостудии», «Новую замену»,
// 1080p и повторную ссылку — на выдуманном рилсе со своими файлами; в конце прогон убирает его сам
// (на диске и в R2, tests/flow-check/). Настоящие рилсы и образы не меняются. Платного ничего не вызывает:
// kie.ai спрашивается только баланс, Google — только список моделей (проверка ключа).
// Сессии, созданные прогоном, переносятся в tmp/tests/flow-check/, а current.json, ui.json и settings.json
// возвращаются как были.
//   npm run flow-check
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from '../../src/core/config.js';
import * as store from '../../src/core/store.js';
import * as chars from '../../src/core/characters.js';
import * as r2 from '../../src/core/r2.js';
import * as keyStore from '../../src/core/keys.js';
import { testDir, sessionDir } from '../../src/core/paths.js';
import { ANIM_EXAMPLE } from '../../src/prompts/anim.js';
import { findSameReel, failDownload, dropLink, saveReel, useWatcher, usePrompter, sendFrameResult } from '../../src/sections/reels/run.js';
import * as reelViews from '../../src/sections/reels/views.js';
import * as views from '../../src/sections/characters/views.js';
import { notifyFail } from '../../src/bot/notify.js';
import { createBot, timing as appTiming, ensurePult, deployWithProgress } from '../../src/bot/app.js';
import { idle } from '../../src/core/queue.js';
import * as group from '../../src/bot/group.js';
// Паузы развёртывания (темы → выдержка → подсказки) в прогоне не ждём; порядок проверяется отдельно.
Object.assign(group.timing, { topicGapMs: 0, topicSettleMs: 0, hintGapMs: 0 });
import { tickDue, edit as tgEdit } from '../../src/bot/helpers.js';
import * as liveStatus from '../../src/bot/live.js';
import * as settingsStore from '../../src/core/settings.js';
import { lang as i18nLang, setLang as i18nSetLang } from '../../src/core/i18n.js';
import * as tasks from '../../src/bot/tasks.js';
import * as frameState from '../../src/bot/frame.js';
import { editFile } from '../../src/bot/media.js';
import frameSection from '../../src/sections/inbox/frames.js';
import { timing as statusTiming } from '../../src/bot/status.js';
import { runIn } from '../../src/core/place.js';
import { topicHelp } from '../../src/bot/topichelp.js';
import { tracer } from './trace.js';

const T = tracer(import.meta.url); // BOT_TRACE — страница сообщений бота

const DATA = path.join(ROOT, 'data');
// fileids.json — тоже: заглушка Telegram отдаёт выдуманные file_id, в настоящий кэш им нельзя.
const SNAP = ['current.json', 'ui.json', 'settings.json', 'fileids.json', 'files.json'].map((f) => [f, fs.existsSync(path.join(DATA, f)) ? fs.readFileSync(path.join(DATA, f)) : null]);
// Группы прогона — в своей папке (tmp/tests/…/groups): настоящие привязки и списки выложенного (data/groups)
// не трогаются, даже если бот в это время выкладывает свои результаты.
const GROUP_DIR = testDir('flow-check', `groups-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`);
group.useDir(GROUP_DIR);
// Шаги «Настроек» рассчитаны на обе включённые лесенки — прогон начинает с них, настройки владельца вернутся в конце.
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ ladders: { google: true, kie: true } }, null, 2));
const sessionsBefore = new Set(fs.readdirSync(path.join(DATA, 'sessions')));
const realSessionsBefore = [...sessionsBefore].filter((f) => f.endsWith('.json')).map((f) => [f, fs.readFileSync(path.join(DATA, 'sessions', f), 'utf8')]);
const charsBefore = fs.readdirSync(path.join(DATA, 'characters')).filter((f) => f.endsWith('.json'))
  .map((f) => [f, fs.readFileSync(path.join(DATA, 'characters', f), 'utf8')]);

const OWNER = Number(config.ownerId);
const chat = { id: OWNER, type: 'private', first_name: 'Владелец' };
const from = { id: OWNER, is_bot: false, first_name: 'Владелец' };
let nextId = 1000;
let calls = [];
const errors = [];
// Ответ Telegram на правку картинки/видео, который надо изобразить (дубль карточки при первом листании).
let failEditMedia = null;
// Выдуманная группа с темами: включены ли темы, есть ли у бота права (темы, закрепление), какие темы «удалены», чем
// падает отправка. ADMIN — второй админ группы (2026-12-03: ботом пользуются админы), STRANGER — просто участник.
const gchat = { id: -1009990001, type: 'supergroup', title: 'Тестовая группа', is_forum: true };
const GROUP_FILE = path.join(GROUP_DIR, `${gchat.id}.json`);
// Вторая группа (2026-12-03: групп у бота сколько угодно, у каждой свои персонажи); третья — её создал не владелец.
const gchat2 = { id: -1009990002, type: 'supergroup', title: 'Вторая группа', is_forum: true };
const gchat3 = { id: -1009990003, type: 'supergroup', title: 'Чужая группа', is_forum: true };
// Ещё одна (pchat) — её подключил на прежней платформе чужой человек (FOREIGN, ownerId в файле группы; платформу убрали
// 2026-12-12): бот её не обслуживает.
const pchat = { id: -1009990014, type: 'supergroup', title: 'Группа с платформы', is_forum: true };
const TITLES = { [gchat.id]: gchat.title, [gchat2.id]: gchat2.title, [gchat3.id]: gchat3.title, [pchat.id]: pchat.title };
const fakeGroup = { forum: true, topics: true, pin: true, gone: new Set(), sendError: null };
const ADMIN = { id: 990000111, is_bot: false, first_name: 'Админ' };
const STRANGER = { id: 990000222, is_bot: false, first_name: 'Участник' };
const FOREIGN = { id: 990000333, is_bot: false, first_name: 'Хозяин с платформы' };

// Страховка: прогон не создаёт задач на kie.ai (генерация, 1080p, картинки) — такой запрос падает, не уходя в сеть.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, ...rest) => {
  if (/kie\.ai\/api\/v1\/jobs\/createTask/.test(String(url))) return Promise.reject(new Error('flow-check: платная задача kie.ai заблокирована'));
  // Запасной путь R2 (повтор задачи ссылками R2) в настоящий R2 владельца из прогона не пишет.
  if (/\.r2\.cloudflarestorage\.com\/.*\/transit\//.test(String(url))) return Promise.reject(new Error('flow-check: транзит R2 заблокирован'));
  return realFetch(url, ...rest);
};

// Выдуманный Telegram — ближе к «сети», чем перехватчик места бота (тема и переписка задачи, src/bot/tasks.js):
// так прогон видит запросы уже с темой и записывает переписку, как настоящий бот.
let bot;
// FLOW_DUMP=<файл> (2026-12-05): все тексты, подписи и кнопки бота — в файл, строки с русским (прогон с BOT_LANG=en —
// искать, что не переведено; шаги при этом падают — они сверяют русские тексты).
const dumped = new Set();
function dumpTexts(method, payload) {
  // media: у sendMediaGroup — массив, у editMessageMedia — один объект.
  const parts = [payload?.text, payload?.caption, ...[].concat(payload?.media || []).map((m) => m?.caption),
    ...(payload?.reply_markup?.inline_keyboard || []).flat().map((b) => `[${b.text}]`)];
  for (const p of parts) for (const l of String(p || '').split('\n')) if (/[А-Яа-яЁё]/.test(l)) dumped.add(`${method} :: ${l.trim()}`);
}
let holdSend = null; // выкладка фото «висит», пока не откроют (шаг «Сохранить дважды»)
const fakeTelegram = async (prev, method, payload) => {
  calls.push({ method, payload });
  T.call(method, payload);
  if (holdSend && /^send(Photo|Document)$/.test(method)) await holdSend;
  if (process.env.FLOW_DUMP) dumpTexts(method, payload);
  if (method === 'editMessageMedia' && failEditMedia) throw Object.assign(new Error(failEditMedia), { description: failEditMedia });
  // Как настоящий Telegram: у фото и видео (photoMsg, videoMsg) текст не поменять — только подпись или медиа.
  if (method === 'editMessageText' && [2, 3].includes(payload.message_id)) {
    const d = 'Bad Request: there is no text in the message to edit';
    throw Object.assign(new Error(d), { description: d });
  }
  const tgFail = (d) => { throw Object.assign(new Error(d), { description: d }); };
  if (method === 'getMe') return { ok: true, result: bot.botInfo };
  if (method === 'getChat') return { ok: true, result: { ...gchat, id: payload.chat_id, title: TITLES[payload.chat_id] || gchat.title, is_forum: fakeGroup.forum } };
  if (method === 'getChatMember') {
    // Владелец бота — создатель группы (кроме «чужой» третьей и группы с платформы), бот — админ с правами.
    if (payload.user_id === OWNER) return { ok: true, result: { status: [gchat3.id, pchat.id].includes(payload.chat_id) ? 'administrator' : 'creator', user: from } };
    return { ok: true, result: { status: 'administrator', user: bot.botInfo, can_manage_topics: fakeGroup.topics, can_pin_messages: fakeGroup.pin, can_delete_messages: true } };
  }
  if (method === 'getChatAdministrators') {
    // Группа с прежней платформы: создатель — FOREIGN, ADMIN — её админ.
    if (payload.chat_id === pchat.id) return { ok: true, result: [{ status: 'creator', user: FOREIGN }, { status: 'administrator', user: ADMIN }, { status: 'administrator', user: bot.botInfo }] };
    // ADMIN — админ только первой группы.
    const more = payload.chat_id === gchat.id ? [{ status: 'administrator', user: ADMIN }] : [];
    return { ok: true, result: [{ status: 'creator', user: from }, ...more, { status: 'administrator', user: bot.botInfo }] };
  }
  if (method === 'createForumTopic') return { ok: true, result: { message_thread_id: nextId++, name: payload.name, icon_color: payload.icon_color } };
  if (method === 'copyMessage') return { ok: true, result: { message_id: nextId++ } };
  if (method === 'copyMessages') return { ok: true, result: payload.message_ids.map(() => ({ message_id: nextId++ })) };
  // Отправка в тему группы: тему «удалили» — как настоящий Telegram; sendError — любой отказ (например, 429).
  if (/^send/.test(method) && payload.chat_id === gchat.id && payload.message_thread_id) {
    if (fakeGroup.gone.has(payload.message_thread_id)) tgFail('Bad Request: message thread not found');
    if (fakeGroup.sendError && (!fakeGroup.failOnly || fakeGroup.failOnly === method)) tgFail(fakeGroup.sendError);
  }
  if (/^(send|edit)/.test(method) && method !== 'sendChatAction') {
    const m = { message_id: nextId++, date: 0, chat };
    // Как настоящий Telegram: у каждого кадра альбома — свой отпечаток файла.
    if (method === 'sendMediaGroup') {
      return { ok: true, result: payload.media.map((x) => {
        const id = nextId++;
        return { ...m, message_id: id, ...(x.type === 'video' ? { video: { file_id: 'FAKE-video', file_unique_id: `v${id}`, width: 1, height: 1, duration: 1 } }
          : { photo: [{ file_id: 'FAKE-photo', file_unique_id: `p${id}`, width: 1, height: 1 }] }) };
      }) };
    }
    // Отпечаток файла у каждого сообщения свой (по нему бот узнаёт пересланное из тем).
    if (payload.photo || payload.media?.type === 'photo') m.photo = [{ file_id: 'FAKE-photo', file_unique_id: `p${m.message_id}`, width: 1, height: 1 }];
    if (payload.video || payload.media?.type === 'video') m.video = { file_id: 'FAKE-video', file_unique_id: `v${m.message_id}`, width: 1, height: 1, duration: 1 };
    if (payload.document) m.document = { file_id: 'FAKE-doc', file_unique_id: `d${m.message_id}` };
    if (payload.text) m.text = payload.text;
    return { ok: true, result: m };
  }
  return { ok: true, result: true };
};
bot = createBot('1:flow-check', { before: [fakeTelegram] });
// Фоновые работы обработчика (развёртывание, «Сохранить», уборка в «Корзину» — src/core/queue.js) ждём здесь же:
// шаг проверки видит готовое состояние, как раньше, когда обработчик сам ждал их.
{ const handle = bot.handleUpdate.bind(bot); bot.handleUpdate = async (u, ...r) => { T.update(u); const res = await handle(u, ...r); await idle(); return res; }; }
bot.botInfo = { id: 1, is_bot: true, first_name: 'bot', username: 'flow_check_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };
bot.catch((e) => errors.push(e.error || e));

// Текст прогона никогда не уходит в настоящую сессию владельца: она могла ждать текст (правка фото, свой промпт) — и
// прогон запустил бы на ней агента. 2026-11-30 так и вышло: выдуманный «ключ» ушёл в правку фото владельца (агент
// переспросил, Seedream не дошёл). Поэтому с начала прогона текущей нет, а перед каждым текстом текущей может быть
// только сессия, созданная прогоном (current.json вернётся в конце).
store.setCurrent(OWNER, null);
let realCurrentHits = 0;
const guardCurrent = () => {
  const cur = store.current(OWNER);
  if (cur && sessionsBefore.has(`${cur.id}.json`)) { realCurrentHits++; store.setCurrent(OWNER, null); }
};
const say = (text) => (guardCurrent(), bot.handleUpdate({
  update_id: nextId++,
  message: {
    message_id: nextId++, date: 0, chat, from, text,
    // Команды Telegram присылает с пометкой bot_command — по ней grammy и узнаёт /start.
    ...(text.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] } : {}),
  },
}));
const press = (data, message = { message_id: 1, date: 0, chat, text: 'экран' }) =>
  bot.handleUpdate({ update_id: nextId++, callback_query: { id: String(nextId++), from, chat_instance: 'x', data, message } });
const photoMsg = { message_id: 2, date: 0, chat, photo: [{ file_id: 'x', file_unique_id: 'x', width: 1, height: 1 }], caption: 'подпись' };
const videoMsg = { message_id: 3, date: 0, chat, video: { file_id: 'x', file_unique_id: 'x', width: 1, height: 1, duration: 1 }, caption: 'подпись' };

let failed = 0;
/** expect — что должно быть в ответах бота (строка или RegExp); строка с «!» в начале — чего быть НЕ должно. */
async function step(name, fn, expect) {
  calls = [];
  T.step(name);
  const errBefore = errors.length;
  try { await fn(); } catch (e) { errors.push(e); }
  await new Promise((r) => setTimeout(r, 50));
  // Флаги отправки — словами, чтобы шаг мог их потребовать (файлом без превращения в видео, ответом на сообщение).
  const flags = (p) => [p.disable_content_type_detection && 'disable_content_type_detection', p.reply_parameters && 'reply_parameters'].filter(Boolean).join(' ');
  const all = calls.map((c) => `${c.method} ${c.payload.text || c.payload.caption || c.payload.media?.caption || c.payload.media?.[0]?.caption || c.payload.name || ''} ${JSON.stringify(c.payload.reply_markup || '')} ${flags(c.payload)}`).join('\n');
  const problems = [];
  if (errors.length > errBefore) problems.push(`ошибка: ${errors.at(-1)?.message || errors.at(-1)}`);
  for (const e of [].concat(expect)) {
    if (typeof e === 'string' && e.startsWith('!')) { if (all.includes(e.slice(1))) problems.push(`лишнее «${e.slice(1)}»`); continue; }
    if (!(e instanceof RegExp ? e.test(all) : all.includes(e))) problems.push(`нет «${e}»`);
  }
  if (problems.length) { failed++; console.log(`✗ ${name}: ${problems.join('; ')}\n   ответы: ${all.slice(0, 500).replace(/\n/g, ' ⏎ ')}`); } else console.log(`✓ ${name}`);
}
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? '✓' : '✗'} ${name}${more ? ` ${more}` : ''}`); };
const lastSession = (kind) => store.all().filter((x) => x.kind === kind && !sessionsBefore.has(`${x.id}.json`))
  .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];

const tag = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
let fake = null;
let fakeKeys = [];
// Выдуманный рилс убирает сам прогон (экрана удаления рилса в боте больше нет): сессия, папка, проверочные объекты в R2.
async function dropFake() {
  if (!fake) return;
  for (const k of fakeKeys) await r2.deleteObject(k);
  fs.rmSync(sessionDir('reel', fake.id), { recursive: true, force: true });
  store.remove(fake.id);
  fake = null;
}
try {
  // ── главное меню и экраны меню в том же сообщении ──
  // Первый запуск (владелец 2026-12-12): подключённой группы ещё нет — «добавьте меня админом в группу с темами».
  await step('/start, группы нет — «добавьте меня админом в группу с темами»', () => say('/start'),
    ['администратором в группу с темами', 'Добавить в группу', 'startgroup=setup', '!m:mychars', '!kie.ai/api-key']);
  await step('Донат — отдельным сообщением, пульт не трогаем', () => press('donate'), ['sendMessage', 'Поддержать проект', 'настраивается', '!editMessageText', '!deleteMessage']);
  // «Настройки» (владелец 2026-12-04): первый экран — что под каждой кнопкой; подменю «Ключи», «Модели», «Язык», помощь.
  await step('Настройки — короткий экран с подменю', () => press('nav:settings'),
    ['editMessageText', 'Ключи', 'Модели', 'Язык', 'Как пользоваться', 'nav:keys', 'nav:models', 'nav:lang', 'nav:help', 'nav:root', '!set:google']);
  await step('Модели — галочки лесенок', () => press('nav:models'), ['editMessageText', 'Лесенки моделей', 'set:google', 'set:claude', 'Claude Sonnet 5.5', 'nav:settings']);
  await step('выключить kie.ai', () => press('set:kie'), ['answerCallbackQuery', /☐ Лесенка kie\.ai/]);
  await step('выключить и Google — нельзя', () => press('set:google'), ['должна остаться включённой']);
  await step('включить kie.ai обратно', () => press('set:kie'), [/☑ Лесенка kie\.ai/]);
  // Claude для текстов (2026-11-28): выключается и включается свободно — видео он не смотрит.
  await step('Claude для текстов — выключить', () => press('set:claude'), [/☐ Claude для текстов/, 'Сейчас: выключен']);
  await step('Claude для текстов — включить обратно', () => press('set:claude'), [/☑ Claude для текстов/]);
  // Язык (владелец 2026-12-04): Русский / English; выбор — в настройках бота. Прогон возвращает как было.
  const langBefore = settingsStore.get().lang || null;
  await step('Язык — Русский / English', () => press('nav:lang'), ['editMessageText', 'Язык', 'lang:ru', 'lang:en', '✓ Русский', 'nav:settings']);
  try {
    await step('Язык → English — отмечен, темы переименуются в группах', () => press('lang:en'), ['English', '✓ English']);
    check('язык бота — английский', i18nLang() === 'en' && settingsStore.get().lang === 'en');
    await step('Язык → Русский — обратно', () => press('lang:ru'), ['✓ Русский']);
    check('язык бота — снова русский', i18nLang() === 'ru');
  } finally {
    i18nSetLang(langBefore);
  }
  await step('Как пользоваться', () => press('nav:help'), ['editMessageText', 'Группа.', 'Куда что.', 'nav:settings']);
  await step('Назад в пульт', () => press('nav:root'), ['editMessageText', 'Пульт']);

  // ── ключи kie.ai и Google (настоящий .env не меняется) ──
  const ENV = path.join(ROOT, '.env');
  const envBefore = fs.readFileSync(ENV, 'utf8');
  const kieBefore = config.kieKey;
  await step('Настройки → Ключи — кнопки ключей, хранилища R2 нет', () => press('nav:keys'), ['Ключи', 'key:kie', 'key:google', 'key:claude', '!su:r2', '!Хранилище R2', 'nav:settings']);
  await step('Ключ kie.ai — экран и ссылка', () => press('key:kie'), ['editMessageText', 'Ключ kie.ai', 'kie.ai/api-key', 'работает', 'key:back']);
  check('экран ключа — без превью ссылки', calls.find((c) => c.method === 'editMessageText')?.payload.link_preview_options?.is_disabled === true);
  const fakeKey = `flowcheck${'0'.repeat(30)}`;
  await step('выдуманный ключ — не принят, сообщение удалено', () => say(fakeKey), ['deleteMessage', 'не сохранён', 'Старый ключ остаётся', '!сохранён и уже работает']);
  check('после выдуманного ключа .env и ключ в памяти не изменились', fs.readFileSync(ENV, 'utf8') === envBefore && config.kieKey === kieBefore);
  await step('Ключ Google — экран и ссылка', () => press('key:google'), ['Ключ Google AI Studio', 'aistudio.google.com/apikey']);
  const claudeBefore = config.anthropicKey;
  await step('Ключ Claude — экран и ссылка', () => press('key:claude'), ['Ключ Claude', 'console.anthropic.com/settings/keys', 'key:back']);
  await step('выдуманный ключ Claude — не принят (бесплатная проверка Anthropic)', () => say(`sk-ant-${fakeKey}`), ['deleteMessage', 'не сохранён', 'Anthropic', '!сохранён и уже работает']);
  check('после выдуманного ключа Claude .env и ключ в памяти не изменились', fs.readFileSync(ENV, 'utf8') === envBefore && config.anthropicKey === claudeBefore);
  await step('Назад — в «Ключи», ключ больше не ждём', () => press('key:back'), ['editMessageText', 'Настройки · Ключи', 'key:kie']);
  await step('после «Назад» похожий на ключ текст — не ключ', () => say(fakeKey), ['Пришлите ссылку на рилс', '!deleteMessage']);
  // Запись ключа — в копию .env: строка заменяется, остальные остаются, ключ сразу в памяти.
  const envCopy = path.join(testDir('flow-check', tag), 'env-copy');
  fs.mkdirSync(path.dirname(envCopy), { recursive: true });
  fs.writeFileSync(envCopy, envBefore);
  const prevEnv = keyStore.useEnvFile(envCopy);
  try {
    keyStore.save('kie', fakeKey);
    const copy = fs.readFileSync(envCopy, 'utf8');
    const lines = (t) => t.split(/\r?\n/).filter(Boolean).map((l) => l.split('=')[0]);
    check('ключ записан в копию .env: строка заменена, остальные на месте',
      copy.includes(`KIE_API_KEY=${fakeKey}`) && JSON.stringify(lines(copy)) === JSON.stringify(lines(envBefore)) && config.kieKey === fakeKey);
  } finally {
    keyStore.useEnvFile(prevEnv);
    config.kieKey = kieBefore;
    process.env.KIE_API_KEY = kieBefore;
    fs.rmSync(envCopy, { force: true });
  }
  // Ключа Claude в .env может не быть — тогда строка дописывается в конец, остальные на месте.
  fs.writeFileSync(envCopy, envBefore);
  keyStore.useEnvFile(envCopy);
  try {
    keyStore.save('claude', `sk-ant-${fakeKey}`);
    const copy = fs.readFileSync(envCopy, 'utf8');
    const lines = (t) => t.split(/\r?\n/).filter(Boolean).map((l) => l.split('=')[0]);
    const expected = lines(envBefore).includes('ANTHROPIC_API_KEY') ? lines(envBefore) : [...lines(envBefore), 'ANTHROPIC_API_KEY'];
    check('ключ Claude записан в копию .env', copy.includes(`ANTHROPIC_API_KEY=sk-ant-${fakeKey}`)
      && JSON.stringify(lines(copy)) === JSON.stringify(expected) && config.anthropicKey === `sk-ant-${fakeKey}`);
  } finally {
    keyStore.useEnvFile(prevEnv);
    config.anthropicKey = claudeBefore;
    if (claudeBefore) process.env.ANTHROPIC_API_KEY = claudeBefore; else delete process.env.ANTHROPIC_API_KEY;
    fs.rmSync(envCopy, { force: true });
  }
  check('настоящий .env не тронут', fs.readFileSync(ENV, 'utf8') === envBefore);

  // ── персонажи и образы ──
  // Пульт → «Персонажи» (владелец 2026-12-04, «Образы» — 2026-12-05): персонаж — «◀ | Удалить | n/N | ▶», «Образы |
  // Черновики», «Добавить персонажа | Закрыть»; «Образы» — образ с «Фотостудия | Видеостудия», «Изменить | Новый образ».
  // Личный чат (владелец 2026-12-04): «Персонажи» — только посмотреть; действия и «Удалить» — в группе (проверка ниже).
  await step('Личный чат: Персонажи — только просмотр', () => press('m:mychars'), ['editMessageMedia', '!sendPhoto', 'только посмотреть', 'home:r', '!cdq:b:0', '!lv:b:', '!m:addchar', '!pn:b:0']);
  await step('Образ — действия в том же сообщении', () => press('lv:b:0', photoMsg), ['editMessageMedia', '!sendPhoto', 'pn:b:0', 'vs:b:0', 'pw:b:0', 'nl:b:0', 'pc:b:', 'home:r', '!ar:b:0', '!ap:b:0', '!pt:b:0', '!gl:', '!av:']);
  await step('Назад — снова просмотр персонажа', () => press('pc:b:0', photoMsg), ['editMessageMedia', '!sendPhoto', 'только посмотреть', '!cdq:b:0', '!pn:b:0']);
  await step('Удалить — вопрос «насовсем?» в той же карточке', () => press('cdq:b:0', photoMsg), ['editMessageMedia', 'насовсем', 'Вернуть нельзя', 'cdy:', 'pc:b:0', '!sendPhoto']);
  await step('Отмена — снова просмотр персонажа', () => press('pc:b:0', photoMsg), ['editMessageMedia', 'только посмотреть']);
  await step('В меню с карточки — пульт вместо карточки', () => press('home:r', photoMsg), ['Пульт', 'deleteMessage']);
  await step('В меню под готовым видео — новым сообщением, видео остаётся', () => press('home', videoMsg), ['Пульт', 'sendMessage', '!deleteMessage']);
  await step('листание образов ▶', () => press('lv:b:1', photoMsg), ['editMessageMedia', '!sendPhoto']);
  failEditMedia = 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same';
  await step('повторное нажатие ▶ («не изменилось») — без дубля карточки', () => press('lv:b:1', photoMsg), ['editMessageMedia', '!sendPhoto']);
  failEditMedia = 'Bad Request: there is no media in the message to edit';
  await step('листание под текстовым сообщением — новая карточка', () => press('lv:b:1'), ['editMessageMedia', 'sendPhoto']);
  failEditMedia = null;

  // «Да, удалить» — на выдуманном персонаже (свои файлы в data/characters, после проверки убираются).
  const fc = `cflowcheck${tag}`;
  const fcDir = path.join(DATA, 'characters', fc);
  fs.mkdirSync(fcDir, { recursive: true });
  const anyPreview = chars.variant(chars.items()[0].charId, chars.items()[0].vid).variant.preview;
  fs.copyFileSync(anyPreview, path.join(fcDir, 'v1-preview.jpg'));
  fs.copyFileSync(anyPreview, path.join(fcDir, 'v2-preview.jpg'));
  const fcVariant = (vid) => ({ vid, title: `проверка ${vid}`, preview: `data/characters/${fc}/${vid}-preview.jpg`, file: `data/characters/${fc}/${vid}-preview.jpg`, sheetKey: 'x', layout: 2, createdAt: new Date().toISOString() });
  fs.writeFileSync(path.join(DATA, 'characters', `${fc}.json`), JSON.stringify({
    id: fc, name: 'проверка flow-check', createdAt: '2099-01-01T00:00:00.000Z', identity: { identity_text: 'x' }, variants: [fcVariant('v1'), fcVariant('v2')],
  }));
  // Черновики (владелец 2026-12-04): новый персонаж без «Сохранить» — не в базе, а в «Черновиках».
  const dr1 = `cflowdraft1${tag}`;
  const dr2 = `cflowdraft2${tag}`;
  const dr3 = `cflowdraft3${tag}`;
  const draftOf = (id, name) => {
    fs.mkdirSync(path.join(DATA, 'characters', id), { recursive: true });
    fs.copyFileSync(anyPreview, path.join(DATA, 'characters', id, 'v1-preview.jpg'));
    fs.writeFileSync(path.join(DATA, 'characters', `${id}.json`), JSON.stringify({
      id, name, draft: true, createdAt: '2099-01-02T00:00:00.000Z', identity: { identity_text: 'x' },
      variants: [{ vid: 'v1', title: 'черновой образ', preview: `data/characters/${id}/v1-preview.jpg`, file: `data/characters/${id}/v1-preview.jpg`, sheetKey: 'x', layout: 2, createdAt: new Date().toISOString() }],
    }));
  };
  const gone = (id) => !fs.existsSync(path.join(DATA, 'characters', `${id}.json`)) && !fs.existsSync(path.join(DATA, 'characters', id));
  draftOf(dr1, 'черновик раз');
  draftOf(dr2, 'черновик два');
  try {
    // Удалить образ (владелец 2026-12-05): насовсем, с файлами; боди (первый образ) — нельзя. Номера — по списку
    // личного чата, как у бота.
    const lookIdx = (vid) => chars.items(OWNER).findIndex((x) => x.charId === fc && x.vid === vid);
    await step('Боди — без «Удалить»', () => press(`lv:b:${lookIdx('v1')}`, photoMsg), ['editMessageMedia', 'проверка v1', 'основной образ', `!ldq:b:${lookIdx('v1')}`, 'Новый образ']);
    await step('«Удалить?» у боди — карточка без вопроса', () => press(`ldq:b:${lookIdx('v1')}`, photoMsg), ['editMessageMedia', '!насовсем', '!ldy:']);
    await step('Удалить образ — вопрос в той же карточке', () => press(`ldq:b:${lookIdx('v2')}`, photoMsg), ['editMessageMedia', 'Удалить этот образ насовсем?', `ldy:${fc}:v2`, `lv:b:${lookIdx('v2')}`, '!sendPhoto']);
    await step('Отмена — карточка образа', () => press(`lv:b:${lookIdx('v2')}`, photoMsg), ['editMessageMedia', 'проверка v2', `ldq:b:${lookIdx('v2')}`]);
    await step('«Да, удалить» боди — нельзя', () => press(`ldy:${fc}:v1`, photoMsg), ['нельзя', '!editMessageMedia']);
    await step('Да, удалить образ — дальше боди того же персонажа', () => press(`ldy:${fc}:v2`, photoMsg), ['Образ «проверка v2» удалён', 'editMessageMedia', '!sendPhoto', 'проверка v1', '!образ 2 из 2']);
    const fcNow = JSON.parse(fs.readFileSync(path.join(DATA, 'characters', `${fc}.json`), 'utf8'));
    check('удалённый образ стёрт: файл и запись, боди на месте', !fs.existsSync(path.join(fcDir, 'v2-preview.jpg')) && fs.existsSync(path.join(fcDir, 'v1-preview.jpg'))
      && chars.items().filter((x) => x.charId === fc).map((x) => x.vid).join() === 'v1' && fcNow.variants[1]?.purged === true && !fcNow.variants[1].preview);
    await step('«Да, удалить» ещё раз — его уже нет', () => press(`ldy:${fc}:v2`, photoMsg), ['Этого образа уже нет']);
    check('черновики — не в базе, а в «Черновиках»', !chars.items().some((x) => x.charId === dr1) && chars.drafts().map((x) => x.id).join() === `${dr1},${dr2}`);
    await step('Личный чат: в просмотре черновиков нет (они в General)', () => press('m:mychars'), ['только посмотреть', '!Черновики (2)', '!drf:b:0']);
    await step('Черновики — первый, «Сохранить | Удалить | Назад»', () => press('drf:b:0', photoMsg), ['editMessageMedia', 'черновик раз', `dsv:${dr1}:l`, `ddl:${dr1}:l`, 'pc:b:0', '1 / 2']);
    const real0 = chars.items()[0].charId;
    await step('«Удалить» черновика на сохранённом персонаже — ничего не удаляет', () => press(`ddl:${real0}:l`, photoMsg), ['уже сохранён', '!Черновик удалён']);
    check('сохранённый персонаж на месте', !!chars.get(real0) && fs.existsSync(path.join(DATA, 'characters', `${real0}.json`)));
    await step('Черновик — «Сохранить»: в базу, дальше следующий черновик', () => press(`dsv:${dr1}:l`, photoMsg), ['Сохранён', 'editMessageMedia', 'черновик два', '!черновик раз']);
    check('сохранённый черновик — в базе', !chars.get(dr1)?.draft && chars.items().some((x) => x.charId === dr1));
    const drMsg = { ...photoMsg, caption: 'Новый персонаж — черновик' };
    // Статус «✅ … нарисован — сохранить или отменить, ниже» — удаляется сразу после решения (владелец 2026-12-04).
    const drTaskSid = store.create(OWNER, 'addchar', { step: 'draft', statusId: 90001 }, { current: false }).id;
    chars.patch(dr2, (x) => { x.draftSid = drTaskSid; });
    // Владелец 2026-12-07: лист нового персонажа после «Сохранить» / «Отменить» закрывается сам, кнопки «Закрыть» больше нет.
    await step('Черновик под листами — «Отменить»: удалён насовсем, статус «нарисован» удалён, лист в личном чате удалён сам, без «Закрыть»', () => press(`ddl:${dr2}`, drMsg),
      ['Черновик удалён', 'deleteMessage', '!editMessageCaption', '!"callback_data":"trc"', '!copyMessage']);
    check('статус «нарисован» (90001) удалён', calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 90001));
    check('лист черновика удалён сам', calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === drMsg.message_id));
    check('отменённый черновик стёрт с диска', gone(dr2));
    await step('«Закрыть» под старым сообщением в личном чате — просто удалить', () => press('trc', drMsg), ['deleteMessage', '!copyMessage']);
    // Портреты нового персонажа (владелец 2026-12-04): «Подтвердить» / «Ещё раз» на удалённом черновике — без генерации.
    await step('«Подтвердить» под портретами удалённого черновика — его нет, ничего не рисуется', () => press(`ncok:${dr2}`, drMsg), ['Этого черновика уже нет', '!Рисую', '!editMessageReplyMarkup']);
    await step('«Ещё раз» под портретами удалённого черновика — его нет, ничего не рисуется', () => press(`ncre:${dr2}`, drMsg), ['Этого черновика уже нет', '!Рисую', '!editMessageReplyMarkup']);
    // Удалить персонажа насовсем (General): карточка, «Удалить», «Да, удалить» — файлы и карточка стёрты.
    // Номер — по тому же списку, что у бота: кнопки жмут в личном чате, а там (владелец 2026-12-04) листаются все
    // персонажи владельца из всех групп. «Да, удалить» ниже — по id выдуманного персонажа, настоящих не трогает.
    const ciOf = (id) => views.charGroups(chars.items(null)).findIndex((x) => x.charId === id);
    await step('Удалить персонажа — вопрос', () => press(`cdq:b:${ciOf(dr1)}`, photoMsg), ['Удалить «черновик раз» насовсем', `cdy:${dr1}`]);
    await step('Да, удалить — насовсем, дальше карточка следующего', () => press(`cdy:${dr1}`, photoMsg), ['Удаляю', 'editMessageMedia', '!черновик раз']);
    check('удалённый персонаж стёрт с диска', gone(dr1) && !chars.get(dr1));
    await step('«Да, удалить» ещё раз — его уже нет, просто карточка', () => press(`cdy:${dr1}`, photoMsg), ['Его уже нет']);

    // Пожелания при создании персонажа (владелец 2026-12-08): после портретов и после фигуры можно написать, что
    // изменить, — ответом на картинку или просто следующим сообщением; бот правит ту же картинку и ставит её на место.
    // Сеть закрыта: правка не доходит до Seedream (платно), проверяем маршрут, статус и неудачу.
    draftOf(dr3, 'черновик три');
    chars.patch(dr3, (x) => { x.pending = { portraitFile: x.variants[0].preview }; });
    const wishSid = store.create(OWNER, 'addchar', { step: 'portraits', charId: dr3, sheetId: 90601 }, { current: false }).id;
    const sheetOf = { message_id: 90601, date: 0, chat, photo: photoMsg.photo, caption: 'портреты' };
    const sayReply = (text, to) => bot.handleUpdate({ update_id: nextId++, message: { message_id: nextId++, date: 0, chat, from, text, reply_to_message: to } });
    const netBefore = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new Error('flow-check: сеть закрыта'));
    const waitWish = async () => { for (let i = 0; i < 100 && !calls.some((c) => /Не получилось поправить/.test(c.payload.text || '')); i++) await new Promise((r) => setTimeout(r, 100)); };
    try {
      await step('Портреты: пожелание ответом на картинку — кнопки сняты, «Правлю портреты»; не вышло — кнопки на месте, причина', async () => {
        await sayReply('добавь веснушки', sheetOf);
        await waitWish();
      }, ['editMessageReplyMarkup', 'Правлю портреты', 'Не получилось поправить', 'черновик три', `ncok:${dr3}`, '!Пришлите ссылку на рилс']);
      check('Портреты: статус запомнен в задаче, портреты черновика на месте', !!store.load(wishSid).statusId && !!chars.get(dr3)?.pending?.portraitFile);
      store.setCurrent(OWNER, wishSid);
      await step('Портреты: пожелание просто следующим сообщением (задача текущая) — то же', async () => {
        await say('волосы короче');
        await waitWish();
      }, ['Правлю портреты', 'Не получилось поправить', '!Пришлите ссылку на рилс']);
      chars.patch(dr3, (x) => { delete x.pending; });
      store.update(wishSid, (x) => { x.step = 'draft'; });
      await step('Фигура: пожелание ответом — «Правлю фигуру»; не вышло — кнопки «Сохранить» / «Отменить» на месте', async () => {
        await sayReply('ноги длиннее', sheetOf);
        await waitWish();
      }, ['Правлю фигуру', 'Не получилось поправить', `dsv:${dr3}`, `ddl:${dr3}`]);
      store.setCurrent(OWNER, null);
      await step('Ответ текстом на чужое сообщение — не пожелание', () => sayReply('просто текст', { message_id: 90602, date: 0, chat, text: 'другое' }),
        ['!Правлю', 'Пришлите ссылку на рилс']);
    } finally {
      globalThis.fetch = netBefore;
      store.setCurrent(OWNER, null);
    }
  } finally {
    for (const id of [fc, dr1, dr2, dr3]) {
      fs.rmSync(path.join(DATA, 'characters', id), { recursive: true, force: true });
      fs.rmSync(path.join(DATA, 'characters', `${id}.json`), { force: true });
    }
  }

  // ── «Видеостудия» (владелец 2026-12-05): промпт → сразу карточка запуска; ссылка или рилс — замена (ниже) ──
  await step('Видеостудия — вопрос на месте карточки образа', () => press('vs:b:0', photoMsg), ['editMessageMedia', '!sendPhoto', 'Видеостудия', 'промпт', 'перешлите', 'vtpl:', 'vno:']);
  const lr0 = lastSession('lookreel');
  check('образ ждёт ответ', store.current(OWNER)?.id === lr0?.id && lr0?.step === 'await_reel');
  await step('Шаблон промпта — отдельным сообщением', () => press(`vtpl:${lr0.id}`, photoMsg), ['sendMessage', 'Шаблон промпта', 'THE IDEA', 'blockquote expandable', `vex:${lr0.id}`, '!editMessageMedia']);
  await step('Пример промпта', () => press(`vex:${lr0.id}`), ['Пример готового промпта', 'AMOUNT OF MONEY']);
  await step('Отмена — снова карточка образа', () => press(`vno:${lr0.id}`, photoMsg), ['Отменено', 'editMessageMedia', 'vs:b:0', 'pn:b:0']);
  check('после «Отмены» образ ничего не ждёт', store.load(lr0.id).step === 'done');
  await step('Отмена ещё раз — ничего', () => press(`vno:${lr0.id}`, photoMsg), ['!editMessageMedia']);
  await press('vs:b:0', photoMsg);
  const lr1 = lastSession('lookreel');
  await step('промпт текстом — сразу карточка запуска, вопрос убран', () => say(ANIM_EXAMPLE.replace('5 seconds', '8 seconds')),
    ['Запустить', '8 сек', 'REFERENCE', 'deleteMessage', '"style":"success"', 'aback:', '!afull', '!aasp:', '!amodel:', '!"home"', '!Описывайте как можно подробнее']);
  const a = lastSession('anim');
  check('анимация: промпт, 8 с, модель есть; ожидание закрыто', a?.step === 'confirm_video' && a.anim.duration === 8 && !!a.anim.model && store.load(lr1.id).step === 'done');
  // Кнопки кадра и «Промпт целиком» убраны (владелец 2026-12-05): кадр всегда 9:16.
  check('кадр — 9:16', store.load(a.id).anim.aspect === '9:16');
  // Длина сама (2026-11-28): без секунд в FORMAT — по концу посекундного описания; больше 30 с — 30 и предупреждение.
  await step('Другой промпт — подсказка про длину, «Назад» к карточке', () => press(`aprompt:${a.id}`), ['Длину возьму из FORMAT', `asame:${a.id}`, '!amodel:', '!"home"']);
  await step('промпт без секунд в FORMAT — длина по посекундному описанию', () => say(ANIM_EXAMPLE.replace('5 seconds, ', '').replace('0:04–0:05', '0:04–0:12')), ['12 сек', '!в промпте']);
  await step('Другой промпт ещё раз', () => press(`aprompt:${a.id}`), ['Длину возьму из FORMAT']);
  await step('промпт на 40 с — 30 сек и предупреждение', () => say(ANIM_EXAMPLE.replace('5 seconds', '40 seconds')), ['30 сек', 'не больше 30 с', `adur:${a.id}:5`]);
  await step('Пример промпта (под карточкой запуска)', () => press(`aex:${a.id}`), ['Пример готового промпта', 'AMOUNT OF MONEY']);
  // Модель — по кругу на карточке (владелец 2026-12-05), без экрана выбора.
  await step('модель по кругу: Flash → Pro — карточка на месте, промпт тот же', () => press(`amod:${a.id}:pro`),
    ['editMessageText', 'Seedance 2.5', `amod:${a.id}:flash`, '30 сек', '"style":"success"', '!editMessageMedia', '!Описывайте как можно подробнее']);
  await step('Pro → Flash', () => press(`amod:${a.id}:flash`), ['editMessageText', 'Seedance 2.5 Flash', `amod:${a.id}:pro`]);
  check('промпты пользователя запомнены (3 сообщения)', store.load(a.id).promptMsgs?.length === 3, `(${JSON.stringify(store.load(a.id).promptMsgs)})`);
  await step('«Назад» — промпты убраны, на месте карточки — снова карточка образа', () => press(`aback:${a.id}`),
    ['deleteMessages', 'editMessageMedia', 'vs:b:', 'pn:b:', '!Запустить']);
  const aBack = store.load(a.id);
  check('после «Назад» анимация ничего не ждёт, промптов в памяти нет', aBack.step === 'done' && !aBack.promptMsgs.length && !aBack.job);
  // Тема «Персонажи» → «Анимировать по промпту» (тему не меняем): модель → просьба промпта.
  const look0 = chars.items(OWNER)[0];
  await step('«Анимировать по промпту» из темы — выбор модели', () => press(`lk:ap:${look0.charId}:${look0.vid}`), ['Видеостудия', 'amod:']);
  const a2 = lastSession('anim');
  await step('модель — просьба промпта с шаблоном', () => press(`amod:${a2.id}:flash`, photoMsg), ['Чем подробнее, тем точнее', 'THE IDEA', 'blockquote expandable']);

  // ── рилсы владельца (настоящие — без изменений) ──
  await step('Кнопка раздела, которого нет в пульте, — ничего не открывает', () => press('m:reels'), ['answerCallbackQuery', '!editMessageMedia', '!sendVideo', '!sendMessage']);
  await step('«Настройки» под сообщением о сбое анализа (m:settings) — экран настроек на его месте', () => press('m:settings'), ['editMessageText', 'nav:keys', 'nav:models', 'nav:root']);
  const order = store.recentReels(OWNER, 20).map((x) => x.createdAt);
  check('рилсы: новые первыми', order.every((t, i) => !i || String(order[i - 1]) >= String(t)));

  // ── «Изменить» и «Фотостудия» с карточки образа ──
  // «Другой персонаж» (владелец 2026-12-04): только персонажи стрелками, образ не выбираем — «Выбрать» сразу берёт первый образ.
  await step('«Изменить» с карточки образа — вопрос на её месте', () => press('pw:b:0', photoMsg), ['Что изменить в этом образе', 'editMessageMedia', '!sendPhoto']);
  const w = lastSession('wardrobe');
  await step('Другой персонаж — портрет и «Выбрать» на месте вопроса', () => press(`wpick:${w.id}`, photoMsg), ['editMessageMedia', 'Кого переодеваем', 'Выбрать', 'ps:', '!pk:', '!sendPhoto']);
  await step('Кнопка образа (на экране её нет) — карточка с «Подтвердить» и «Назад»', () => press(`pk:${w.id}:0`, photoMsg), ['editMessageMedia', 'Кого переодеваем', 'Подтвердить', `ps:${w.id}:0`, `pc:${w.id}:0`, '!sendPhoto']);
  await step('Назад — портрет с «Выбрать»', () => press(`pc:${w.id}:0`, photoMsg), ['editMessageMedia', `ps:${w.id}:0`, '!pk:']);
  // Замена в рилсе (владелец 2026-12-04): сначала персонаж по портретам («Выбрать»), потом его образы — «Подтвердить» и «Назад».
  const swapS = store.create(OWNER, 'reel', { reel: { id: `fc-swap-${tag}`, duration: 5 }, step: 'choose', swaps: [],
    analysis: { summary_short: 'проба', characters: [{ id: 1, label: 'девушка' }] } }, { current: false });
  await step('Замена: человек → портрет персонажа с «Выбрать», «Новое фото», «Отмена»', () => press(`pick:${swapS.id}:1`, { message_id: 99201, date: 0, chat, text: 'замены' }),
    ['Кем заменить', 'Выбрать', `pk:${swapS.id}:`, `newphoto:${swapS.id}`, `unpick:${swapS.id}`, '!ps:']);
  await step('Замена: «Выбрать» — образы персонажа с «Подтвердить» и «Назад»', () => press(`pk:${swapS.id}:0`, photoMsg),
    ['editMessageMedia', 'Подтвердить', `ps:${swapS.id}:0`, `pc:${swapS.id}:`, 'Назад']);
  store.remove(swapS.id); // проверочный рилс — убираем сразу
  await step('Выбрать — что изменить, подписью на месте карточки', () => press(`ps:${w.id}:0`, photoMsg), ['Что изменить в этом образе', 'editMessageMedia', '!sendMessage', '!sendPhoto']);
  await step('Другой персонаж — листание на месте вопроса', () => press(`wpick:${w.id}`, photoMsg), ['editMessageMedia', 'Кого переодеваем', '!sendPhoto']);
  // До /photo: дальше «текущей» станет фотосессия — текст «привет» ниже не уйдёт в раздевалку (там он запустил бы платное).
  await step('«Изменить» с карточки образа — вопрос на её месте', () => press('pw:b:0', photoMsg), ['Что изменить в этом образе', 'editMessageMedia', '!sendPhoto']);
  await step('«Фотостудия» с карточки образа — пришлите референс, на её месте', () => press('pn:b:0', photoMsg), ['Пришлите фото-референс', 'editMessageMedia', '!sendPhoto']);
  const p = lastSession('photo');
  // «Редактировать» под готовым фото: просьба написать правку — новым сообщением, фото не трогаем; «Отмена» — без трат.
  // Текст правки здесь не шлём: он запустил бы агента и Seedream (платно).
  // Готовое фото — крошечный PNG в папке прогона («Редактировать» и «Другой референс» под ним).
  const shotFile = path.join(testDir('flow-check', tag), 'photo-1.png');
  fs.mkdirSync(path.dirname(shotFile), { recursive: true });
  fs.writeFileSync(shotFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  store.update(p.id, (x) => { x.step = 'image_ready'; x.mode = 'ref'; x.images = [{ n: 1, mode: 'ref', key: 'tests/none.png', file: shotFile, model: 'seedream' }]; });
  await step('Редактировать под готовым фото — просьба новым сообщением', () => press(`pedit:${p.id}:1`, photoMsg), ['sendMessage', 'Правка фото №1', `peditno:${p.id}`, '!editMessageMedia', '!editMessageCaption', '!deleteMessage']);
  check('Редактировать — фотосессия ждёт текст правки и стала текущей', store.load(p.id).step === 'await_edit' && store.load(p.id).editing?.n === 1 && store.current(OWNER)?.id === p.id);
  await step('Редактировать несуществующее фото — подсказка, без экранов', () => press(`pedit:${p.id}:9`, photoMsg), ['Это фото не найдено', '!sendMessage']);
  const askMsg = { message_id: 7, date: 0, chat, text: 'Правка фото №1' };
  await step('Отмена правки — в том же сообщении', () => press(`peditno:${p.id}`, askMsg), ['editMessageText', 'Правка отменена', '!sendMessage']);
  check('Отмена правки — фото снова готово, правка забыта', store.load(p.id).step === 'image_ready' && !store.load(p.id).editing);
  // «Другой референс» под готовым фото: новая фотосессия того же образа, просьба — новым сообщением, фото не трогаем.
  await step('Другой референс под готовым фото — просьба новым сообщением', () => press(`pnext:${p.id}`, photoMsg), ['sendMessage', 'Пришлите фото-референс', '!editMessageMedia', '!editMessageCaption', '!deleteMessage']);
  const p2 = lastSession('photo');
  const p1 = store.load(p.id); // свежая копия
  check('Другой референс — новая фотосессия того же образа ждёт фото и стала текущей', p2 && p2.id !== p1.id && p1.charId && p2.charId === p1.charId && p2.vid === p1.vid
    && p2.step === 'await_ref' && store.current(OWNER)?.id === p2.id && p1.step === 'image_ready');
  check('перед текстом «привет» текущая — фотосессия (текст в неё не попадёт)', store.current(OWNER)?.kind === 'photo' && store.current(OWNER)?.step === 'await_ref');
  await step('непонятный текст — подсказка и пульт', () => say('привет'), ['Пришлите ссылку на рилс', 'm:mychars']);
  await step('название раздела текстом — больше не раздел, подсказка', () => say('👤 Мои персонажи'), ['Пришлите ссылку на рилс']);
  await step('В меню', () => press('home'), ['Пульт']);
  // «🏠» (убирает старую клавиатуру) — сразу удаляется (владелец 2026-12-04).
  store.uiFlag(chat.id, 'keyboardRemoved', false);
  await step('В меню, клавиатура ещё не убрана — «🏠» отправлен и сразу удалён', () => press('home'), ['🏠', 'remove_keyboard', 'deleteMessage', 'Пульт']);
  await step('Добавить персонажа', () => press('m:addchar'), ['Новый персонаж', 'альбом до 10', 'В подписи']);

  // ── выдуманный рилс: 1080p, новая замена, повторная ссылка; в конце прогон убирает его сам ──
  const keys = [`tests/flow-check/${tag}/ref.mp4`, `tests/flow-check/${tag}/gen-1.mp4`, `tests/flow-check/${tag}/gen-2.mp4`, `tests/flow-check/${tag}/gen-2-1080p.mp4`];
  fakeKeys = keys;
  const url = `https://www.instagram.com/reel/FLOWCHECK${tag}/`;
  fake = store.create(OWNER, 'reel', {
    step: 'result', srcUrl: url,
    reel: { id: 'fake', duration: 5, r2Key: keys[0], hasAudio: false, source: { id: `FLOWCHECK${tag}`, url, author: 'проверка' } },
    analysis: {
      summary_short: 'Проверочный рилс — его удаляет flow-check.', description_full: 'Девушка идёт по коридору.',
      characters: [{ id: 1, label: 'девушка в коридоре' }], shots: [], people_count: 1,
    },
    swaps: [{ characterId: 1, charId: 'x', vid: 'v1', photoKey: 'x', name: 'черновик', outfit: 'video' }],
    prompt: { text: 'черновик промпта', mode: 'edit', edited: false },
  });
  const fakeDir = sessionDir('reel', fake.id);
  fs.mkdirSync(fakeDir, { recursive: true });
  for (const f of ['ref.mp4', 'gen-1-flash.mp4', 'gen-2-pro.mp4', 'gen-2-pro-1080p.mp4']) fs.writeFileSync(path.join(fakeDir, f), 'x');
  const snap = [{ characterId: 1, charId: 'c1', vid: 'v1', photoKey: 'k', name: 'кудрявая шатенка', variantTitle: 'свитшот', outfit: 'mine', label: 'девушка в коридоре' }];
  store.update(fake.id, (x) => {
    x.results = [
      { n: 1, model: 'flash', file: path.join(fakeDir, 'gen-1-flash.mp4'), r2Key: keys[1], at: new Date().toISOString() },
      { n: 2, model: 'pro', usd: 2.5, file: path.join(fakeDir, 'gen-2-pro.mp4'), r2Key: keys[2], at: new Date().toISOString(), swaps: snap, prompt: { text: 'промпт второго видео', mode: 'edit', edited: false },
        hd: { file: path.join(fakeDir, 'gen-2-pro-1080p.mp4'), r2Key: keys[3], usd: 0.04, seconds: 20, at: new Date().toISOString() } },
    ];
  });
  for (const k of keys) await r2.putObject(k, Buffer.from('flow-check'), 'video/mp4');

  // 1080p (2026-11-28) — только бесплатные ветки: готовый файл и «уже делается». Платную задачу прогон не создаёт.
  await step('1080p уже есть — тот же файл документом, без оплаты', () => press(`hd:${fake.id}:2`, videoMsg),
    ['Присылаю 1080p', 'sendDocument', 'disable_content_type_detection', '1080p', 'reply_parameters', '!sendVideo']);
  store.update(fake.id, (x) => { x.hdJob = { n: 1, statusId: 5, createdAt: Date.now() }; });
  await step('1080p уже делается — предупреждение, новой задачи нет', () => press(`hd:${fake.id}:1`, videoMsg), ['уже делается', '!sendMessage']);
  store.update(fake.id, (x) => { x.hdJob = null; });
  // 2.0 Fast убран (2026-11-29): кнопки старых экранов — молча, без экрана и без задачи.
  await step('2.0 Fast на старом экране моделей — молча', () => press(`model:${fake.id}:fast`), ['answerCallbackQuery', '!editMessageText', '!sendMessage']);
  await step('Запустить 2.0 Fast со старого экрана — молча, задачи нет', () => press(`go:${fake.id}:fast`), ['answerCallbackQuery', '!editMessageText', '!sendMessage']);
  check('после старой кнопки 2.0 Fast генерация не началась', !store.load(fake.id).job && store.load(fake.id).step !== 'generating');
  await step('Изменить промпт — просьба на месте экрана', () => press(`edit:${fake.id}`), ['editMessageText', 'Свой промпт', `menu:${fake.id}`, '!sendMessage']);
  await step('Новая замена под готовым видео — новым сообщением, видео остаётся', () => press(`fresh:${fake.id}`, videoMsg), ['Новая замена', 'pick:', '!select:', 'sendMessage', '!deleteMessage']);
  const afterFresh = store.load(fake.id);
  check('после «Новая замена» черновик пуст, готовые на месте', !afterFresh.swaps.length && !afterFresh.prompt && afterFresh.results.length === 2);
  await step('персонаж рилса — портрет персонажа на месте экрана', () => press(`pick:${fake.id}:1`), ['editMessageMedia', `pk:${fake.id}:0`, `newphoto:${fake.id}`, '!sendPhoto']);
  await step('Новое фото — просьба вместо карточки', () => press(`newphoto:${fake.id}`, photoMsg), ['Пришлите фото нового персонажа', 'deleteMessage']);
  await step('Отмена — экран замены вместо просьбы', () => press(`unpick:${fake.id}`), ['editMessageText', 'Новая замена', '!sendMessage']);
  await step('персонаж рилса ещё раз', () => press(`pick:${fake.id}:1`), ['editMessageMedia']);
  await step('Выбрать — экран замен (картинка образа) вместо карточки', () => press(`ps:${fake.id}:0`, photoMsg),
    ['editMessageMedia', '🔁 <b>Замена', `done:${fake.id}`, 'Одежда персонажа', 'home:r', '!rclose:', '!sendMessage', 'проверка —']);
  store.update(fake.id, (x) => { x.swaps = []; x.step = 'choose'; });
  check('повторная ссылка находит рилс', findSameReel(OWNER, `https://instagram.com/reels/FLOWCHECK${tag}?igsh=abc`)?.id === fake.id);
  // Без находки бот начал бы скачивать по ссылке — поэтому сообщение шлём, только если находка есть.
  if (findSameReel(OWNER, `${url}?igsh=abc`)?.id === fake.id) {
    await step('повторная ссылка — рилс уже есть, без предложения замены', () => say(`${url}?igsh=abc`), ['Этот рилс уже есть', `redl:${fake.id}`, '!fresh:']);
  }
  // Новый рилс не уводит «текущую» сессию: текст и фото для другого дела не уйдут в него.
  const curBefore = store.current(OWNER)?.id;
  const quiet = store.create(OWNER, 'reel', { srcUrl: 'https://example.com/flow-check' }, { current: false });
  check('новый рилс не становится текущим', store.current(OWNER)?.id === curBefore && curBefore !== quiet.id);

  // «Видеостудия» (2026-12-05; до этого «Анимировать по рилсу»): ссылка на рилс (выдуманный рилс уже есть,
  // скачивания не будет) или пересланный рилс. Образ из базы только читается.
  const look = chars.items(OWNER)[0];
  const lookCv = chars.variant(look.charId, look.vid);
  await step('Видеостудия — просьба прислать рилс или промпт на месте карточки', () => press('vs:b:0', photoMsg),
    ['editMessageMedia', 'Видеостудия', 'перешлите', '!sendVideo', '!ru:', '!rp:']);
  check('образ ждёт рилс', store.current(OWNER)?.kind === 'lookreel' && store.current(OWNER)?.step === 'await_reel');
  await step('ссылка на рилс (уже есть) — сразу экран замены этим образом, вопрос убран', () => say(url),
    ['sendPhoto', '🔁 <b>Замена', `девушка в коридоре → <b>${look.name}`, `done:${fake.id}`, 'deleteMessage', '!Этот рилс уже есть']);
  const afterLook = store.load(fake.id);
  check('По рилсу: в черновике одна замена — этот образ (обе картинки листа), промпта нет', afterLook.swaps.length === 1 && afterLook.swaps[0].charId === look.charId
    && afterLook.swaps[0].vid === look.vid && JSON.stringify(afterLook.swaps[0].imageKeys) === JSON.stringify(chars.lookImageKeys(lookCv.variant))
    && !afterLook.prompt && store.current(OWNER)?.id === fake.id);
  // ◀ ▶ — другие образы этого персонажа (владелец 2026-12-05), галочка одежды — для активной замены.
  const looksHere = chars.items(OWNER).filter((x) => x.charId === look.charId);
  if (looksHere.length > 1) {
    await step('▶ — следующий образ персонажа на том же экране', () => press(`rlk:${fake.id}:1`, photoMsg), ['editMessageMedia', `2 / ${looksHere.length}`, '!sendPhoto']);
    const afterArrow = store.load(fake.id).swaps[0];
    check('замена — следующим образом, одежда как была', afterArrow.vid === looksHere[1].vid && afterArrow.charId === look.charId && afterArrow.outfit === 'video'
      && JSON.stringify(afterArrow.imageKeys) === JSON.stringify(chars.lookImageKeys(chars.variant(look.charId, looksHere[1].vid).variant)));
    await press(`rlk:${fake.id}:0`, photoMsg);
  } else console.log('… у персонажа один образ — стрелки не проверены');
  await step('галочка «Одежда персонажа»', () => press(`outfit:${fake.id}:1`, photoMsg), ['editMessageMedia', '☑ Одежда персонажа', 'одежда: <b>персонажа']);
  await step('ссылка ещё раз (образ уже не ждёт) — обычное «рилс уже есть»', () => say(url), ['Этот рилс уже есть', '!🔁 <b>Замена']);
  store.update(fake.id, (x) => { x.analysis.characters.push({ id: 2, label: 'парень у окна' }); });
  await press('vs:b:0', photoMsg);
  await step('ссылка (в кадре двое) — кого заменить', () => say(url), ['Кого в рилсе заменить', `rw:${fake.id}:1`, `rw:${fake.id}:2`]);
  await step('заменить второго — экран замен', () => press(`rw:${fake.id}:2`), ['🔁 <b>Замена', `парень у окна → <b>${look.name}`, 'Без изменений: девушка в коридоре']);
  check('По рилсу: заменён второй', store.load(fake.id).swaps.map((w) => w.characterId).join() === '2');
  store.update(fake.id, (x) => { x.analysis.characters.pop(); x.swaps = []; x.step = 'choose'; });

  // Оповещение о неудаче: статус — коротко, подробности — новым сообщением ответом на статус.
  calls = [];
  await notifyFail(bot.api, OWNER, 555, reelViews.failed(store.load(fake.id), 'Seedance: проверка', { paid: 0 }));
  const edited = calls.find((c) => c.method === 'editMessageText');
  const sent = calls.find((c) => c.method === 'sendMessage');
  check('неудача: статус «подробности ниже», новое сообщение ответом на статус',
    edited?.payload.message_id === 555 && /подробности ниже/.test(edited.payload.text)
    && /Замена в рилсе не получилась/.test(sent?.payload.text) && /Деньги не списаны/.test(sent.payload.text) && sent.payload.reply_parameters?.message_id === 555);
  await step('Забрать видео ещё раз — нечего забирать', () => press(`refetch:${fake.id}`), ['уже забрано']);

  store.update(fake.id, (x) => { x.job = { model: 'flash', messageId: 1, createdAt: Date.now() }; });
  await step('Новая замена во время генерации — нельзя', () => press(`fresh:${fake.id}`), ['Идёт генерация этого рилса']);
  await press('vs:b:0', photoMsg);
  await step('По рилсу во время генерации — нельзя', () => say(url), ['идёт генерация']);
  store.update(fake.id, (x) => { x.job = null; });
  // Экрана удаления рилса в боте больше нет (2026-12-06) — выдуманный рилс убирает сам прогон.
  const fakeId = fake.id;
  await dropFake();
  const r2Left = (await Promise.all(keys.map((k) => fetch(r2.linkFor(k)).then((r) => r.status)))).filter((st) => st !== 404).length;
  check('выдуманный рилс убран: сессии нет, папки нет, R2 пуст', !fs.existsSync(path.join(DATA, 'sessions', `${fakeId}.json`)) && !fs.existsSync(fakeDir) && r2Left === 0, `(в R2 осталось ${r2Left} из ${keys.length})`);

  // ── группа с темами (2026-12-01): привязка, тишина на обычные сообщения, архив по темам типов ──
  fs.mkdirSync(GROUP_DIR, { recursive: true }); // групп нет — ни одна не подключена (папка прогона, не data/groups)
  // thread — тема (без неё — General); replyTo — ответом на это сообщение (в теме без ответа Telegram ставит «тема создана»);
  // who — кто пишет (владелец, админ группы, просто участник); inChat — группа (по умолчанию первая).
  const sayGroup = (text, thread, replyTo, who = from, inChat = gchat) => bot.handleUpdate({
    update_id: nextId++,
    message: {
      message_id: nextId++, date: 0, chat: inChat, from: who, text,
      ...(thread ? { message_thread_id: thread, is_topic_message: true } : {}),
      ...(thread ? { reply_to_message: replyTo ? { message_id: replyTo, date: 0, chat: gchat } : { message_id: thread, date: 0, chat: gchat, forum_topic_created: { name: 'тема', icon_color: 0 } } } : {}),
      ...(text.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] } : {}),
    },
  });
  const pressAs = (who, data, message) => bot.handleUpdate({ update_id: nextId++, callback_query: { id: String(nextId++), from: who, chat_instance: 'x', data, message } });
  const groupJson = () => JSON.parse(fs.readFileSync(GROUP_FILE, 'utf8'));
  const editGroupJson = (fn) => { const gj = groupJson(); fn(gj); fs.writeFileSync(GROUP_FILE, JSON.stringify(gj, null, 2)); };
  const START = `/start@${bot.botInfo.username}`;

  // ── развёртывание по /start@бот (2026-12-03): темы по порядку, в каждой закреплённая подсказка, пульт ──
  await step('Неподключённая группа: обычное сообщение — подсказка про /start@бот, без привязки', () => sayGroup('привет'), [START, '!createForumTopic']);
  check('после «привет» группа не подключена', group.load(gchat.id) === null);
  fakeGroup.forum = false;
  await step('/start@бот, а темы выключены — просьба включить темы', () => sayGroup(START), ['sendMessage', 'выключены темы', '!createForumTopic', '!Бот развёрнут']);
  check('группа без тем не подключена', group.load(gchat.id) === null);
  fakeGroup.forum = true; fakeGroup.topics = false; fakeGroup.pin = false;
  await step('Нет прав на темы и закрепление — просьба дать оба права', () => sayGroup(START), ['Управление темами', 'Закрепление сообщений', '!createForumTopic']);
  fakeGroup.topics = true; fakeGroup.pin = true;
  await step('/start@другого_бота — не нам: тишина', () => sayGroup('/start@other_bot'), ['!createForumTopic', '!Бот развёрнут']);
  // Бот работает только в группах, которые создал его владелец (2026-12-03).
  await step('Группу создал не владелец бота — не подключается', () => sayGroup(START, null, null, from, gchat3), ['которые создали вы сами', '!createForumTopic', '!Бот развёрнут']);
  check('чужая группа не подключена', group.load(gchat3.id) === null);
  await step('Админ пишет «от имени группы» — подсказка выключить анонимность', () => sayGroup(START, null, null, { id: 1087968824, is_bot: true, first_name: 'Group' }, gchat3),
    ['Анонимность', '!createForumTopic']);
  // Платформу убрали 2026-12-12: группу, которую на ней подключил чужой человек (в файле группы ownerId — не владелец
  // бота), бот не обслуживает — для него она не подключена (пульт, разделы, выкладка, списки групп); файл остаётся как был.
  {
    const fileP = path.join(GROUP_DIR, `${pchat.id}.json`);
    fs.writeFileSync(fileP, JSON.stringify({
      chatId: pchat.id, title: pchat.title, boundAt: '2026-12-06T10:00:00.000Z', deployedAt: '2026-12-06T10:01:00.000Z', ownerId: FOREIGN.id, pultId: 64100,
      topics: { reels: { threadId: 64101, name: 'Входящие видео', emoji: group.TOPICS.reels.emoji, at: '2026-12-06T10:00:30.000Z', pinId: 64102, pinHash: 'old' } },
      posted: {},
    }, null, 2));
    const bytesP = fs.readFileSync(fileP);
    const pultP = { message_id: 64100, date: 0, chat: pchat, text: 'Пульт' };
    // Шаги, где группой занимаются её админ, хозяин и запуск бота: в чужую группу бот не должен ни писать, ни править.
    const toP = [];
    const stepP = async (name, fn, expect) => { await step(name, fn, expect); toP.push(...calls.filter((c) => c.payload.chat_id === pchat.id).map((c) => c.method)); };
    check('Платформа: группа с чужим ownerId не подключена — load, isBound, список групп', group.load(pchat.id) === null && !group.isBound(pchat.id)
      && !group.all().some((g) => g.chatId === pchat.id) && group.all().length === 0);
    group.forgetAdmins();
    await stepP('Платформа: админ чужой группы пишет в General — тишина', () => sayGroup('просто текст', null, null, ADMIN, pchat), ['!sendMessage', '!Пришлите ссылку']);
    await stepP('Платформа: её хозяин пишет /start@бот — тишина, не подключается', () => sayGroup(START, null, null, FOREIGN, pchat),
      ['!sendMessage', '!createForumTopic', '!Бот развёрнут', '!Разворачиваю']);
    await stepP('Платформа: админ жмёт «Персонажи» под её пультом — до разделов не доходит', () => pressAs(ADMIN, 'm:mychars', pultP),
      ['!sendPhoto', '!editMessageMedia', '!editMessageText', '!sendMessage']);
    await stepP('Платформа: админ жмёт «В меню» под её пультом — тишина', () => pressAs(ADMIN, 'nav:root', pultP), ['!editMessageText', '!sendMessage', '!Пульт']);
    check('Платформа: группа не подключилась', group.load(pchat.id) === null);
    await step('Платформа: владелец жмёт кнопку под её пультом — «группа не подключена»', () => press('nav:root', pultP), ['не подключена к боту', '!editMessageText']);
    await step('Платформа: владелец пишет там — как в неподключённой: подсказка про /start@бот', () => sayGroup('привет', null, null, from, pchat), [START, '!createForumTopic', '!Пришлите ссылку']);
    await step('Платформа: владелец (не создатель) — /start@бот: подключить нельзя', () => sayGroup(START, null, null, from, pchat),
      ['которые создали вы сами', '!createForumTopic', '!Бот развёрнут']);
    check('Платформа: выкладка в чужую группу не идёт', await group.publishReel(bot.api, { id: 'fc-platform', chatId: pchat.id, reel: { id: 'fc-platform', duration: 5 } }) === null);
    await stepP('Платформа: запуск бота — пульт и темы чужой группы не трогаются', async () => { await ensurePult(bot.api); await group.refreshTopics(bot.api); },
      ['!getChat', '!editForumTopic', '!sendMessage', '!pinChatMessage']);
    check('Платформа: в чужую группу по её админу, хозяину и при запуске бот ничего не отправил и не правил', toP.length === 0, `(${toP.join(', ')})`);
    check('Платформа: файл чужой группы цел — не удалён и не переписан', fs.existsSync(fileP) && fs.readFileSync(fileP).equals(bytesP));
  }
  // «Персонажи» с 2026-12-05 не создаются (владелец): персонажи — в пульте.
  await step('/start@бот — развёрнут: 5 тем по порядку (без «Персонажей»), подсказки закреплены, отчёт и пульт в General', () => sayGroup(START),
    ['createForumTopic Входящие видео', 'createForumTopic Входящие фото', 'createForumTopic Корзина', 'Бот развёрнут', 'Пульт', 'pinChatMessage', '!createForumTopic Персонажи']);
  check('привязка записана', group.load(gchat.id)?.chatId === gchat.id && group.load(gchat.id)?.title === gchat.title && !!group.load(gchat.id)?.deployedAt);
  check('темы созданы в порядке «Входящие видео, Входящие фото, Видео, Фотостудия, Корзина»',
    calls.filter((c) => c.method === 'createForumTopic').map((c) => c.payload.name).join(',') === group.DEPLOY.map((k) => group.TOPICS[k].name).join(','));
  check('в каждой теме — своя подсказка, закреплена', group.DEPLOY.every((k) => {
    const t = group.load(gchat.id).topics[k];
    return t?.pinId && calls.some((c) => c.method === 'sendMessage' && c.payload.message_thread_id === t.threadId && c.payload.text.includes(group.TOPICS[k].name))
      && calls.some((c) => c.method === 'pinChatMessage' && c.payload.message_id === t.pinId);
  }));
  check('у каждой темы значок из разрешённых (icon_custom_emoji_id) и он записан', group.DEPLOY.every((k) => {
    const c = calls.find((x) => x.method === 'createForumTopic' && x.payload.name === group.TOPICS[k].name);
    return c?.payload.icon_custom_emoji_id === group.TOPICS[k].emoji && group.load(gchat.id).topics[k].emoji === group.TOPICS[k].emoji;
  }));
  // Прогресс развёртывания (владелец 2026-12-04): в личном чате владельца и в General — «шаг N из M» с полоской; итог —
  // в личный чат на месте прогресса; прогресс в General удалён, в группе остаются пульт и подсказки.
  check('развёртывание: прогресс в личном чате и в General, итог «Бот развёрнут» — в личный чат, прогресс в General удалён', (() => {
    const prog = calls.filter((c) => c.method === 'sendMessage' && /Разворачиваю бота/.test(c.payload.text || ''));
    const toOwner = prog.find((c) => c.payload.chat_id === OWNER);
    const toGroup = prog.find((c) => c.payload.chat_id === gchat.id);
    const final = calls.find((c) => c.method === 'editMessageText' && c.payload.chat_id === OWNER && /Бот развёрнут/.test(c.payload.text || ''));
    const inGroup = calls.some((c) => c.method === 'sendMessage' && c.payload.chat_id === gchat.id && /Бот развёрнут/.test(c.payload.text || ''));
    const deleted = calls.some((c) => c.method === 'deleteMessage' && c.payload.chat_id === gchat.id);
    const pult = calls.some((c) => c.method === 'sendMessage' && /^🏠 <b>Пульт/.test(c.payload.text || ''));
    return !!toOwner && !!toGroup && /Шаг 1 из 8/.test(toOwner.payload.text) && !!final && !inGroup && deleted && pult;
  })());
  check('итог развёртывания: названия тем — ссылки на сами темы', (() => {
    const final = calls.find((c) => c.method === 'editMessageText' && c.payload.chat_id === OWNER && /Бот развёрнут/.test(c.payload.text || ''));
    const id = String(gchat.id).replace(/^-100/, '');
    return group.DEPLOY.every((k) => final?.payload.text.includes(`<a href="https://t.me/c/${id}/${group.load(gchat.id).topics[k].threadId}">${group.TOPICS[k].name}</a>`));
  })());
  check('прогресс: шаги с полоской и процентом',calls.some((c) => /Шаг \d из 8 · тема «/.test(c.payload?.text || '') && /▓.*%/.test(c.payload?.text || '')));
  // Два прохода (владелец 2026-12-07: новые темы не все видны в списке): сначала все темы, потом подсказки в них.
  check('развёртывание: сначала созданы все темы, только потом в них пишутся подсказки; у подсказок свой шаг', (() => {
    const threads = new Set(group.DEPLOY.map((k) => group.load(gchat.id).topics[k].threadId));
    const lastCreate = calls.map((c) => c.method).lastIndexOf('createForumTopic');
    const firstHint = calls.findIndex((c) => c.method === 'sendMessage' && threads.has(c.payload.message_thread_id));
    const firstPin = calls.findIndex((c) => c.method === 'pinChatMessage');
    return calls.filter((c) => c.method === 'createForumTopic').length === group.DEPLOY.length && lastCreate < firstHint && lastCreate < firstPin
      && calls.some((c) => /Шаг 7 из 8 · подсказки в темах/.test(c.payload?.text || ''));
  })());
  await step('Повторный /start — ничего не поменялось: без новых тем и подсказок, итог «на месте» — в личный чат', () => sayGroup('/start'),
    ['Пульт', '!createForumTopic', '!Бот развёрнут', '!Достроил', 'темы и подсказки на месте']);
  editGroupJson((gj) => { gj.topics.posts.pinHash = 'old'; });
  await step('Подсказка поменялась — /start правит её на месте', () => sayGroup('/start'), ['editMessageText', 'Достроил', /обновил подсказки: «<a href="https:\/\/t\.me\/c\/\d+\/\d+">Входящие фото<\/a>»/, '!createForumTopic']);
  editGroupJson((gj) => { gj.topics.reels.name = 'Рилсы'; delete gj.topics.reels.emoji; });
  await step('Старая тема «Рилсы» — /start переименовывает во «Входящие видео» и ставит значок', () => sayGroup('/start'),
    ['editForumTopic Входящие видео', /новые названия и значки: «<a href="https:\/\/t\.me\/c\/\d+\/\d+">Входящие видео<\/a>»/, '!createForumTopic']);
  check('переименование — с значком', calls.some((c) => c.method === 'editForumTopic' && c.payload.icon_custom_emoji_id === group.TOPICS.reels.emoji)
    && group.load(gchat.id).topics.reels.name === 'Входящие видео');
  // Этап К: темы переименованы — при запуске бот сам переименовывает их в подключённых группах и правит подсказки
  // (без /start); всё уже как надо — ни одного запроса.
  editGroupJson((gj) => { gj.topics.video.name = 'Видео'; gj.topics.photo.name = 'Фотостудия'; gj.topics.photo.pinHash = 'old'; });
  let renamedAtStart = 0;
  await step('К: запуск бота — старые темы «Видео» и «Фотостудия» переименованы, подсказка поправлена на месте', async () => { renamedAtStart = await group.refreshTopics(bot.api); },
    ['editForumTopic Готовые видео', 'editForumTopic Готовые фото', 'editMessageText', '🎨 <b>Готовые фото</b>', '!createForumTopic', '!sendMessage']);
  check('К: переименованы две темы, названия записаны', renamedAtStart === 2 && group.load(gchat.id).topics.video.name === 'Готовые видео' && group.load(gchat.id).topics.photo.name === 'Готовые фото');
  await step('К: следующий запуск — менять нечего, запросов нет', () => group.refreshTopics(bot.api), ['!editForumTopic', '!editMessageText', '!sendMessage']);
  check('К: без единого запроса к Telegram', calls.length === 0, `(${calls.map((c) => c.method).join(', ')})`);
  // Английский бот (BOT_LANG=en): названия тем, подсказки и отчёт — по-английски.
  const langWas = config.lang; // прогон с BOT_LANG=en (FLOW_DUMP) остаётся английским до конца
  config.lang = 'en';
  check('английский: темы, подсказки и отчёт', group.TOPICS.reels.name === 'Inbox Videos' && group.TOPICS.trash.name === 'Trash'
    && topicHelp('posts').startsWith('📱 <b>Inbox Photos') && group.deployText({ first: true, created: [], updated: [], failed: [] }).includes('The bot is set up'));
  config.lang = langWas;
  editGroupJson((gj) => { delete gj.topics.trash; });
  await step('Темы нет — /start создаёт её с подсказкой', () => sayGroup('/start'), ['createForumTopic Корзина', 'pinChatMessage', /создал тему «<a href="https:\/\/t\.me\/c\/\d+\/\d+">Корзина<\/a>»/]);
  const postsThread = group.load(gchat.id).topics.posts.threadId;
  await step('/help во «Входящих фото» — подсказка этой темы, в этой теме', () => sayGroup('/help', postsThread), ['Входящие фото', 'посты Instagram', '2 из 5', 'Взять одежду', 'в General', '!Как пользоваться']);
  check('подсказка — в теме «Входящие фото»', calls.some((c) => c.method === 'sendMessage' && c.payload.message_thread_id === postsThread && /Входящие фото/.test(c.payload.text)));
  await step('/help в General — общая помощь', () => sayGroup('/help'), ['Как пользоваться', 'Группа.']);
  // General → «Персонажи» — карточка с «Удалить», «Образы», «Добавить персонажа» (в личном чате их нет).
  await step('General → «Персонажи» — карточка с действиями', () => press('m:mychars', { message_id: 99001, date: 0, chat: gchat, text: 'Пульт' }),
    ['cdq:b:0', 'lv:b:', 'Образы', 'm:addchar', '!cr:b:0', '!Вернуть в тему', '!только посмотреть']);
  // General — рабочий чат (2026-12-01): там бот отвечает как в личном чате; ссылок прогон не шлёт (скачивание — сеть).
  const toGeneral = (m) => calls.filter((c) => c.method === m && c.payload.chat_id === gchat.id);
  await step('Текст в General — подсказка (пульт закреплён)', () => sayGroup('просто текст'), ['sendMessage', 'Пришлите ссылку на рилс', 'Пульт закреплён']);
  check('ответ — в General группы (без темы)', toGeneral('sendMessage').length > 0 && toGeneral('sendMessage').every((c) => !c.payload.message_thread_id));
  await step('/start в General — пульт: новым сообщением, закреплён, /start убран', () => sayGroup('/start'), ['Пульт', 'pinChatMessage', 'deleteMessage', '!Группа подключена']);
  check('пульт запомнен', !!group.load(gchat.id)?.pultId);
  {
    // Этап В (владелец 2026-12-06): сначала статус в группе, потом убрана команда, потом сообщение в личный чат.
    const deploying = (id) => (c) => c.method === 'sendMessage' && c.payload.chat_id === id && /Разворачиваю бота/.test(c.payload.text || '');
    const iStatus = calls.findIndex(deploying(gchat.id));
    const iCmd = calls.findIndex((c) => c.method === 'deleteMessage' && c.payload.chat_id === gchat.id);
    const iDm = calls.findIndex(deploying(OWNER));
    check('/start: сначала статус в группе, потом убрана команда, потом личный чат', iStatus >= 0 && iStatus < iCmd && iCmd < iDm, `(${iStatus} ${iCmd} ${iDm})`);
  }
  // Пульт не превращается в карточку и не пропадает (жалоба владельца 2026-12-02).
  const pultMsg = { message_id: group.load(gchat.id).pultId, date: 0, chat: gchat, text: 'Пульт' };

  // ── кто пользуется ботом (2026-12-03): админы группы — всё, кроме «Настроек»; участник и личка админа — нет ──
  group.forgetAdmins();
  await step('Админ группы пишет в General — бот отвечает', () => sayGroup('просто текст', null, null, ADMIN), ['sendMessage', 'Пришлите ссылку на рилс']);
  await step('Админ: /settings — только владельцу', () => sayGroup('/settings', null, null, ADMIN), ['только у владельца', '!set:google']);
  await step('Админ: «Настройки» под пультом — только владельцу', () => pressAs(ADMIN, 'nav:settings', pultMsg), ['answerCallbackQuery', 'только у владельца', '!editMessageText']);
  // Подменю «Настроек» и смена языка (2026-12-04) — тоже только владельцу.
  for (const data of ['nav:keys', 'nav:models', 'nav:lang', 'lang:en']) {
    await step(`Админ: ${data} — только владельцу`, () => pressAs(ADMIN, data, pultMsg), ['только у владельца', '!editMessageText']);
  }
  check('админ язык не поменял', i18nLang() === 'ru');
  await step('Участник (не админ) пишет в General — тишина', () => sayGroup('просто текст', null, null, STRANGER), ['!sendMessage']);
  await step('Участник нажимает кнопку — объяснение, ничего не делается', () => pressAs(STRANGER, 'nav:root', pultMsg), ['Бот слушается только админов', '!editMessageText']);
  await step('Админ группы в личном чате — тишина (там только владелец)', () => bot.handleUpdate({ update_id: nextId++, message: {
    message_id: nextId++, date: 0, chat: { id: ADMIN.id, type: 'private', first_name: 'Админ' }, from: ADMIN, text: '/start',
    entities: [{ type: 'bot_command', offset: 0, length: 6 }] } }), ['!sendMessage']);
  // У админа своя «текущая задача»: в той же теме он не перехватывает фото и текст, которых ждёт задача владельца.
  const asWho = (who, fn) => runIn({ chatId: gchat.id, threadId: postsThread, track: true, sid: null, incoming: [], userId: who.id }, fn);
  asWho(from, () => store.setCurrent(gchat.id, 'fc-owner-cur'));
  asWho(ADMIN, () => store.setCurrent(gchat.id, 'fc-admin-cur'));
  const curJson = JSON.parse(fs.readFileSync(path.join(DATA, 'current.json'), 'utf8'));
  check('текущая задача у владельца и админа — своя (в одной теме)',
    curJson[`${gchat.id}:${postsThread}`] === 'fc-owner-cur' && curJson[`${gchat.id}:${postsThread}:u${ADMIN.id}`] === 'fc-admin-cur');
  asWho(from, () => store.setCurrent(gchat.id, null));
  asWho(ADMIN, () => store.setCurrent(gchat.id, null));
  await step('«Персонажи» под пультом — карточка отдельным сообщением, пульт остаётся', () => press('m:mychars', pultMsg),
    ['sendPhoto', 'cdq:b:0', 'Образы', 'Добавить персонажа', 'Закрыть', '!editMessageMedia', '!editMessageText', '!deleteMessage']);
  const cardMsg = { message_id: 4444, date: 0, chat: gchat, photo: [{ file_id: 'x', file_unique_id: 'x', width: 1, height: 1 }], caption: 'карточка' };
  // «Образы» в группе: раскладка владельца 2026-12-05, «Назад | Закрыть»; «Изменить» и «Новый образ» — раздевалка.
  const lookMsg = { ...cardMsg, message_id: 4445 };
  await step('«Образы» в группе — образ с действиями, «Назад | Закрыть»', () => press('lv:b:0', lookMsg),
    ['editMessageMedia', 'Фотостудия', 'Видеостудия', 'Изменить', 'Новый образ', 'pc:b:', 'Закрыть', '!sendPhoto']);
  await step('«Изменить» — вопрос раздевалки на месте образа', () => press('pw:b:0', lookMsg), ['editMessageMedia', 'Что изменить в этом образе', 'Сохраняется новым образом', 'wpick:']);
  await step('«Новый образ» — одежда на боди', () => press('nl:b:0', lookMsg), ['editMessageMedia', 'Новый образ', 'Надену новую одежду на боди', '!wpick:']);
  check('«Новый образ» — раздевалка от боди', lastSession('wardrobe')?.fresh === true && lastSession('wardrobe')?.vid === chars.baseLook(lastSession('wardrobe')?.charId)?.vid);
  await step('«Фотостудия» — вопрос фотостудии на месте образа', () => press('pn:b:0', lookMsg), ['editMessageMedia', 'Пришлите фото-референс']);
  await step('«Закрыть» под карточкой — убрана только карточка', () => press('home:r', cardMsg), ['deleteMessage', '!sendMessage', '!pinChatMessage']);
  check('пульт тот же', group.load(gchat.id).pultId === pultMsg.message_id);
  await step('«Настройки» и «В меню» — на месте пульта', async () => { await press('nav:settings', pultMsg); await press('nav:root', pultMsg); }, ['editMessageText', 'Пульт', '!sendMessage', '!deleteMessage']);
  await step('«В меню» под пультом-картинкой (старая версия) — новый закреплённый пульт', () => press('home', { ...pultMsg, text: undefined, photo: cardMsg.photo }), ['sendMessage', 'Пульт', 'pinChatMessage']);
  check('новый пульт запомнен', group.load(gchat.id).pultId !== pultMsg.message_id);
  const undecidedMsg = { message_id: 4445, date: 0, chat: gchat, photo: cardMsg.photo, caption: 'готовое', reply_markup: { inline_keyboard: [[{ text: 'Сохранить', callback_data: 'keep:x:p1' }], [{ text: 'Закрыть', callback_data: 'home' }]] } };
  await step('«Закрыть» под неразобранным готовым — нельзя', () => press('home', undecidedMsg), ['Сначала «Сохранить»', '!deleteMessage']);
  await step('/start в чужой теме (её создавал не бот) — бот не трогает', () => sayGroup('/start', 4242), ['!copyMessage', '!deleteMessage', '!sendMessage']);
  const gmsg = { message_id: 9, date: 0, chat: gchat, text: 'экран' };
  await step('Кнопка в группе — работает: несуществующая сессия — подсказка', () => press('pagain:nope', gmsg), ['Эта сессия не найдена', '!sendMessage']);
  await step('Кнопка старой сессии в группе — сессия переезжает в General', () => press(`peditno:${p.id}`, gmsg), ['Правка отменена']);
  check('сессия теперь в General: туда пойдут её статусы и готовое', store.load(p.id)?.chatId === gchat.id);
  store.setCurrent(gchat.id, null);

  // Выдуманные результаты (файлы — в папке прогона; папки «сессии» fc-<метка> в tmp/reels и tmp/photos в конце
  // уезжают туда же). Персонажей в базе с такими id нет — хэштеги берутся из запасных имён.
  const gdir = testDir('flow-check', tag, 'group');
  fs.mkdirSync(gdir, { recursive: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const gfile = (name, body = 'x') => { const f = path.join(gdir, name); fs.writeFileSync(f, body); return f; };
  const gid = `fc-${tag}`;
  const reelDir = sessionDir('reel', gid);
  const photoDir = sessionDir('photo', gid);
  fs.mkdirSync(reelDir, { recursive: true });
  fs.mkdirSync(photoDir, { recursive: true });
  fs.writeFileSync(path.join(reelDir, 'ref.mp4'), 'x');
  fs.writeFileSync(path.join(photoDir, 'ref-1.jpg'), png);
  const gReel = {
    id: gid, kind: 'reel', chatId: gchat.id, space: gchat.id, createdAt: new Date().toISOString(), srcUrl: 'https://www.instagram.com/reel/FCgroup/',
    reel: { id: gid, duration: 5, source: { url: 'https://www.instagram.com/reel/FCgroup/', author: 'проверка' } },
    analysis: { summary_short: 'Проверочный рилс группы.', characters: [{ id: 1, label: 'девушка' }] },
  };
  const swapRes = (n, hd = false) => ({
    n, model: 'pro', file: gfile(`swap-${n}.mp4`), at: new Date().toISOString(), usd: 1.21, seconds: 95,
    swaps: [{ characterId: 1, charId: 'fc-none', name: 'Анна-Мария 2', label: 'девушка' }],
    ...(hd ? { hd: { file: gfile(`swap-${n}-1080p.mp4`), usd: 0.04, seconds: 40 } } : {}),
  });
  const swap1 = swapRes(1, true);
  const gPhoto = {
    id: gid, kind: 'photo', chatId: gchat.id, space: gchat.id, charId: 'fc-none', vid: 'v1', charName: 'русая с бантиками', refKey: `tests/${gid}/ref-1.jpg`,
    images: [{ n: 1, mode: 'ref', model: 'seedream', file: gfile('photo-1.png', png) },
      { n: 2, mode: 'ref', model: 'seedream', file: gfile('photo-2.png', png), edit: { of: 1, text: 'убери очки' } }],
  };
  const gNoRef = { ...gPhoto, id: `${gid}-noref`, refKey: null, images: [{ n: 1, mode: 'mine', model: 'seedream', file: gfile('photo-3.png', png) }] };
  const gChar = { id: 'fc-char', name: 'Проверка Имя', space: gchat.id, variants: [{ vid: 'v1', title: 'проба', preview: gfile('sheet.png', png), createdAt: new Date().toISOString() }] };
  const gWard = { id: `${gid}-w`, kind: 'wardrobe', chatId: gchat.id, charId: 'fc-none', charName: 'Проверка Имя', outfitTitle: 'красное платье' };
  const topicsNow = () => group.load(gchat.id)?.topics || {};
  const lastCall = (m) => calls.filter((c) => c.method === m).at(-1)?.payload;

  // Дальше — темы, которые бот создаёт сам по ходу (тему удалили руками; группа подключена до 2026-12-03): без тем.
  editGroupJson((gj) => { gj.topics = {}; });
  await step('Рилс — в «Рилсы» видео с описанием и источником', () => group.publishReel(bot.api, gReel),
    ['createForumTopic Входящие видео', 'pinChatMessage', 'sendVideo', 'Проверочный рилс группы', 'Источник']);
  check('новая тема начинается с закреплённой подсказки, потом рилс', (() => {
    const t = topicsNow().reels;
    const i = calls.findIndex((c) => c.method === 'sendMessage' && c.payload.message_thread_id === t?.threadId && /Входящие видео/.test(c.payload.text));
    return !!t?.pinId && i >= 0 && i < calls.findIndex((c) => c.method === 'sendVideo');
  })());
  const reelRec = group.postedOf(gchat.id, `reel:${gid}`);
  check('рилс записан в выложенное, в теме «Рилсы»', !!reelRec && reelRec.threadId === topicsNow().reels?.threadId && lastCall('sendVideo')?.message_thread_id === reelRec.threadId);
  // Замена — парой (владелец 2026-12-08): сначала рилс-референс, ответом на него готовое с кнопкой к рилсу во «Входящих видео».
  await step('Видео замены — в «Готовые видео» парой: рилс-референс, ответом готовое файлом с хэштегом и кнопкой к рилсу', () => group.publishVideo(bot.api, gReel, swap1),
    ['createForumTopic Готовые видео', 'sendVideo', 'Референс', 'sendDocument', '#Анна_Мария_2', 'reply_parameters', 'К рилсу во «Входящих видео»', 'disable_content_type_detection', 'Стоимость генерации: <b>242\u00a0кредита</b>', '!Исходный рилс']);
  const vidRec = group.postedOf(gchat.id, `video:${gid}:1`);
  check('кнопка — ссылка на рилс t.me/c/<группа>/<тема>/<сообщение>; готовое — ответом на референс; в записи оба сообщения', (() => {
    const d = lastCall('sendDocument');
    const url = d?.reply_markup?.inline_keyboard?.[0]?.[0]?.url;
    return url === `https://t.me/c/9990001/${reelRec?.threadId}/${reelRec?.ids?.[0]}` && !!vidRec?.refId
      && d?.reply_parameters?.message_id === vidRec.refId && vidRec.ids?.length === 2 && vidRec.ids[1] === vidRec.refId;
  })());
  await step('То же видео второй раз — без дубля', () => group.publishVideo(bot.api, gReel, swap1), ['!sendDocument', '!createForumTopic']);
  await step('1080p — ответом на своё видео', () => group.publishHd(bot.api, gReel, swap1),
    ['sendDocument', '1080p', 'reply_parameters', '!createForumTopic', 'Стоимость 1080p: <b>8\u00a0кредитов</b>', 'Всего с видео: <b>250\u00a0кредитов</b>']);
  check('1080p — в той же теме, ответом на видео', lastCall('sendDocument')?.reply_parameters?.message_id === vidRec?.ids?.[0] && lastCall('sendDocument')?.message_thread_id === vidRec?.threadId);

  await step('Фото — пара «референс + результат» в «Готовых фото», оригинал файлом ответом', () => group.publishPhoto(bot.api, gPhoto, gPhoto.images[0]),
    ['createForumTopic Готовые фото', 'sendMediaGroup', '#русая_с_бантиками', 'Референс → результат', 'sendDocument', 'reply_parameters']);
  const pairRec = group.postedOf(gchat.id, `photo:${gid}:1`);
  const album = lastCall('sendMediaGroup');
  check('пара — два фото, подпись у первого; оригинал «… фото №1.png» ответом на пару',
    album?.media?.length === 2 && album.media.every((m) => m.type === 'photo') && !!album.media[0].caption && !album.media[1].caption
    && pairRec?.ids?.length === 2 && !!pairRec.file && lastCall('sendDocument')?.reply_parameters?.message_id === pairRec.ids[0]
    && /фото №1\.png$/.test(lastCall('sendDocument')?.document?.filename || ''));
  await step('Правка — пара «было + стало» ответом на исходную', () => group.publishPhoto(bot.api, gPhoto, gPhoto.images[1]),
    ['sendMediaGroup', 'Правка фото №1 → №2', 'убери очки', 'Было → стало', 'sendDocument', '!createForumTopic']);
  check('правка — ответом на исходную пару', lastCall('sendMediaGroup')?.reply_parameters?.message_id === pairRec?.ids?.[0]);
  await step('Фото без референса — одним фото, оригинал ответом', () => group.publishPhoto(bot.api, gNoRef, gNoRef.images[0]),
    ['sendPhoto', 'одежда персонажа', 'sendDocument', '!sendMediaGroup', '!createForumTopic']);
  const img4 = { n: 4, mode: 'ref', model: 'seedream', file: gfile('photo-4.png', png) };
  gPhoto.images.push(img4);
  Object.assign(fakeGroup, { sendError: 'Bad Request: file is too big', failOnly: 'sendDocument' });
  await step('Оригинал не принят — пара выложена, основной поток не падает', () => group.publishPhoto(bot.api, gPhoto, img4), ['sendMediaGroup', 'sendDocument']);
  Object.assign(fakeGroup, { sendError: null, failOnly: null });
  check('пара записана без оригинала', !!group.postedOf(gchat.id, `photo:${gid}:4`)?.ids && !group.postedOf(gchat.id, `photo:${gid}:4`).file);
  await step('Повтор — досылает только оригинал', () => group.publishPhoto(bot.api, gPhoto, img4), ['sendDocument', '!sendMediaGroup']);
  check('оригинал записан', !!group.postedOf(gchat.id, `photo:${gid}:4`)?.file);

  // «Персонажи» (владелец 2026-12-05): тему бот не создаёт и ничего туда не пишет; в группах, где она уже есть, старые
  // сообщения персонажей остаются — ◀ ▶ под ними правят их на месте, удалённый персонаж своё убирает.
  gChar.variants.push({ vid: 'v2', title: 'красное платье', preview: gfile('sheet-2.png', png), createdAt: new Date().toISOString() });
  check('выкладки в «Персонажи» нет: ни при развёртывании, ни в выкладке старого', group.publishChar === undefined
    && group.migrateCharPosts === undefined && !group.DEPLOY.includes('chars') && !group.ARCHIVE_TOPICS.includes('chars'));
  editGroupJson((gj) => { gj.posted = { ...(gj.posted || {}), 'char:fc-char': { threadId: 4242, ids: [64001], vid: 'v1', fu: [], looks: {} } }; });
  const charRec = () => group.postedOf(gchat.id, 'char:fc-char');
  await step('Старое сообщение персонажа: ▶ — второй образ в том же сообщении', () => group.showCharLook(bot.api, gchat.id, { message_id: 64001 }, gChar, 'v2'),
    ['editMessageMedia', 'красное платье', 'образ 2 из 2', 'lk:wr:fc-char:v2', 'cl:fc-char:v1', '!sendPhoto', '!createForumTopic']);
  check('показан второй образ, запись — на том же сообщении', charRec()?.vid === 'v2' && charRec()?.ids?.[0] === 64001, `(${JSON.stringify(charRec())})`);
  await step('Персонаж удалён — его старое сообщение убрано из темы', () => group.unpublishChar(bot.api, gChar), ['deleteMessage']);
  check('записи о сообщении персонажа больше нет', !charRec());

  // Всё входящее — в General (владелец 2026-12-04): присланное в тему бота, чего там не ждёт задача этой темы, —
  // копией в General и обработка там; оригинал из темы удаляется сразу, уведомление в теме — на 30 секунд.
  const reelsThread = topicsNow().reels?.threadId;
  appTiming.movedNoteMs = 150;
  await step('Текст в теме «Рилсы» — перенесён в General, уведомление в теме', () => sayGroup('привет из темы', reelsThread),
    ['copyMessages', 'deleteMessages', 'Перенёс в General', 'Пришлите ссылку на рилс']);
  const movedNote = calls.find((c) => c.method === 'sendMessage' && /Перенёс в General/.test(c.payload.text || ''));
  check('уведомление — в теме, подсказка — в General (без темы)', movedNote?.payload.message_thread_id === reelsThread
    && !lastCall('sendMessage')?.message_thread_id && calls.find((c) => c.method === 'copyMessages')?.payload.message_thread_id === undefined);
  check('перенос: уведомление в теме — раньше, чем убран оригинал', calls.indexOf(movedNote) >= 0
    && calls.indexOf(movedNote) < calls.findIndex((c) => c.method === 'deleteMessages'));
  await new Promise((r) => setTimeout(r, 250));
  check('уведомление в теме убрано через заданное время', calls.some((c) => c.method === 'deleteMessage' && c.payload.chat_id === gchat.id));
  // Ответ текстом на фото в «Фотостудии» — правка этого фото (задача этой темы). Фото gPhoto в базе сессий нет — правка
  // не включилась, и текст переносится в General как любое сообщение; привязку фото к сессии проверяем напрямую.
  await step('Ответ на фото, которого нет среди сессий, — перенесён в General', () => sayGroup('убери очки', topicsNow().photo?.threadId, pairRec?.ids?.[0]),
    ['copyMessages', 'Перенёс в General', 'Пришлите ссылку на рилс']);
  const ps = store.create(gchat.id, 'photo', { charId: 'fc-none', charName: 'проверка', step: 'image_ready',
    images: [{ n: 1, mode: 'ref', model: 'seedream', file: gfile('photo-9.png', png) }] }, { current: false });
  await group.publishPhoto(bot.api, ps, ps.images[0]);
  const psRec = group.postedOf(gchat.id, `photo:${ps.id}:1`);
  const byPair = group.photoByMessage(gchat.id, psRec?.ids?.at(-1));
  const byFile = group.photoByMessage(gchat.id, psRec?.file);
  check('фото находится по сообщению пары и по оригиналу', byPair?.sid === ps.id && byPair.n === 1 && byFile?.sid === ps.id && group.photoByMessage(gchat.id, -5) === null);
  check('правка ответом: фотосессия ждёт текст и стала текущей в General', group.armPhotoEdit(gchat.id, byPair)
    && store.load(ps.id).step === 'await_edit' && store.load(ps.id).editing?.n === 1 && store.current(gchat.id)?.id === ps.id);
  store.update(ps.id, (x) => { x.step = 'image_ready'; x.editing = null; });
  store.setCurrent(gchat.id, null);
  check('статус в группе — не чаще раза в 30 с, в личном — всегда', tickDue(-7, 'k') && !tickDue(-7, 'k') && tickDue(7, 'k') && tickDue(7, 'k'));

  // Фото в теме — переносится в General, там «Что сделать с фото?» (две кнопки, владелец 2026-12-04); задача — в General.
  const sayGroupPhoto = (thread, extra = {}) => bot.handleUpdate({
    update_id: nextId++,
    message: {
      message_id: nextId++, date: 0, chat: gchat, from, photo: [{ file_id: 'FAKE-in', file_unique_id: 'in1', width: 1, height: 1, file_size: 10 }],
      ...(thread ? { message_thread_id: thread, is_topic_message: true, reply_to_message: { message_id: thread, date: 0, chat: gchat, forum_topic_created: { name: 'т', icon_color: 0 } } } : {}),
      ...extra,
    },
  });
  // Этап К (владелец 2026-12-07): фото, которое никто не ждёт, в группе ложится во «Входящие фото» без вопроса — копией
  // с кнопками «Взять одежду» и «Фотостудия». Из чужой темы оно сначала переносится в General (кроме «Готовых фото»:
  // там своё фото — правка, ниже; и самих «Входящих фото»: там оно остаётся на месте). Проверяем на «Готовых видео».
  group.postTiming.gapMs = 0;
  const inboxThread = () => topicsNow().posts?.threadId;
  const copiesToInbox = () => calls.filter((c) => c.method === 'copyMessage' && c.payload.message_thread_id === inboxThread());
  const onePhoto = (fu) => [{ file_id: 'FAKE-in', file_unique_id: fu, width: 1, height: 1, file_size: 10 }];
  const photoThread = topicsNow().video?.threadId;
  await step('Фото в чужой теме — перенесено в General и оттуда во «Входящие фото», с кнопками, без вопроса', () => sayGroupPhoto(photoThread),
    ['copyMessages', 'deleteMessages', 'Перенёс в General', 'copyMessage', '🖼 <b>Фото</b>', 'Взять одежду', 'Фотостудия', 'ip:dr', 'ip:ph',
      'Фото сохранено', 'Во Входящие фото', '!Что сделать с фото', '!Создать персонажа', '!из 1']);
  const inRec = group.postedByFile(gchat.id, ['in1']);
  {
    const note = calls.find((c) => c.method === 'sendMessage' && /Фото сохранено/.test(c.payload.text || ''));
    check('К: копия — в теме «Входящие фото», записана (inph); присланное из General убрано; заметка — в General, со ссылкой на копию; вопроса нет',
      copiesToInbox().length === 1 && inRec?.key === `inph:${inRec?.rec.ids[0]}` && inRec.rec.threadId === inboxThread()
      && calls.filter((c) => c.method === 'deleteMessages').length === 2 && !!note && !note.payload.message_thread_id
      && JSON.stringify(note.payload.reply_markup).includes(`/${inboxThread()}/${inRec.rec.ids[0]}`) && !lastSession('inbox'),
      `(${copiesToInbox().length} ${inRec?.key} ${calls.filter((c) => c.method === 'deleteMessages').length})`);
  }
  // Альбом в теме — переносится целиком, одним альбомом, одним уведомлением; во «Входящих» — по одному, «1 из 2».
  await step('Альбом в чужой теме — перенесён целиком; во «Входящих фото» два сообщения «1 из 2» и «2 из 2», одна заметка', async () => {
    await sayGroupPhoto(photoThread, { media_group_id: 'fc-album', photo: onePhoto('alb1') });
    await sayGroupPhoto(photoThread, { media_group_id: 'fc-album', photo: onePhoto('alb2'), caption: 'подпись альбома' });
    await new Promise((r) => setTimeout(r, 3200));
  }, ['copyMessages', '1 из 2', '2 из 2', 'подпись альбома', 'Фото сохранены (2)', '!Что сделать с фото', '!Создать персонажа']);
  {
    const cp = copiesToInbox();
    check('альбом: одна копия двух сообщений в General, одно уведомление; во «Входящих» две копии по порядку, подпись — у первой; одна запись на оба',
      calls.filter((c) => c.method === 'copyMessages').length === 1 && calls.find((c) => c.method === 'copyMessages')?.payload.message_ids.length === 2
      && calls.filter((c) => /Перенёс в General/.test(c.payload.text || '')).length === 1 && cp.length === 2
      && /1 из 2/.test(cp[0].payload.caption) && /подпись альбома/.test(cp[0].payload.caption) && /2 из 2/.test(cp[1].payload.caption) && !/подпись альбома/.test(cp[1].payload.caption)
      && cp.every((c) => JSON.stringify(c.payload.reply_markup).includes('ip:ph')) && group.postedByFile(gchat.id, ['alb2'])?.rec.ids.length === 2
      && calls.filter((c) => /Фото сохранены/.test(c.payload.text || '')).length === 1);
  }
  await step('Фото прямо во «Входящие фото» — остаётся там: копия с кнопками на месте присланного, без переноса и заметки',
    () => sayGroupPhoto(inboxThread(), { photo: onePhoto('in-topic') }),
    ['copyMessage', 'ip:dr', 'ip:ph', 'deleteMessages', '!copyMessages', '!Перенёс в General', '!Фото сохранено', '!Что сделать с фото']);
  check('копия — в той же теме, одна', copiesToInbox().length === 1 && group.postedByFile(gchat.id, ['in-topic'])?.rec.threadId === inboxThread());
  // ── этап Л (владелец 2026-12-07): «Взять одежду» и «Фотостудия» идут в САМОМ сообщении кадра — оно правится на
  // месте, новых сообщений выбора нет; кадр занят одной задачей; после «Сохранить» — пометка «✅ Использовано».
  const inCaption = '🖼 Фото · 07.12 · 1 из 1';
  const inEntities = [{ type: 'bold', offset: 3, length: 4 }];
  const USED = '✅ Использовано';
  const inMsg = { message_id: inRec?.rec.ids[0], date: 0, chat: gchat, message_thread_id: inboxThread(), is_topic_message: true, photo: onePhoto('in1'), caption: inCaption, caption_entities: inEntities };
  const editsOf = (id) => calls.filter((c) => c.method === 'editMessageMedia' && c.payload.message_id === id).map((c) => c.payload);
  const capsOf = (id) => calls.filter((c) => c.method === 'editMessageCaption' && c.payload.message_id === id).map((c) => c.payload);
  const kbOf = (p) => JSON.stringify(p?.reply_markup || '');
  const isFree = (p, caption = inCaption, type = 'photo', file = 'FAKE-in') => p?.media?.type === type && p.media.media === file && p.media.caption === caption
    && kbOf(p).includes('ip:dr') && kbOf(p).includes('ip:ph') && !kbOf(p).includes('fx:');
  const holder = (msg = inMsg) => frameState.holderOf(gchat.id, msg.message_id);
  const until = async (fn, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  const dataOf = (p, prefix) => (p?.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data || '').find((d) => d.startsWith(prefix));
  const currentIds = () => { try { return Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'current.json'), 'utf8'))); } catch { return []; } };

  await step('Л: «Взять одежду» под кадром — выбор персонажа в самом кадре: картинка меняется, новых сообщений нет', () => press('ip:dr', inMsg),
    ['editMessageMedia', 'Кого переодеваем', 'Выбрать', 'сразу переодену', '≈ 20 кредитов', 'Отмена', '!sendPhoto', '!sendMessage', '!pk:', '!home', '!нужен ключ']);
  const dress = holder();
  check('Л: задача держит кадр — помнит его файл, подпись и разметку; идёт в теме «Входящие фото»; сам кадр в переписку не попал; «текущей» не стала',
    dress?.kind === 'wardrobe' && dress.frame.fileId === 'FAKE-in' && dress.frame.caption === inCaption && JSON.stringify(dress.frame.entities) === JSON.stringify(inEntities)
    && !dress.frame.used && dress.step === 'pick' && dress.threadId === inboxThread() && !(dress.trail || []).length && !currentIds().includes(dress.id)
    && editsOf(inMsg.message_id).at(-1)?.media.type === 'photo' && kbOf(editsOf(inMsg.message_id).at(-1)).includes(`ps:${dress.id}:`)
    && kbOf(editsOf(inMsg.message_id).at(-1)).includes(`fx:${dress.id}`),
    `(${dress?.step} ${dress?.threadId} ${JSON.stringify(dress?.trail)})`);
  await step('Л: вторая кнопка под занятым кадром (старое нажатие) — ничего: кадр держит одна задача', () => press('ip:ph', inMsg), ['!editMessageMedia', '!sendPhoto', '!sendMessage']);
  check('Л: второй задачи на этот кадр нет', store.all().filter((x) => x.frame?.msgId === inMsg.message_id && !x.frame.done).length === 1);
  await step('Л: «Отмена» на выборе персонажа — кадр как был: тот же файл, подпись с разметкой, обе кнопки; пометки нет', () => press(`fx:${dress.id}`, inMsg),
    ['editMessageMedia', 'Отменено', 'ip:dr', 'ip:ph', '!Использовано', '!sendMessage']);
  check('Л: кадр свободен, задача закрыта', isFree(editsOf(inMsg.message_id).at(-1)) && JSON.stringify(editsOf(inMsg.message_id).at(-1).media.caption_entities) === JSON.stringify(inEntities)
    && store.load(dress.id).step === 'cancelled' && store.load(dress.id).frame.done && !holder());

  await step('Л: «Фотостудия» под кадром — «Кого снимаем?» в самом кадре; «Выбрать» ведёт к образам', () => press('ip:ph', inMsg),
    ['editMessageMedia', 'Фотостудия.', 'Кого снимаем', 'потом образ', 'Отмена', '!sendPhoto', '!ps:', '!home']);
  const ph = holder();
  const toLooks = dataOf(editsOf(inMsg.message_id).at(-1), `pk:${ph?.id}:`);
  check('Л: фотосессия держит кадр; «Выбрать» — к образам (pk)', ph?.kind === 'photo' && !!toLooks && ph.step === 'pick');
  await step('Л: образы персонажа — в том же кадре: «Подтвердить», «Назад», «Отмена», без «Закрыть»', () => press(toLooks, inMsg),
    ['editMessageMedia', 'Подтвердить', 'Назад', 'Отмена', `ps:${ph.id}:`, `pc:${ph.id}:`, `fx:${ph.id}`, '!home', '!sendPhoto']);
  const confirm = dataOf(editsOf(inMsg.message_id).at(-1), `ps:${ph.id}:`);
  await step('Л: «Подтвердить» — в кадре снова референс и вопрос про одежду: «Одежда персонажа», «Одежда референса», «Назад», «Отмена»', () => press(confirm, inMsg),
    ['editMessageMedia', 'Фотостудия', 'Как одеть персонажа', '≈ 10 кредитов', 'Одежда персонажа', 'Одежда референса', `pmode:${ph.id}:mine`, `pmode:${ph.id}:ref`, `pk:${ph.id}:`, `fx:${ph.id}`, '!sendMessage', '!home']);
  {
    const p = editsOf(inMsg.message_id).at(-1);
    const s = store.load(ph.id);
    check('Л: на шаге «одежда» в кадре — референс (тот же файл), персонаж и образ названы словами; задача не «текущая» и ничего не ждёт сообщением',
      p?.media.type === 'photo' && p.media.media === 'FAKE-in' && p.media.caption.includes(s.charName) && p.media.caption.includes(s.lookTitle)
      && s.step === 'choose_mode' && s.frame.view === 'mode' && !currentIds().includes(ph.id), `(${s.step} ${s.frame.view})`);
  }
  await step('Л: «Назад» с вопроса про одежду — снова образы', () => press(dataOf(editsOf(inMsg.message_id).at(-1) || {}, `pk:${ph.id}:`) || `pk:${ph.id}:${store.load(ph.id).frame.idx}`, inMsg),
    ['editMessageMedia', 'Подтвердить', 'Назад', '!Как одеть']);
  check('Л: шаг — снова выбор', store.load(ph.id).step === 'pick' && store.load(ph.id).frame.view === 'pick');
  await step('Л: «Назад» с образов — к персонажам', () => press(`pc:${ph.id}:${store.load(ph.id).frame.ci}`, inMsg), ['editMessageMedia', 'Кого снимаем', 'Выбрать', '!Подтвердить']);
  await step('Л: снова образ → «Подтвердить» → вопрос про одежду', async () => { await press(toLooks, inMsg); await press(confirm, inMsg); }, ['Как одеть персонажа']);
  // «Одежда персонажа»: в кадре — тот же референс и шаг в подписи, кнопок нет (заглушку-анимацию убрали — владелец
  // 2026-12-08). Фото выдуманное: скачивание падает — до платной генерации не доходит, в кадре — причина и «Ещё раз»,
  // «Назад», «Отмена».
  await step('Л: «Одежда персонажа» — в кадре шаг в подписи, без кнопок, без заглушки и таймера; не вышло — причина в кадре', async () => {
    await press(`pmode:${ph.id}:mine`, inMsg);
    await until(() => store.load(ph.id).frame.view === 'fail');
  }, ['editMessageCaption', 'Изучаю референс', 'editMessageMedia', 'Фотостудия: не получилось', 'Ещё раз', 'Назад', 'Отмена', `pagain:${ph.id}`, `fq:${ph.id}`, `fx:${ph.id}`, '!sendMessage', '!sendDocument', '!🌍', '!animation']);
  {
    const e = editsOf(inMsg.message_id);
    const work = capsOf(inMsg.message_id).find((p) => /Изучаю референс/.test(p.caption));
    check('Л: шаг — подписью без кнопок (заглушки нет); в подписи задача и шаг; после неудачи в кадре снова референс',
      !!work && !work.reply_markup && /Фотостудия/.test(work.caption) && !e.some((p) => p.media.type === 'animation')
      && e.at(-1).media.type === 'photo' && e.at(-1).media.media === 'FAKE-in' && store.load(ph.id).step === 'choose_mode', `(${e.map((p) => p.media.type).join(' ')})`);
  }
  await step('Л: «Назад» под неудачей — снова вопрос про одежду', () => press(`fq:${ph.id}`, inMsg), ['editMessageMedia', 'Как одеть персонажа', `pmode:${ph.id}:ref`]);
  // Готовое (выдуманное: без kie.ai): пришло ответом на кадр — кадр «ждёт решения».
  store.update(ph.id, (x) => {
    x.mode = 'mine'; x.step = 'image_ready'; x.frame.view = 'work';
    x.images = [{ n: 1, mode: 'mine', model: 'seedream', file: gfile('photo-l1.png', png) }];
  });
  tasks.asked(ph.id, 'p1', { message_id: 97001 });
  tasks.addTrail(ph.id, [97001]);
  const resL = (id) => ({ message_id: id, date: 0, chat: gchat, message_thread_id: inboxThread(), is_topic_message: true, document: { file_id: 'x', file_unique_id: `rl${id}` }, caption: 'фото' });
  await step('Л: готовое пришло — кадр «ждёт решения»: референс, «Результат ниже», кнопка-ссылка «К результату»; рабочих кнопок нет', () => frameState.settle(bot.api, ph.id),
    ['editMessageMedia', 'Результат ниже', 'К результату', `/${inboxThread()}/97001`, '!ip:ph', '!ip:dr', '!pmode:', '!fx:']);
  check('Л: в «ждёт решения» подпись кадра цела (с разметкой), файл — референс',
    editsOf(inMsg.message_id).at(-1)?.media.media === 'FAKE-in' && editsOf(inMsg.message_id).at(-1).media.caption.startsWith(`${inCaption}\n`)
    && JSON.stringify(editsOf(inMsg.message_id).at(-1).media.caption_entities) === JSON.stringify(inEntities));
  await step('Л: старые кнопки выбора, пока кадр ждёт решения, — ничего', async () => { await press(`pmode:${ph.id}:ref`, inMsg); await press(`fx:${ph.id}`, inMsg); await press(confirm, inMsg); },
    ['!editMessageMedia', '!sendMessage', '!Отменено']);
  check('Л: кадр по-прежнему держит та же задача', holder()?.id === ph.id && store.load(ph.id).step === 'image_ready');
  // Владелец 2026-12-07: «переделка фото должна делаться не на фото референсе… а там где уже результат упал. именно на том
  // сообщении» — заглушка и шаги в сообщении с результатом, кадр не трогается.
  const redoKb = (ref) => frameState.resultKb({ id: ph.id }, ref, `pagain:${ph.id}`);
  const redoMsg = { ...resL(97001), reply_markup: JSON.parse(JSON.stringify(redoKb('p1'))) };
  await step('Л: «Ещё раз» под готовым — шаг в подписи САМОГО сообщения с результатом, кадр не тронут; не вышло — прежний результат на месте с кнопками, причина заметкой под ним', async () => {
    await press(`pagain:${ph.id}`, redoMsg);
    await until(() => !store.load(ph.id).redo && calls.some((c) => c.method === 'sendMessage'));
  }, ['editMessageCaption', 'Изучаю референс', 'editMessageMedia', 'sendMessage', 'Фотостудия: не получилось', 'reply_parameters', `keep:${ph.id}:p1`, '!fq:', '!Результат ниже', '!sendDocument', '!animation']);
  {
    const e = editsOf(97001);
    const note = calls.find((c) => c.method === 'sendMessage' && /не получилось/.test(c.payload.text || ''));
    check('Л: «Ещё раз» — в сообщении с результатом шаг подписью без кнопок, потом тот же файл, подпись и три кнопки; кадр-референс не правился; заметка — ответом на результат',
      capsOf(97001).some((p) => !p.reply_markup && /Изучаю референс/.test(p.caption)) && !e.some((p) => p.media.type === 'animation')
      && e.at(-1).media.type === 'document' && e.at(-1).media.media === 'x' && e.at(-1).media.caption === 'фото' && kbOf(e.at(-1)).includes(`pagain:${ph.id}`)
      && !editsOf(inMsg.message_id).length && !capsOf(inMsg.message_id).length && note?.payload.reply_parameters?.message_id === 97001
      && String(store.load(ph.id).frame.view).startsWith('wait:97001') && !store.load(ph.id).images[0].decision,
      `(${e.map((p) => p.media.type).join(' ')}; кадр ${editsOf(inMsg.message_id).length})`);
  }
  check('Л: «Ещё раз» в самом кадре (в сообщении нет результата) — переделка «на месте результата» не начинается', frameState.redoBegin(ph.id, inMsg) === false && !store.load(ph.id).redo);
  // Перезапуск посреди «Ещё раз»: сообщение с результатом осталось заглушкой — прежний результат возвращается.
  frameState.redoBegin(ph.id, redoMsg);
  store.update(ph.id, (x) => { x.step = 'generating_image'; x.redo.view = 'work'; });
  await step('Л: бот перезапустили посреди «Ещё раз» — прежний результат снова в своём сообщении с кнопками, кадр ждёт решения', () => frameSection.resume(bot.api),
    ['editMessageMedia', 'Бот перезапускался', 'sendMessage', `keep:${ph.id}:p1`, '!fq:']);
  check('Л: после перезапуска переделка закрыта, результат на месте', !store.load(ph.id).redo && editsOf(97001).at(-1)?.media.media === 'x' && kbOf(editsOf(97001).at(-1)).includes(`drop:${ph.id}:p1`)
    && !editsOf(inMsg.message_id).length);
  // Удача (без kie.ai: новое фото выдуманное): прежний вариант — в «Корзину» с «Сохранить», новый — в том же сообщении.
  frameState.redoBegin(ph.id, redoMsg);
  const newFile = gfile('photo-l1b.jpg', png);
  store.update(ph.id, (x) => { x.step = 'image_ready'; x.images.push({ n: 2, mode: 'mine', model: 'seedream', file: newFile }); });
  let placedAt = null;
  await step('Л: «Ещё раз» удалось — прежний вариант в «Корзину» с «Сохранить», новый встаёт в то же сообщение с тремя кнопками; кадр не тронут', async () => {
    placedAt = await frameState.redoPlace(bot.api, ph.id, (id) => editFile(bot.api, gchat.id, id, newFile, { filename: 'новое.jpg', caption: 'новое фото', kb: redoKb('p2') }));
    tasks.asked(ph.id, 'p2', { message_id: placedAt });
    await frameState.settle(bot.api, ph.id);
  }, ['createForumTopic Корзина', 'sendDocument', `keep:${ph.id}:p1`, 'editMessageMedia', 'новое фото', `keep:${ph.id}:p2`, `drop:${ph.id}:p2`, `pagain:${ph.id}`, '!deleteMessage']);
  {
    const s = store.load(ph.id);
    const toTrash = calls.find((c) => c.method === 'sendDocument');
    const e = editsOf(97001).at(-1);
    check('Л: новый вариант — документом в сообщении прежнего; прежний — в «Корзине» тем же файлом и подписью, без звука; прежний помечен отменённым, новый ждёт решения; кадр не правился',
      placedAt === 97001 && e?.media.type === 'document' && e.media.caption === 'новое фото' && !s.redo
      && toTrash?.payload.message_thread_id === topicsNow().trash?.threadId && toTrash.payload.document === 'x' && toTrash.payload.caption === 'фото' && toTrash.payload.disable_notification === true
      && s.images[0].decision === 'dropped' && s.images[1].msgId === 97001 && s.images[1].ask && !s.images[1].decision
      && !editsOf(inMsg.message_id).length && s.trail.includes(97001) && String(s.frame.view).startsWith('wait:97001'),
      `(${placedAt} ${JSON.stringify(s.images.map((x) => x.decision || null))} кадр ${editsOf(inMsg.message_id).length})`);
  }
  // В «Корзину» прежний не ушёл — на месте остаётся он, новое придёт обычным ответом (ничего не теряется).
  {
    const lone = store.create(gchat.id, 'photo', { step: 'image_ready', frame: { ...store.load(ph.id).frame, msgId: 97200, view: 'wait:97201:1' }, images: [{ n: 1, mode: 'mine', model: 'seedream', file: newFile, msgId: 97201, ask: true }] }, { current: false });
    frameState.redoBegin(lone.id, { ...resL(97201), reply_markup: JSON.parse(JSON.stringify(frameState.resultKb({ id: lone.id }, 'p1', `pagain:${lone.id}`))) });
    Object.assign(fakeGroup, { sendError: 'Bad Request: failed', failOnly: 'sendDocument' });
    let at = 'x';
    await step('Л: прежний вариант в «Корзину» не ушёл — он возвращается на место, новый на его место не ставится', async () => {
      at = await frameState.redoPlace(bot.api, lone.id, () => { throw new Error('не должно вызываться'); });
    }, ['editMessageMedia', `keep:${lone.id}:p1`]);
    Object.assign(fakeGroup, { sendError: null, failOnly: null });
    check('Л: на месте — прежний результат, он не отменён', at === null && !store.load(lone.id).redo && !store.load(lone.id).images[0].decision && editsOf(97201).at(-1)?.media.media === 'x');
    store.update(lone.id, (x) => { x.frame.done = true; x.images[0].decision = 'dropped'; x.trail = []; });
  }
  check('Л: под готовым по кадру — ровно три кнопки: «Сохранить», «Отменить», «Ещё раз»',
    JSON.stringify(frameState.resultKb({ id: 'x' }, 'p1', 'pagain:x').inline_keyboard.map((r) => r.map((b) => `${b.text}=${b.callback_data}`)))
      === JSON.stringify([['Сохранить=keep:x:p1', 'Отменить=drop:x:p1'], ['Ещё раз=pagain:x']]));
  await step('Л: «Сохранить» — фото в «Готовые фото», готовое из темы убрано, кадр свободен и помечен «✅ Использовано»', () => press(`keep:${ph.id}:p2`, resL(97001)),
    ['Сохраняю в', 'sendPhoto', 'sendDocument', 'deleteMessage', 'editMessageMedia', USED, 'ip:dr', 'ip:ph', '!🧹']);
  {
    const p = editsOf(inMsg.message_id).at(-1);
    const s = store.load(ph.id);
    check('Л: после «Сохранить» кадр — тот же файл, прежняя подпись с разметкой и строка «✅ Использовано»; кнопки прежние; задача кадр отпустила, переписки не осталось',
      isFree(p, `${inCaption}\n${USED}`) && JSON.stringify(p.media.caption_entities) === JSON.stringify(inEntities) && s.frame.done && s.frame.used && !(s.trail || []).length && !holder()
      && s.images[1].decision === 'saved' && s.images[0].decision === 'dropped', `(${JSON.stringify(p?.media.caption)} ${JSON.stringify(s.trail)})`);
  }
  // Помеченный кадр можно брать снова: пометка узнаётся в подписи и возвращается вместе с кадром.
  const inUsed = { ...inMsg, caption: `${inCaption}\n${USED}` };
  await step('Л: помеченный кадр берётся снова — «Взять одежду» → «Выбрать»: шаг «Сохраняю фото» в подписи; не вышло — причина, «Ещё раз», «Назад», «Отмена»', async () => {
    await press('ip:dr', inUsed);
    const w = holder();
    await press(dataOf(editsOf(inMsg.message_id).at(-1), `ps:${w.id}:`), inUsed);
    await until(() => store.load(w.id).frame.view === 'fail');
  }, ['Кого переодеваем', 'Взять одежду', 'Сохраняю фото', 'Не получилось переодеть', 'wagain:', 'pc:', 'fx:', '!sendMessage', '!sendPhoto']);
  {
    const w = holder();
    const e = editsOf(inMsg.message_id);
    check('Л: «Взять одежду» — шаг подписью без кнопок, без заглушки; задача помнит пометку и подпись без неё; после неудачи шаг — снова выбор',
      w?.kind === 'wardrobe' && w.frame.used && w.frame.caption === inCaption && capsOf(inMsg.message_id).some((p) => !p.reply_markup) && !e.some((p) => p.media.type === 'animation') && w.step === 'pick',
      `(${w?.step} ${w?.frame.used})`);
    await step('Л: «Назад» под неудачей переодевания — к персонажам; «Отмена» — кадр свободен, пометка на месте', async () => { await press(`pc:${w.id}:${w.frame.ci}`, inUsed); await press(`fx:${w.id}`, inUsed); },
      ['Кого переодеваем', 'Отменено', USED]);
    check('Л: после «Отмены» пометка «✅ Использовано» осталась', isFree(editsOf(inMsg.message_id).at(-1), `${inCaption}\n${USED}`));
  }
  // Кадр, присланный файлом (документ), которого нет в записях темы: остаётся документом, в переписку задачи не попадает.
  const inDoc = { message_id: 97100, date: 0, chat: gchat, message_thread_id: inboxThread(), is_topic_message: true, caption: 'Кадр файлом',
    document: { file_id: 'FAKE-docframe', file_unique_id: 'fdoc', mime_type: 'image/png', file_size: 10 } };
  await step('Л: кадр файлом — «Фотостудия» в нём же', () => press('ip:ph', inDoc), ['editMessageMedia', 'Кого снимаем']);
  const pd = holder(inDoc);
  check('Л: кадр вне записей темы в переписку задачи не попал', !!pd && pd.frame.doc && !(store.load(pd.id).trail || []).includes(inDoc.message_id));
  store.update(pd.id, (x) => {
    x.charName = 'проверка'; x.mode = 'ref'; x.step = 'image_ready'; x.frame.view = 'work';
    x.images = [{ n: 1, mode: 'ref', model: 'seedream', file: gfile('photo-l2.png', png) }];
  });
  tasks.asked(pd.id, 'p1', { message_id: 97101 });
  tasks.addTrail(pd.id, [97101, inDoc.message_id]); // даже если кадр оказался в переписке — уборка его не трогает
  await step('Л: «ждёт решения» у кадра-файла — документ остаётся документом', () => frameState.settle(bot.api, pd.id), ['editMessageMedia', 'Результат ниже', '/97101']);
  check('Л: в кадре — тот же документ', editsOf(inDoc.message_id).at(-1)?.media.type === 'document' && editsOf(inDoc.message_id).at(-1).media.media === 'FAKE-docframe');
  await step('Л: «Отменить» — готовое в «Корзину», кадр свободен БЕЗ пометки, сам кадр не удалён и в «Корзину» не скопирован', () => press(`drop:${pd.id}:p1`, resL(97101)),
    ['copyMessage', `keep:${pd.id}:p1`, 'editMessageMedia', 'ip:dr', 'ip:ph', '!Использовано']);
  check('Л: кадр-файл вернулся как был; кадр не тронут уборкой',
    isFree(editsOf(inDoc.message_id).at(-1), 'Кадр файлом', 'document', 'FAKE-docframe') && store.load(pd.id).frame.done && !store.load(pd.id).frame.used
    && !calls.some((c) => c.method === 'copyMessage' && c.payload.message_id === inDoc.message_id)
    && !calls.some((c) => (c.method === 'deleteMessage' && c.payload.message_id === inDoc.message_id) || (c.method === 'deleteMessages' && c.payload.message_ids.includes(inDoc.message_id))));
  await step('Л: «Сохранить» в «Корзине» позже — пометка появляется на уже свободном кадре', () => press(`keep:${pd.id}:p1`, { ...resL(97102), message_thread_id: topicsNow().trash?.threadId }),
    ['sendPhoto', 'editMessageCaption', USED, 'ip:ph']);
  check('Л: кадр помечен', store.load(pd.id).frame.used && calls.some((c) => c.method === 'editMessageCaption' && c.payload.message_id === inDoc.message_id && c.payload.caption === `Кадр файлом\n${USED}`));
  // Брошенный выбор: через час кадр возвращается сам. Перезапуск посреди генерации: в кадре причина и «Ещё раз».
  await step('Л: выбор брошен на час — уборка возвращает кадр в свободный вид', async () => {
    await press('ip:dr', inDoc);
    store.update(holder(inDoc).id, (x) => { x.frame.at = Date.now() - 2 * 60 * 60 * 1000; });
    await frameState.sweep(bot.api);
  }, ['Кого переодеваем', 'ip:dr', 'ip:ph', '!sendMessage']);
  check('Л: брошенный кадр свободен', !holder(inDoc) && editsOf(inDoc.message_id).at(-1)?.media.media === 'FAKE-docframe');
  await step('Л: выбор, брошенный меньше часа назад, уборка не трогает', async () => { await press('ip:ph', inDoc); calls = []; await frameState.sweep(bot.api); }, ['!editMessageMedia']);
  {
    const r = holder(inDoc);
    store.update(r.id, (x) => { x.charName = 'проверка'; x.mode = 'ref'; x.step = 'generating_image'; x.frame.view = 'work'; });
    await step('Л: бот перезапустили посреди генерации — в кадре «генерация оборвалась» и «Ещё раз», «Назад», «Отмена»', () => frameSection.resume(bot.api),
      ['editMessageMedia', 'Бот перезапускался', `pagain:${r.id}`, `fq:${r.id}`, `fx:${r.id}`]);
    check('Л: шаг после перезапуска — вопрос про одежду', store.load(r.id).step === 'choose_mode' && store.load(r.id).frame.view === 'fail');
    await step('Л: «Отмена» под «оборвалась» — кадр свободен', () => press(`fx:${r.id}`, inDoc), ['Отменено', 'ip:ph']);
  }
  store.setCurrent(gchat.id, null);
  await step('Кнопка под сообщением без фото — «Фото не найдено», задачи нет', () => press('ip:ph', { message_id: 91000, date: 0, chat: gchat, text: 'не фото' }), ['Фото не найдено', '!sendPhoto']);
  await step('Пересланный кадр из «Входящих фото» — второй раз не кладём: «уже лежит», ссылка на кадр', () => bot.handleUpdate({
    update_id: nextId++,
    message: { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo }, photo: onePhoto('in1') },
  }), ['уже лежит во «Входящих фото»', 'Во Входящие фото', '!copyMessage', '!Что сделать с фото']);

  // Личный чат (тем нет) — прежний вопрос «Что сделать с фото?»: одно фото — три действия и «Отмена»; альбом — только
  // «Создать персонажа». Фото выдуманные: скачивание падает — до генерации не доходит.
  const sayPhoto = (extra = {}) => (guardCurrent(), bot.handleUpdate({
    update_id: nextId++, message: { message_id: nextId++, date: 0, chat, from, photo: onePhoto(`dm${nextId}`), ...extra },
  }));
  const dmMenu = (id) => ({ message_id: id, date: 0, chat, text: 'Что сделать' });
  await step('Личный чат: фото — «Что сделать с фото?»: «Создать персонажа / Фотостудия / Взять одежду / Отмена»', () => sayPhoto(),
    ['Что сделать с фото', 'Создать персонажа', 'Фотостудия', 'Взять одежду', ':new', ':swap', ':dress', ':cancel', 'та же поза', '!copyMessage', '!Замена персонажа']);
  const ask = lastSession('inbox');
  check('личный чат: вопрос помнит сообщение с фото', ask?.chatId === OWNER && Number.isInteger(ask?.inbox?.msgIds?.[0]), `(${JSON.stringify(ask?.inbox)})`);
  // «Фотостудия» (владелец 2026-12-04): своё фото там не переносится — это правка фото. Фото больше 20 МБ — чтобы
  // прогон не скачивал файл: ответ «больше 20 МБ» значит, что фото дошло до правки в самой теме.
  const studioThread = topicsNow().photo?.threadId;
  await step('Своё фото в «Фотостудии» — не переносится, дошло до правки в теме', () => sayGroupPhoto(studioThread,
    { photo: [{ file_id: 'FAKE-big', file_unique_id: 'big1', width: 1, height: 1, file_size: 30_000_000 }], caption: 'убери очки' }),
  ['больше 20 МБ', '!copyMessages', '!Перенёс в General', '!Что сделать с фото']);
  check('ответ — в той же теме «Фотостудия»', lastCall('sendMessage')?.message_thread_id === studioThread);
  if (ask) {
    await step('Личный чат: «Взять одежду» — выбор персонажа', () => press(`ia:${ask.id}:dress`, dmMenu(91001)), ['Кого переодеваем']);
    check('сессия стала раздевалкой, фото ждёт выбора персонажа', store.load(ask.id)?.kind === 'wardrobe' && store.load(ask.id)?.inbox?.photos?.length === 1);
    store.setCurrent(OWNER, null);
  }
  // «Отмена» в «Что сделать с фото?» — фото и вопрос удалены (владелец 2026-12-04).
  await step('Личный чат: «Что сделать с фото?» — есть «Отмена»', () => sayPhoto(), ['Что сделать с фото', 'Отмена', ':cancel']);
  const ask2 = lastSession('inbox');
  const ask2Photo = ask2?.inbox?.msgIds?.[0];
  check('вопрос помнит сообщение с фото', Number.isInteger(ask2Photo), `(${JSON.stringify(ask2?.inbox)})`);
  if (ask2) {
    await step('«Отмена» — фото и вопрос удалены', () => press(`ia:${ask2.id}:cancel`, dmMenu(91002)), ['deleteMessages', 'Отменено', '!copyMessage', '!🧹']);
    const del = lastCall('deleteMessages')?.message_ids || [];
    check('удалены и фото, и вопрос; задача закрыта', del.includes(ask2Photo) && del.includes(91002) && store.load(ask2.id)?.step === 'cancelled');
  }
  {
    // Отменённая задача в группе (старые вопросы до этапа К) при уборке — без «Корзины» и заголовка.
    const old = store.create(gchat.id, 'inbox', { step: 'cancelled', trail: [81001, 81002] }, { current: false });
    await step('Отменённая задача при уборке — без «Корзины» и заголовка', () => tasks.finishTask(bot.api, old.id, { sweep: true }), ['deleteMessages', '!copyMessage', '!🧹']);
  }
  // Альбом (2–10 фото) — только «Создать персонажа» и «Отмена»; без подписи — вопрос, что с какого фото взять, или
  // «Собирательный образ» (владелец 2026-12-04).
  await step('Личный чат: альбом без подписи — только «Создать персонажа» и «Отмена»', async () => {
    await sayPhoto({ media_group_id: 'fc-album2' });
    await sayPhoto({ media_group_id: 'fc-album2' });
    await new Promise((r) => setTimeout(r, 1800));
  }, ['Что сделать с фото (2)', 'Создать персонажа', ':new', ':cancel', '!Взять одежду', '!Фотостудия', '!:dress', '!:swap']);
  const alb = lastSession('inbox');
  check('альбом: задача помнит оба фото', alb?.inbox?.photos?.length === 2 && alb.inbox.msgIds.length === 2, `(${JSON.stringify(alb?.inbox)})`);
  if (alb) {
    await step('«Создать персонажа» без подписи — что с какого фото взять, «Собирательный образ»', () => press(`ia:${alb.id}:new`, dmMenu(91003)),
      ['editMessageText', 'что с какого фото взять', 'Собирательный образ', `ia:${alb.id}:mix`, `ia:${alb.id}:cancel`, '!Получаю фото']);
    check('задача ждёт ответ текстом, вопрос запомнен', store.load(alb.id)?.step === 'await_mix' && store.load(alb.id)?.askId === 91003 && store.current(OWNER)?.id === alb.id);
    await step('Ответ текстом — создание с этой подписью, статус на месте вопроса', () => say('лицо с 1-го, волосы со 2-го'),
      ['editMessageText', 'Получаю фото (2)', '!Что сделать с фото']);
    check('задача стала «новым персонажем» с этой подписью', store.load(alb.id)?.kind === 'addchar' && store.load(alb.id)?.instruction === 'лицо с 1-го, волосы со 2-го' && !store.load(alb.id)?.inbox);
    // Скачивание выдуманного фото падает — «не удалось», без оплаты. Это настоящий запрос к Telegram: ждём сам отказ
    // (задача снова ждёт фото), а не фиксированное время — иначе при медленной сети уборка попадает в следующий шаг.
    for (let i = 0; i < 100 && store.load(alb.id)?.step !== 'await_photo'; i++) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 400));
    store.setCurrent(OWNER, null);
  }

  // «Сохранить» и «Не нужно»; разобрали всё — переписка задачи уезжает в «Корзину».
  const resMsg = (id, extra = {}) => ({ message_id: id, date: 0, chat: gchat, document: { file_id: 'x', file_unique_id: `r${id}` }, caption: 'фото', ...extra });
  const ts = store.create(gchat.id, 'photo', { charId: 'fc-none', charName: 'проверка', step: 'image_ready', images: [
    { n: 1, mode: 'ref', model: 'seedream', file: gfile('photo-11.png', png) }, { n: 2, mode: 'ref', model: 'seedream', file: gfile('photo-12.png', png) }] }, { current: false });
  tasks.addTrail(ts.id, [701, 702]);
  tasks.asked(ts.id, 'p1', { message_id: 703 });
  tasks.asked(ts.id, 'p2', { message_id: 704 });
  tasks.addTrail(ts.id, [703, 704]);
  // Этап Б (2026-12-07): выкладка идёт в фоне — второе нажатие, пока она идёт, отвечает «Уже сохраняю…», второй выкладки нет.
  const keepId0 = nextId; // сообщения этого шага — новее; заметки прежних шагов (уборка через минуту) не считаем
  await step('«Сохранить» (и ещё раз, пока выкладывается) — в «Готовые фото» один раз, сообщение убрано, задача ещё не разобрана', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let open;
    holdSend = new Promise((r) => { open = r; });
    const first = press(`keep:${ts.id}:p1`, resMsg(703));
    await wait(60);
    const second = press(`keep:${ts.id}:p1`, resMsg(703));
    await wait(60);
    holdSend = null;
    open();
    await first; await second;
  }, ['Сохраняю в', 'Уже сохраняю', 'sendPhoto', 'sendDocument', 'deleteMessage', '!🧹', '!copyMessage']);
  check('выложено один раз', calls.filter((c) => c.method === 'sendDocument').length === 1, `(${calls.filter((c) => c.method === 'sendDocument').length})`);
  {
    // Этап В: сначала статус «Сохраняю…» (без кнопок), потом выкладка, потом убрано готовое, последним — сам статус.
    const at = (f) => calls.findIndex(f);
    const iSt = at((c) => c.method === 'sendMessage' && /💾 Сохраняю в «Готовые фото»/.test(c.payload.text || ''));
    const iPub = at((c) => c.method === 'sendPhoto');
    const dels = calls.map((c, i) => [c, i]).filter(([c]) => c.method === 'deleteMessage' && (c.payload.message_id === 703 || c.payload.message_id >= keepId0));
    const iOrig = dels.find(([c]) => c.payload.message_id === 703)?.[1] ?? -1;
    check('«Сохранить»: статус → выкладка → готовое убрано → статус убран', iSt >= 0 && iSt < iPub && iPub < iOrig && dels.length === 2
      && dels.at(-1)[0].payload.message_id !== 703 && !calls[iSt].payload.reply_markup, `(${iSt} ${iPub} ${iOrig}; удалений ${dels.length})`);
  }
  check('фото №1 сохранено, в переписке его больше нет', store.load(ts.id).images[0].decision === 'saved' && !store.load(ts.id).trail.includes(703)
    && !!group.postedOf(gchat.id, `photo:${ts.id}:1`)?.file);
  await step('«Не нужно» — копия в «Корзину» с «Сохранить»; всё разобрано — переписка в «Корзину»', () => press(`drop:${ts.id}:p2`, resMsg(704)),
    ['copyMessage', `keep:${ts.id}:p2`, '🧹', 'deleteMessages', '!createForumTopic']); // «Корзина» создана раньше — первым «Отменить» (этап Л)
  {
    // Этап В: статус «Убираю в «Корзину»…» — раньше копий; в «Корзину» он не попадает; убирается последним.
    const iSt = calls.findIndex((c) => c.method === 'sendMessage' && /🗑 Убираю в «Корзину»/.test(c.payload.text || ''));
    const iCopy = calls.findIndex((c) => c.method === 'copyMessage');
    const iLastDel = calls.findLastIndex((c) => c.method === 'deleteMessage');
    const iTrail = calls.findLastIndex((c) => c.method === 'deleteMessages');
    check('«Отменить»: статус → копии в «Корзину» → переписка убрана → статус убран', iSt >= 0 && iSt < iCopy && iTrail > iCopy && iLastDel > iTrail
      && !calls[iSt].payload.reply_markup, `(${iSt} ${iCopy} ${iTrail} ${iLastDel})`);
  }
  const trashThread = topicsNow().trash?.threadId;
  const copies = calls.filter((c) => c.method === 'copyMessage');
  check('копии — в «Корзину» (отказ и переписка), оригиналы удалены, в сессии пусто',
    copies.length === 3 && copies.every((c) => c.payload.message_thread_id === trashThread)
    && JSON.stringify(lastCall('deleteMessages')?.message_ids) === JSON.stringify([701, 702])
    && !store.load(ts.id).trail.length && store.load(ts.id).images[1].decision === 'dropped');
  check('«Корзина» без звука: копии и заголовок 🧹 — с disable_notification', copies.every((c) => c.payload.disable_notification === true)
    && calls.filter((c) => c.method === 'sendMessage' && /🧹/.test(c.payload.text || '')).every((c) => c.payload.disable_notification === true));
  await step('«Сохранить» в «Корзине» — передумали: в «Фотостудию»', () => press(`keep:${ts.id}:p2`, resMsg(705, { message_thread_id: trashThread, is_topic_message: true })),
    ['sendPhoto', 'sendDocument', 'deleteMessage']);
  check('передумали — сохранено', store.load(ts.id).images[1].decision === 'saved');

  // Брошенная задача — сама в «Корзину» через сутки; неразобранное готовое — с «Сохранить».
  const old = store.create(gchat.id, 'photo', { charId: 'fc-none', charName: 'проверка', step: 'image_ready',
    images: [{ n: 1, mode: 'ref', model: 'seedream', file: gfile('photo-13.png', png) }] }, { current: false });
  tasks.addTrail(old.id, [801]);
  tasks.asked(old.id, 'p1', { message_id: 802 });
  tasks.addTrail(old.id, [802]);
  store.update(old.id, (x) => { x.trailAt = Date.now() - 25 * 3600 * 1000; });
  await step('Брошенная задача (сутки) — в «Корзину»', async () => { tasks.sweep(bot.api); await new Promise((r) => setTimeout(r, 300)); },
    ['🧹', 'брошено', `keep:${old.id}:p1`, 'deleteMessages']);
  check('брошенная: переписка убрана, готовое — в «Корзине» с «Сохранить»', !store.load(old.id).trail.length && store.load(old.id).images[0].decision === 'dropped');

  // Кнопки под листом в «Персонажах» и пересылка листа: задача — там, где нажали; сам лист в переписку не попадает.
  // Перенос прежних листов (по одному на образ) в одно сообщение персонажа (2026-12-04): самое раннее — правкой на
  // месте, остальные удаляются; пересланный старый лист узнаётся по отпечатку — с его образом.
  const mig = `cflowmig${tag}`;
  const migDir = path.join(DATA, 'characters', mig);
  fs.mkdirSync(migDir, { recursive: true });
  for (const v of ['v1', 'v2']) fs.writeFileSync(path.join(migDir, `${v}-preview.jpg`), png);
  fs.writeFileSync(path.join(DATA, 'characters', `${mig}.json`), JSON.stringify({
    id: mig, name: 'перенос проверка', space: gchat.id, createdAt: '2099-01-03T00:00:00.000Z', identity: { identity_text: 'x' },
    variants: ['v1', 'v2'].map((vid) => ({ vid, title: `образ ${vid}`, preview: `data/characters/${mig}/${vid}-preview.jpg`, file: `data/characters/${mig}/${vid}-preview.jpg`, sheetKey: 'x', layout: 2, createdAt: new Date().toISOString() })),
  }));
  try {
    const migWard = store.create(gchat.id, 'wardrobe', { charId: mig, vid: 'v1', results: [{ n: 1, vid: 'v2', saved: true }] }, { current: false });
    const thr = topicsNow().chars?.threadId;
    const gj = JSON.parse(fs.readFileSync(GROUP_FILE, 'utf8'));
    gj.posted[`look:${mig}:v1`] = { threadId: thr, ids: [70001], fu: ['fmig-1'] };
    gj.posted[`wardrobe:${migWard.id}:1`] = { threadId: thr, ids: [70002], fu: ['fmig-2'] };
    fs.writeFileSync(GROUP_FILE, JSON.stringify(gj));
    // Сведение прежних листов в одно сообщение (migrateCharPosts) убрано 2026-12-05 вместе с выкладкой в «Персонажи»:
    // старые листы остаются как были и по-прежнему узнаются при пересылке.
    await step('Пересланный старый лист второго образа — действия этого образа', () => bot.handleUpdate({
      update_id: nextId++,
      message: { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo },
        photo: [{ file_id: 'x', file_unique_id: 'fmig-2', width: 1, height: 1 }] },
    }), ['Что сделать?', 'образ v2', `lk:ph:${mig}:v2`, `!lk:ph:${mig}:v1`]);
    check('пересланное и предложение запомнены на час (вид fwd)', lastSession('fwd')?.trail?.length === 2);
    // «Заменить этот образ» под готовым листом раздевалки — keep:<сессия>:r<n> ведёт в замену (здесь образа нет — отказ).
    const repl = store.create(gchat.id, 'wardrobe', { charId: 'fc-none', vid: 'v1', step: 'result', outfit: { title: 'x' },
      results: [{ n: 1, file: gfile('ward-r.png', png), portraitFile: gfile('ward-r-p.png', png), ask: true }] }, { current: false });
    await step('«Заменить этот образ» — замена образа (его нет — «не получилось»)', () => press(`keep:${repl.id}:r1`),
      ['Сохраняю в «Образы»', 'Не получилось сохранить']);
    // «Добавить» под листом (владелец 2026-12-04): вопрос новым сообщением, задача ждёт текст или фото в этом месте;
    // «Отмена» — вопрос убран. Сама правка (агент и Seedream) — платная, здесь не запускается.
    const addS = store.create(gchat.id, 'wardrobe', { charId: 'fc-none', vid: 'v1', charName: 'проверка', step: 'result',
      results: [{ n: 1, file: gfile('ward-a.png', png), portraitFile: gfile('ward-a-p.png', png), ask: true }] }, { current: false });
    await step('«Добавить» под листом — что добавить, с «Отмена»', () => press(`wadd:${addS.id}:1`, { message_id: 99101, date: 0, chat: gchat, photo: cardMsg.photo }),
      ['sendMessage', 'Добавить к образу', 'лист №1', `wnoadd:${addS.id}`]);
    check('задача ждёт деталь и стала текущей', store.load(addS.id)?.step === 'await_add' && store.load(addS.id)?.adding?.of === 1);
    await step('«Добавить» к несуществующему листу — подсказка', () => press(`wadd:${addS.id}:9`), ['Этот лист не найден']);
    await step('«Отмена» — вопрос убран, лист как был', () => press(`wnoadd:${addS.id}`, { message_id: 99102, date: 0, chat: gchat, text: 'Добавить' }), ['Отменено', 'deleteMessage']);
    check('после «Отмена» задача снова «результат»', store.load(addS.id)?.step === 'result' && !store.load(addS.id)?.adding);
  } finally {
    fs.rmSync(migDir, { recursive: true, force: true });
    fs.rmSync(path.join(DATA, 'characters', `${mig}.json`), { force: true });
  }

  // Новый персонаж без ответа: через час (не сутки) переписка — в «Корзину», черновик остаётся (2026-12-04).
  const drTask = store.create(gchat.id, 'addchar', { step: 'draft', trail: [80001, 80002], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  const drFresh = store.create(gchat.id, 'addchar', { step: 'draft', trail: [80003], trailAt: Date.now() - 30 * 60 * 1000 }, { current: false });
  await step('Черновик без ответа час — переписка в «Корзину»', async () => { tasks.sweep(bot.api); await new Promise((r) => setTimeout(r, 300)); },
    ['🧹', 'Новый персонаж', 'deleteMessages']);
  check('час прошёл — убрано; полчаса — ещё нет', !store.load(drTask.id).trail.length && store.load(drFresh.id).trail.length === 1);
  const inboxOld = store.create(gchat.id, 'inbox', { step: 'ask', trail: [80011], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  const offerOld = store.create(gchat.id, 'reel', { step: 'offer', ask: true, trail: [80012], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  const reelDay = store.create(gchat.id, 'reel', { step: 'ready', trail: [80013], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  // Этап К: выбор персонажа под фото из «Входящих фото», брошенный на первом шаге, — тоже через час; начатая фотосессия — нет.
  const pickOld = store.create(gchat.id, 'wardrobe', { step: 'pick', inbox: { photos: [{ fileId: 'x', size: 1 }], caption: '', msgIds: [] }, trail: [80014], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  const pickGoing = store.create(gchat.id, 'photo', { step: 'choose_mode', trail: [80015], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  await step('Вопрос про фото и видео без ответа час — в «Корзину»; обычный рилс — нет', async () => { tasks.sweep(bot.api); await new Promise((r) => setTimeout(r, 300)); },
    ['🧹', 'deleteMessages']);
  check('час: вопрос про фото и предложение видео убраны, рилс (сутки) — нет',
    !store.load(inboxOld.id).trail.length && !store.load(offerOld.id).trail.length && store.load(reelDay.id).trail.length === 1);
  check('К: час — брошенный выбор персонажа под фото убран, начатая фотосессия (сутки) — нет', !store.load(pickOld.id).trail.length && store.load(pickGoing.id).trail.length === 1);
  // Этап К (владелец 2026-12-07: «после каждой правки… удалять сообщения, которые относятся к функции… чтобы
  // возвращалось в первоначальный вид»): правка своего фото в «Готовых фото» — фото владельца, вопрос «что исправить»,
  // его ответ, статус и готовое с кнопками. «Сохранить» — пара «было → стало» остаётся в теме, остальное из неё убрано.
  {
    const thread = topicsNow().photo?.threadId;
    const ed = store.create(gchat.id, 'photo', { uploaded: true, charName: 'Своё фото', step: 'image_ready', threadId: thread, lastN: 2, images: [
      { n: 1, mode: 'upload', source: true, model: 'upload', file: gfile('edit-src.png', png) },
      { n: 2, mode: 'edit', model: 'seedream', file: gfile('edit-out.png', png), edit: { of: 1, text: 'убери очки' } }] }, { current: false });
    const mine = [84001, 84002, 84003, 84004]; // фото владельца, вопрос, его ответ, статус
    tasks.addTrail(ed.id, mine);
    tasks.asked(ed.id, 'p2', { message_id: 84005 });
    tasks.addTrail(ed.id, [84005]);
    await step('К: правка в «Готовых фото», «Сохранить» — пара «было → стало» в теме, переписка правки убрана',
      () => press(`keep:${ed.id}:p2`, resMsg(84005, { message_thread_id: thread, is_topic_message: true })),
      ['Сохраняю в «Готовые фото»', 'sendMediaGroup', 'Было → стало', 'убери очки', 'deleteMessage', '🧹', 'copyMessage', 'deleteMessages']);
    const gone = new Set(calls.filter((c) => c.method === 'deleteMessages').flatMap((c) => c.payload.message_ids));
    const pair = group.postedOf(gchat.id, `photo:${ed.id}:2`);
    check('К: из темы убрано всё, что относилось к правке (фото владельца, вопрос, ответ, статус, готовое с кнопками); осталась только пара',
      mine.every((i) => gone.has(i)) && calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 84005)
      && !store.load(ed.id).trail.length && pair?.threadId === thread && pair.ids.length === 2 && !pair.ids.some((i) => gone.has(i)),
      `(${[...gone]} · ${JSON.stringify(store.load(ed.id).trail)} · ${JSON.stringify(pair?.ids)})`);
  }

  // Пересланное без действий час — удалить, не в «Корзину»; что уже взяла задача по кнопке — не трогать (2026-12-04).
  const fwdOld = store.create(gchat.id, 'fwd', { step: 'offer', trail: [80021, 80022], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  const fwdTaken = store.create(gchat.id, 'fwd', { step: 'offer', trail: [80023, 80024], trailAt: Date.now() - 61 * 60 * 1000 }, { current: false });
  store.create(gchat.id, 'photo', { step: 'await_ref', trail: [80023], trailAt: Date.now() }, { current: false });
  await step('Пересланное без действий час — удалено, не в «Корзину»', () => tasks.finishTask(bot.api, fwdOld.id, { sweep: true }), ['deleteMessages', '!copyMessage', '!🧹']);
  check('удалены оба: пересланное и предложение', JSON.stringify(lastCall('deleteMessages')?.message_ids) === '[80021,80022]' && !store.load(fwdOld.id).trail.length);
  await step('По кнопке под ним начали задачу — её сообщения не трогаем', () => tasks.finishTask(bot.api, fwdTaken.id, { sweep: true }), ['deleteMessages', '!copyMessage', '!🧹']);
  check('удалено только то, что задача не взяла', JSON.stringify(lastCall('deleteMessages')?.message_ids) === '[80024]');

  // Посты Instagram (владелец 2026-12-04; по одному кадру — 2026-12-07, этап К): ссылка /p/ — пост; каждый кадр — своим
  // сообщением во «Входящие фото»: «2 из 12», у первого — текст автора, у каждого — ссылка; под фото — «Взять одежду» и
  // «Фотостудия», под видео — «Во «Входящие видео»»; повторная ссылка — «уже во «Входящих фото»».
  const { postCode } = await import('../../src/sections/posts/run.js');
  check('код поста из ссылки: /p/, с автором и с параметрами; рилс — не пост',
    postCode('https://www.instagram.com/p/Ab1Cd2Ef3Gh/?img_index=6&hvrq=x') === 'Ab1Cd2Ef3Gh' && postCode('https://instagram.com/some_author/p/AbC-1_x/') === 'AbC-1_x'
    && postCode('https://www.instagram.com/reel/Ab1Cd2Ef3Gh/') === null && postCode('https://www.tiktok.com/@a/video/1') === null);
  const postItems = Array.from({ length: 12 }, (_, i) => (i === 11
    ? { n: 12, type: 'video', file: gfile('post-12.mp4', 'v') } : { n: i + 1, type: 'photo', file: gfile(`post-${i + 1}.jpg`, png) }));
  const gPost = store.create(gchat.id, 'post', { srcUrl: 'https://www.instagram.com/p/FCpost1/', step: 'done',
    post: { id: 'FCpost1', url: 'https://www.instagram.com/p/FCpost1/', author: 'fc_author', name: 'Проверка', caption: 'Текст автора поста & <теги>', items: postItems } }, { current: false });
  await step('Пост из 12 кадров — во «Входящие фото» по одному: «1 из 12» … «12 из 12», кнопки под каждым', () => group.publishPost(bot.api, gPost),
    ['sendPhoto', 'sendVideo', '@fc_author', '1 из 12', '12 из 12', 'Пост в Instagram', 'Текст автора поста &amp; &lt;теги&gt;', 'ip:dr', 'ip:ph',
      `ipv:${gPost.id}:12`, 'Во «Входящие видео»', '!sendMediaGroup']);
  const postRec = group.postedOf(gchat.id, 'post:FCpost1');
  {
    const frames = calls.filter((c) => ['sendPhoto', 'sendVideo'].includes(c.method));
    const kb = (c) => JSON.stringify(c.payload.reply_markup || '');
    check('К: 12 сообщений по порядку, видео — последним; текст автора — только у первого, ссылка — у каждого; под фото две кнопки, под видео — своя; запись — 12 сообщений, целиком',
      frames.length === 12 && frames.slice(0, 11).every((c) => c.method === 'sendPhoto') && frames[11].method === 'sendVideo'
      && frames.every((c, i) => c.payload.caption.includes(`${i + 1} из 12`) && c.payload.caption.includes('Пост в Instagram') && c.payload.message_thread_id === postRec?.threadId)
      && frames[0].payload.caption.includes('Текст автора') && !frames[1].payload.caption.includes('Текст автора')
      && kb(frames[0]).includes('ip:dr') && kb(frames[0]).includes('ip:ph') && kb(frames[11]).includes(`ipv:${gPost.id}:12`) && !kb(frames[11]).includes('ip:ph')
      && postRec?.ids?.length === 12 && postRec.fu.length === 12 && postRec.partial === false, `(${frames.length} ${postRec?.ids?.length} ${postRec?.partial})`);
  }
  await step('Тот же пост второй раз — без дубля', () => group.publishPost(bot.api, gPost), ['!sendPhoto', '!sendVideo']);
  await step('Ссылка на тот же пост — «уже во «Входящих фото»», без скачивания', () => sayGroup('https://www.instagram.com/p/FCpost1/?img_index=2'),
    ['уже во «Входящих фото»', 'Открыть во «Входящих фото»', '!Смотрю, что по ссылке']);
  const onePost = store.create(gchat.id, 'post', { step: 'done', post: { id: 'FCpost2', url: 'https://www.instagram.com/p/FCpost2/', author: '', caption: '',
    items: [{ n: 1, type: 'photo', file: gfile('post-one.jpg', png) }] } }, { current: false });
  await step('Пост из одного фото — одно сообщение, без «1 из 1», с кнопками', () => group.publishPost(bot.api, onePost), ['sendPhoto', 'ip:ph', 'Пост в Instagram', '!sendMediaGroup', '!из 1']);
  // Кадр не дошёл — запись помнит, сколько уже лежит: повтор досылает только остальное, а не кладёт пост второй раз.
  const partPost = store.create(gchat.id, 'post', { step: 'done', post: { id: 'FCpost3', url: 'https://www.instagram.com/p/FCpost3/', author: 'fc_author', caption: '',
    items: [{ n: 1, type: 'photo', file: gfile('part-1.jpg', png) }, { n: 2, type: 'photo', file: gfile('part-2.jpg', png) }, { n: 3, type: 'video', file: gfile('part-3.mp4', 'v') }] } }, { current: false });
  Object.assign(fakeGroup, { sendError: 'Bad Request: wrong file', failOnly: 'sendVideo' });
  let partErr = null;
  await step('Кадр поста не дошёл — выкладка обрывается на нём', () => group.publishPost(bot.api, partPost, { strict: true }).catch((e) => { partErr = e; }), ['sendPhoto', '1 из 3', '2 из 3', 'sendVideo']);
  check('К: запись помнит два лежащих кадра и что пост не целиком', !!partErr && group.postedOf(gchat.id, 'post:FCpost3')?.partial === true && group.postedOf(gchat.id, 'post:FCpost3').ids.length === 2);
  Object.assign(fakeGroup, { sendError: null, failOnly: null });
  await step('Повтор — досылается только недостающий кадр', () => group.publishPost(bot.api, partPost), ['sendVideo', '3 из 3', '!sendPhoto']);
  check('К: пост лежит целиком', group.postedOf(gchat.id, 'post:FCpost3')?.partial === false && group.postedOf(gchat.id, 'post:FCpost3').ids.length === 3);
  await step('Пересланный кадр поста — второй раз не кладём: «уже лежит во «Входящих фото»»', () => bot.handleUpdate({
    update_id: nextId++,
    message: { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo },
      photo: [{ file_id: 'x', file_unique_id: postRec?.fu?.[0], width: 1, height: 1 }] },
  }), ['уже лежит во «Входящих фото»', `/${postRec?.threadId}/${postRec?.ids?.[0]}`, '!copyMessage', '!Что сделать с фото', '!уже сохранённое']);
  // «Во «Входящие видео»» под видео карусели: кадр становится рилсом (файл выдуманный — подготовка упадёт, платного нет).
  const postVideoMsg = { message_id: postRec?.ids?.[11], date: 0, chat: gchat, message_thread_id: postRec?.threadId, is_topic_message: true,
    video: { file_id: 'FAKE-video', file_unique_id: postRec?.fu?.[11], width: 1, height: 1, duration: 1, file_size: 10 }, caption: 'Пост' };
  await step('«Во «Входящие видео»» под видео карусели — статус ответом на видео, новый рилс из этого кадра', async () => {
    await press(`ipv:${gPost.id}:12`, postVideoMsg);
    await new Promise((r) => setTimeout(r, 1500));
  }, ['Кладу во «Входящие видео»', 'Получаю видео', 'reply_parameters']);
  const fromPost = store.all().find((x) => x.fromPost?.sid === gPost.id);
  check('К: рилс создан из кадра №12 этого поста, пост помнит его', fromPost?.fromPost?.n === 12 && (fromPost.kind || 'reel') === 'reel' && store.load(gPost.id).post.items[11].reelSid === fromPost.id,
    `(${JSON.stringify(fromPost?.fromPost)} ${store.load(gPost.id).post.items[11].reelSid})`);
  {
    // Рилс из этого кадра уже лежит — второго не делаем, даём ссылку на него.
    const lying = store.create(gchat.id, 'reel', { reel: { id: gid, duration: 5, source: {} }, step: 'ready' }, { current: false });
    store.update(gPost.id, (x) => { x.post.items[11].reelSid = lying.id; });
    const rr = group.postedOf(gchat.id, `reel:${gid}`);
    await step('Нажали ещё раз, рилс уже лежит — ссылка на него, второго рилса нет', () => press(`ipv:${gPost.id}:12`, postVideoMsg),
      ['уже во «Входящих видео»', 'Во Входящие видео', `/${rr?.threadId}/${rr?.ids?.[0]}`, 'reply_parameters', '!Получаю видео']);
    store.update(lying.id, (x) => { x.reel = null; x.step = 'error'; }); // дальше прогон этот рилс не находит
  }

  // Рилс по ссылке не скачался (владелец 2026-12-04): одно сообщение — почему (скорее всего 18+), скачать самому и
  // прислать видеофайлом, «скоро заработает», кнопка «Открыть в Instagram»; статус и ссылка удалены.
  const dlFail = store.create(gchat.id, 'reel', { srcUrl: 'https://www.instagram.com/reel/FCfail/', srcMsgId: 83001, step: 'error' }, { current: false });
  const adultErr = Object.assign(new Error('Не удалось скачать: Instagram показывает это только тем, кто вошёл в аккаунт. Пришлите видео файлом.'),
    { adult: true, permanent: false, why: 'Instagram показывает это только тем, кто вошёл в аккаунт' });
  await step('Рилс не скачался — одно сообщение: 18+, прислать видеофайлом, скоро заработает', () => failDownload(bot.api, dlFail.id, 83002, adultErr),
    ['sendMessage', '18+', 'видеофайлом', 'Скоро', 'Открыть в Instagram', 'deleteMessage']);
  check('неудача: одно сообщение, статус и ссылка удалены', calls.filter((c) => c.method === 'sendMessage').length === 1
    && calls.filter((c) => c.method === 'deleteMessage').map((c) => c.payload.message_id).sort().join() === '83001,83002' && !store.load(dlFail.id).srcMsgId);
  const goneErr = Object.assign(new Error('Не удалось скачать: видео удалено или недоступно.'), { permanent: true, why: 'видео удалено или недоступно' });
  await step('Пост не скачался (удалён) — причина, без обещания «скоро»', () => failDownload(bot.api, store.create(gchat.id, 'post', { srcUrl: 'https://www.instagram.com/p/FCgone/', step: 'error' }, { current: false }).id, null, goneErr, 'пост'),
    ['Не получилось скачать пост', 'удалено или недоступно', 'пришлите сюда файлом', '!Скоро']);
  const dlOk = store.create(gchat.id, 'reel', { srcUrl: 'https://www.instagram.com/reel/FCok/', srcMsgId: 83003 }, { current: false });
  await step('Скачали по ссылке — сообщение со ссылкой удалено', () => dropLink(bot.api, store.load(dlOk.id)), ['deleteMessage']);
  check('ссылка 83003 удалена и забыта', lastCall('deleteMessage')?.message_id === 83003 && !store.load(dlOk.id).srcMsgId);

  // Видео файлом (2026-12-04): после разбора — «Во «Входящие видео»» / «Не нужно» (разбор платный — здесь готовая сессия).
  const offerSession = (id) => {
    const o = store.create(gchat.id, 'reel', {
      reel: { id: `${gid}-${id}`, duration: 7.5, source: {} }, step: 'offer', ask: true,
      analysis: { summary_short: 'Девушка танцует у окна.', characters: [{ id: 1, label: 'девушка у окна' }] },
    }, { current: false });
    const d = sessionDir('reel', o.id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'ref.mp4'), 'x');
    return o;
  };
  const vo1 = offerSession('vo1');
  const vo2 = offerSession('vo2');
  // Сообщения с присланным видео — после решения их удаляем (владелец 2026-12-04).
  store.update(vo1.id, (x) => { x.srcMsgId = 81100; });
  store.update(vo2.id, (x) => { x.srcMsgId = 81101; });
  const offerText = reelViews.videoOffer(store.load(vo1.id));
  check('предложение видео: описание, кто в кадре, «Во «Входящие видео»» / «Не нужно»', offerText.text.includes('Девушка танцует') && offerText.text.includes('девушка у окна')
    && JSON.stringify(offerText.kb.inline_keyboard).includes(`vkeep:${vo1.id}`) && JSON.stringify(offerText.kb.inline_keyboard).includes(`vdrop:${vo1.id}`));
  const offerMsg = { message_id: 81001, date: 0, chat: gchat, text: 'Видео' };
  // В группе (владелец 2026-12-04): пока переносим — «печатает…»; перенесли — из General убрано всё.
  // Этап В (владелец 2026-12-06): на месте статуса — заметка «Рилс сохранён» со ссылкой в тему и «Закрыть», через 10 с исчезает.
  statusTiming.noteMs = 400;
  await step('«Во «Входящие видео»» — статус «Переношу…», рилс выложен, видео из General удалено, заметка «Рилс сохранён»', () => press(`vkeep:${vo1.id}`, offerMsg),
    ['sendVideo', 'Переношу во «Входящие видео»', 'editMessageText', 'deleteMessage', 'Рилс сохранён</b> — он в теме «Входящие видео»', 'Во Входящие видео', 'https://t.me/c/', 'Закрыть']);
  check('заметка пока на месте', !calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 81001) && store.load(vo1.id).trail.includes(81001));
  await new Promise((r) => setTimeout(r, 550));
  check('заметка исчезла сама, в переписке её нет', calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 81001) && !store.load(vo1.id).trail.includes(81001));
  statusTiming.noteMs = 10_000;
  check('после «Во «Входящие видео»» — обычный рилс', store.load(vo1.id).step === 'ready' && !store.load(vo1.id).ask && !!group.postedOf(gchat.id, `reel:${gid}-vo1`));
  check('после «Во «Входящие видео»» присланное видео удалено', calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 81100) && !store.load(vo1.id).srcMsgId);
  // «Закрыть» в группе — копией в «Корзину» (без звука) и из чата долой.
  await step('«Закрыть» (trc) в группе — в «Корзину», из чата убрано', () => press('trc', { message_id: 81050, date: 0, chat: gchat, photo: [{ file_id: 'x', file_unique_id: 'trc1', width: 1, height: 1 }], caption: 'черновик' }),
    ['copyMessage', 'deleteMessage']);
  check('«Закрыть»: копия в «Корзину» без звука, оригинал 81050 удалён', lastCall('copyMessage')?.disable_notification === true
    && lastCall('copyMessage')?.message_thread_id === topicsNow().trash?.threadId && lastCall('deleteMessage')?.message_id === 81050);
  // Лист нового персонажа после «Сохранить» закрывается сам (владелец 2026-12-07): в группе — в «Корзину» вместе с перепиской.
  {
    const dr3 = `cflowdraft3${tag}`;
    draftOf(dr3, 'черновик три');
    const t3 = store.create(gchat.id, 'addchar', { step: 'draft', statusId: 81061 }, { current: false }).id;
    tasks.addTrail(t3, [81060, 81061]);
    chars.patch(dr3, (x) => { x.draftSid = t3; });
    try {
      await step('Группа: «Сохранить» под листом нового персонажа — лист закрывается сам: подпись «В базе», кнопок нет, вместе с перепиской уходит в «Корзину»', async () => {
        await press(`dsv:${dr3}`, { message_id: 81062, date: 0, chat: gchat, photo: [{ file_id: 'x', file_unique_id: 'dr3', width: 1, height: 1 }], caption: 'Новый персонаж — черновик' });
        await until(() => calls.some((c) => c.method === 'deleteMessages' && c.payload.message_ids.includes(81062)));
      }, ['Сохранён в базу', 'editMessageCaption', 'В базе', 'copyMessage', 'deleteMessages', '!"callback_data":"trc"', '!уйдёт в «Корзину»']);
      const cap = calls.find((c) => c.method === 'editMessageCaption' && c.payload.message_id === 81062);
      check('лист: подпись «В базе» без кнопок; копия в «Корзине»; статус «нарисован» удалён; переписки не осталось; персонаж в базе',
        !!cap && !cap.payload.reply_markup && calls.some((c) => c.method === 'copyMessage' && c.payload.message_id === 81062 && c.payload.message_thread_id === topicsNow().trash?.threadId)
        && calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 81061) && !(store.load(t3).trail || []).length && !chars.get(dr3)?.draft,
        `(${JSON.stringify(store.load(t3).trail)})`);
    } finally {
      fs.rmSync(path.join(DATA, 'characters', dr3), { recursive: true, force: true });
      fs.rmSync(path.join(DATA, 'characters', `${dr3}.json`), { force: true });
    }
  }
  await step('«Во «Входящие видео»» ещё раз — уже решено', () => press(`vkeep:${vo1.id}`, offerMsg), ['Уже решено', '!sendVideo']);
  await step('«Не нужно» — не выложено, «Видео не сохранено»', () => press(`vdrop:${vo2.id}`, { ...offerMsg, message_id: 81002 }),
    ['Видео не сохранено', '!sendVideo']);
  check('«Не нужно»: рилса в теме нет', store.load(vo2.id).step === 'dropped' && !group.postedOf(gchat.id, `reel:${gid}-vo2`));
  check('«Не нужно»: присланное видео удалено совсем, не в «Корзину»', calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 81101)
    && !calls.some((c) => c.method === 'copyMessage' && c.payload.message_id === 81101));

  // ── этап И (владелец 2026-12-07: «изначально только сохранение и данные о рилсе… разбор видео агентом, только когда
  // пользователь решил сделать замену»): скачанный рилс сразу во «Входящие видео», видео модель смотрит при первой замене.
  // Настоящий просмотр платный и ходит в сеть — здесь подставной (useWatcher).
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const watchedAs = (label) => ({ analysis: { summary_short: 'Парень идёт по пляжу.', description_full: 'Парень идёт по пляжу на закате.', characters: [{ id: 1, label }] }, model: 'gemini-2.5-pro', usd: 0.01 });
  const iDirs = [];
  const rawReel = (id, source, extra = {}, chatId = gchat.id) => {
    const o = store.create(chatId, 'reel', { reel: { id: `${gid}-${id}`, duration: 9.2, source }, step: 'ready', ...extra }, { current: false });
    const d = sessionDir('reel', o.id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'ref.mp4'), 'x');
    iDirs.push(d);
    return o;
  };
  {
    let watched = 0;
    useWatcher(async () => { watched++; return watchedAs('парень в шортах'); });
    const i1 = rawReel('i1', { url: 'https://www.instagram.com/reel/FCi1/', author: 'beach_guy', caption: 'Закат на море' }, { srcUrl: 'https://www.instagram.com/reel/FCi1/', srcMsgId: 84001 });
    statusTiming.noteMs = 400;
    await step('И: скачали по ссылке — рилс сразу во «Входящие видео» с данными источника, без разбора; заметка «Рилс сохранён»', () => saveReel(bot.api, i1.id, 84002),
      ['sendVideo', 'beach_guy', 'Закат на море', 'Источник', `fresh:${i1.id}`, 'Рилс сохранён</b> — он в теме «Входящие видео»', 'https://t.me/c/', 'deleteMessage', '!В кадре', '!Смотрю видео']);
    const i1Rec = group.postedOf(gchat.id, `reel:${gid}-i1`);
    check('И: видео никто не смотрел; рилс в теме, шаг «готов», сообщение со ссылкой удалено', watched === 0 && !store.load(i1.id).analysis && store.load(i1.id).step === 'ready'
      && !!i1Rec?.ids?.length && calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 84001) && !store.load(i1.id).srcMsgId);
    await pause(550);
    check('И: заметка исчезла сама', calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 84002));
    statusTiming.noteMs = 10_000;
    check('И: повторная ссылка находит неразобранный рилс; «уже скачан», без слов про описание', findSameReel(gchat.id, 'https://instagram.com/reel/FCi1/?igsh=x')?.id === i1.id
      && reelViews.sameReel(store.load(i1.id)).text.includes('Он уже скачан') && !reelViews.sameReel(store.load(i1.id)).text.includes('Описание и персонажи'));

    const reelMsgOf = (rec) => ({ message_id: rec.ids[0], date: 0, chat: gchat, video: { file_id: 'x', file_unique_id: rec.fu[0], width: 1, height: 1, duration: 1 },
      caption: 'рилс', message_thread_id: rec.threadId, is_topic_message: true });
    // С 2026-12-08 (владелец: «весь процесс генерации рилса шел в сообщении присланного референса, как с изображениями»)
    // всё — в самом рилсе: разбор — шаг в его подписи (без заглушки); человек в кадре один — сразу портреты «Кем заменить».
    const reelEdits = (rec) => calls.filter((c) => c.method === 'editMessageMedia' && c.payload.message_id === rec.ids[0]).map((c) => c.payload);
    await step('И: «Новая замена» под неразобранным рилсом — разбор в самом рилсе (заглушка, шаг), человек один — сразу «Кем заменить» в нём же; новых сообщений нет',
      async () => { await press(`fresh:${i1.id}`, reelMsgOf(i1Rec)); await pause(250); },
      ['editMessageCaption', '👀 Смотрю видео', 'editMessageMedia', 'Кем заменить', 'парень в шортах', `pk:${i1.id}:`, `fx:${i1.id}`, '!sendMessage', '!newphoto:', '!home', '!animation']);
    {
      const now = store.load(i1.id);
      const e = reelEdits(i1Rec);
      check('И: видео посмотрели один раз; разбор записан, намерение снято; рилс — кадр замены (видео), идёт выбор персонажа', watched === 1 && now.analysis?.characters?.length === 1 && !now.next
        && now.analysisModel === 'gemini-2.5-pro' && now.step === 'pick_char' && now.frame?.video && !now.frame.done && frameState.holderOf(gchat.id, i1Rec.ids[0])?.id === i1.id
        && !(now.trail || []).includes(i1Rec.ids[0]), `(${watched} ${now.step})`);
      const caps = calls.filter((c) => c.method === 'editMessageCaption' && c.payload.message_id === i1Rec.ids[0]).map((c) => c.payload);
      check('И: в рилсе сначала шаг подписью (без кнопок, без заглушки), потом портрет персонажа', caps.some((p) => !p.reply_markup && /Смотрю видео/.test(p.caption))
        && !e.some((p) => p.media.type === 'animation') && e.at(-1)?.media.type === 'photo',
        `(${e.map((p) => p.media.type).join(' ')})`);
    }
    await step('И: «Отмена» — рилс снова видео с «Новая замена»; в подписи уже описание и кто в кадре', () => press(`fx:${i1.id}`, reelMsgOf(i1Rec)),
      ['editMessageMedia', 'Отменено', 'Парень идёт по пляжу', 'В кадре', 'парень в шортах', `fresh:${i1.id}`, '!Использовано', '!sendMessage']);
    check('И: после «Отмена» рилс свободен, шаг «готов»', store.load(i1.id).frame.done && store.load(i1.id).step === 'ready' && reelEdits(i1Rec).at(-1)?.media.type === 'video'
      && reelEdits(i1Rec).at(-1)?.media.media === 'x' && !frameState.holderOf(gchat.id, i1Rec.ids[0]));
    await step('И: «Новая замена» ещё раз — рилс уже разобран, видео второй раз не смотрит: сразу портреты', () => press(`fresh:${i1.id}`, reelMsgOf(i1Rec)),
      ['editMessageMedia', 'Кем заменить', '!Смотрю видео', '!sendMessage']);
    check('И: разбор по-прежнему один', watched === 1);
    await press(`fx:${i1.id}`, reelMsgOf(i1Rec));
    check('И: «уже есть» у разобранного — «Описание и персонажи сохранены»', reelViews.sameReel(store.load(i1.id)).text.includes('Описание и персонажи сохранены'));

    // Разбор не вышел — «Повторить анализ» продолжает то же: сразу «Кого заменить».
    const i2 = rawReel('i2', { url: 'https://www.instagram.com/reel/FCi2/' });
    const i2Rec = await group.publishReel(bot.api, store.load(i2.id));
    useWatcher(async () => { watched++; throw new Error('все модели заняты'); });
    await step('И: разбор не вышел — в самом рилсе «Не получилось посмотреть видео», «Ещё раз», «Отмена»', async () => { await press(`fresh:${i2.id}`, reelMsgOf(i2Rec)); await pause(250); },
      ['Смотрю видео', 'Не получилось посмотреть видео', 'все модели заняты', `rretry:${i2.id}`, `fx:${i2.id}`, '!rback:', '!sendMessage']);
    check('И: после неудачи — шаг «разбор не вышел», намерение «новая замена» осталось, в рилсе неудача', store.load(i2.id).step === 'analyze_failed' && store.load(i2.id).next?.fresh === true
      && !store.load(i2.id).analysis && store.load(i2.id).frame.view === 'fail');
    useWatcher(async () => { watched++; return watchedAs('девушка в платье'); });
    await step('И: «Ещё раз» — разбор и сразу «Кем заменить» в рилсе', async () => { await press(`rretry:${i2.id}`, reelMsgOf(i2Rec)); await pause(250); },
      ['Смотрю видео', 'Кем заменить', 'девушка в платье', `pk:${i2.id}:`, '!sendMessage']);
    check('И: после повтора — разобран, выбор персонажа', store.load(i2.id).step === 'pick_char' && !!store.load(i2.id).analysis && !store.load(i2.id).next);
    await press(`fx:${i2.id}`, reelMsgOf(i2Rec));

    // Пока бот смотрит видео, вторая «Новая замена» второй разбор не запускает.
    const i3 = rawReel('i3', { url: 'https://www.instagram.com/reel/FCi3/' });
    const i3Rec = await group.publishReel(bot.api, store.load(i3.id));
    let release = null;
    let slow = 0;
    useWatcher(() => new Promise((res) => { slow++; release = () => res(watchedAs('парень в кепке')); }));
    await press(`fresh:${i3.id}`, reelMsgOf(i3Rec));
    await pause(100);
    await step('И: вторая «Новая замена», пока бот смотрит видео, — «уже идёт замена», второго разбора нет', () => press(`fresh:${i3.id}`, reelMsgOf(i3Rec)),
      ['уже идёт замена', '!sendMessage']);
    release?.();
    await pause(250);
    check('И: просмотр был один; после него — выбор персонажа в рилсе', slow === 1 && store.load(i3.id).step === 'pick_char' && store.load(i3.id).analysis?.characters?.[0]?.label === 'парень в кепке', `(${slow} ${store.load(i3.id).step})`);
    await press(`fx:${i3.id}`, reelMsgOf(i3Rec));

    // Видео файлом — без вопроса «Положить во «Входящие видео»?» (владелец 2026-12-07: присланное «автоматически сохранять»).
    useWatcher(async () => { watched++; return watchedAs('парень в шортах'); });
    const before = watched;
    const i4 = rawReel('i4', {}, { srcMsgId: 84020 });
    statusTiming.noteMs = 400;
    await step('И: видео файлом — сразу во «Входящие видео», без вопроса; присланное видео убрано, заметка «Рилс сохранён»', () => saveReel(bot.api, i4.id, 84021),
      ['sendVideo', `fresh:${i4.id}`, 'Рилс сохранён</b> — он в теме «Входящие видео»', 'deleteMessage', '!Положить во «Входящие видео»', '!vkeep', '!Смотрю видео']);
    check('И: видео файлом — рилс в теме, присланное сообщение 84020 удалено, видео никто не смотрел', !!group.postedOf(gchat.id, `reel:${gid}-i4`)
      && calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 84020) && watched === before && !store.load(i4.id).ask);
    await pause(550);
    statusTiming.noteMs = 10_000;

    // Личный чат (группы нет): «Рилс сохранён» — с подписью автора, без описания от модели.
    const i5 = rawReel('i5', { url: 'https://www.instagram.com/reel/FCi5/', caption: 'Закат на море' }, { srcUrl: 'https://www.instagram.com/reel/FCi5/', srcMsgId: 84030 }, OWNER);
    await step('И: личный чат — «Рилс сохранён» с подписью автора, без описания от модели', () => saveReel(bot.api, i5.id, 84031),
      ['editMessageText', 'Рилс сохранён', 'Закат на море', 'Видеостудия', 'deleteMessage', '!sendVideo', '!Персонажи</b>', '!Смотрел видео']);
  }

  const realIt = chars.items()[0];
  if (realIt) {
    const cv = chars.variant(realIt.charId, realIt.vid);
    // Тема «Персонажи» осталась с прежних дней (с 2026-12-05 бот её не создаёт и туда не пишет): старое сообщение
    // персонажа там есть — кнопки под ним работают.
    const charsThread = 4343;
    editGroupJson((gj) => {
      gj.topics.chars = { threadId: charsThread, name: 'Персонажи', at: new Date().toISOString() };
      gj.posted[`char:${realIt.charId}`] = { threadId: charsThread, ids: [64500], vid: realIt.vid, fu: ['fc-old-sheet'], looks: { 'fc-old-sheet': realIt.vid } };
    });
    const realRec = group.postedOf(gchat.id, `char:${realIt.charId}`);
    check('cv — образ из базы', !!cv?.variant);
    const sheetMsg = { message_id: realRec.ids[0], date: 0, chat: gchat, photo: [{ file_id: 'x', file_unique_id: realRec.fu[0], width: 1, height: 1 }],
      caption: 'лист', message_thread_id: charsThread, is_topic_message: true };
    await step('«Переодеть» под листом — вопрос в теме «Персонажи»', () => press(`lk:wr:${realIt.charId}:${realIt.vid}`, sheetMsg), ['sendPhoto', 'Что изменить в этом образе']);
    const w = lastSession('wardrobe');
    check('раздевалка — в теме «Персонажи»; лист не в переписке', w?.threadId === charsThread && lastCall('sendPhoto')?.message_thread_id === charsThread
      && !(w.trail || []).includes(realRec.ids[0]) && (w.trail || []).length === 1, `(${JSON.stringify(w?.trail)})`);
    await step('Пересланный лист — «Что сделать?» с быстрыми действиями', () => bot.handleUpdate({
      update_id: nextId++,
      message: { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo },
        photo: [{ file_id: 'x', file_unique_id: realRec.fu[0], width: 1, height: 1 }] },
    }), ['Что сделать?', `lk:ph:${realIt.charId}:${realIt.vid}`, `lk:ar:${realIt.charId}:${realIt.vid}`]);

    // «Анимировать по рилсу» под листом (кнопки темы не меняем) — вопрос «Видеостудии» в той же теме: промпт, ссылка
    // или пересланный рилс из «Входящих видео» — сразу экран замены. «Новая замена» под рилсом — ответом на него.
    await step('«Анимировать по рилсу» под листом — вопрос «Видеостудии», без листания', () => press(`lk:ar:${realIt.charId}:${realIt.vid}`, sheetMsg),
      ['sendPhoto', 'Видеостудия', 'перешлите', 'vno:', '!rp:', '!ru:', '!pt:b:']);
    const lr0 = lastSession('lookreel');
    check('ожидание — в теме «Персонажи»', lr0?.step === 'await_reel' && lr0.threadId === charsThread);
    const askTopic = { message_id: lr0.askMsgId, date: 0, chat: gchat, photo: sheetMsg.photo, caption: 'Видеостудия', message_thread_id: charsThread, is_topic_message: true };
    await step('«Отмена» под вопросом в теме — вопрос убран, карточки пульта нет', () => press(`vno:${lr0.id}`, askTopic), ['Отменено', 'deleteMessage', '!editMessageMedia', '!vs:b:']);
    await press(`lk:ar:${realIt.charId}:${realIt.vid}`, sheetMsg);
    const lr0b = lastSession('lookreel');
    // Задача, начатая кнопкой в теме, ждёт ответ там же (владелец 2026-12-04): сообщение в этой теме не переносится —
    // текст для «Видеостудии» — промпт: карточка запуска там же.
    await step('Задача темы ждёт ответ — текст остаётся в теме, это промпт', () => sayGroup('вот', charsThread),
      ['!copyMessages', '!Перенёс в General', 'Запустить']);
    check('анимация — в теме «Персонажи», ожидание закрыто', lastSession('anim')?.threadId === charsThread && store.load(lr0b.id).step === 'done');
    await press(`lk:ar:${realIt.charId}:${realIt.vid}`, sheetMsg);
    const lr = lastSession('lookreel');
    const fr = store.create(gchat.id, 'reel', {
      reel: { id: `${gid}-lr`, duration: 5, source: { url: 'https://www.instagram.com/reel/FClook/' } },
      analysis: { summary_short: 'Рилс для образа.', characters: [{ id: 1, label: 'девушка у окна' }] }, step: 'ready',
    }, { current: false });
    const frDir = sessionDir('reel', fr.id);
    fs.mkdirSync(frDir, { recursive: true });
    fs.writeFileSync(path.join(frDir, 'ref.mp4'), 'x');
    const frRec = await group.publishReel(bot.api, store.load(fr.id));
    const fwdReel = { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo },
      message_thread_id: charsThread, is_topic_message: true, video: { file_id: 'x', file_unique_id: frRec.fu[0], width: 1, height: 1, duration: 1 } };
    await step('Пересланный рилс, пока образ ждёт, — сразу экран замены этим образом', () => bot.handleUpdate({ update_id: nextId++, message: fwdReel }),
      ['🔁 <b>Замена', `девушка у окна → <b>${realIt.name}`, `done:${fr.id}`, `rclose:${fr.id}`, 'deleteMessage', '!Что сделать?', '!"home']);
    const frNow = store.load(fr.id);
    check('замена — в теме «Персонажи», образ с обеими картинками листа, ожидание закрыто', frNow.swaps.length === 1 && frNow.swaps[0].charId === realIt.charId
      && JSON.stringify(frNow.swaps[0].imageKeys) === JSON.stringify(chars.lookImageKeys(cv.variant)) && store.load(lr.id).step === 'done' && frNow.threadId === charsThread);
    // «Закрыть» без действий (владелец 2026-12-05): экран убран, пересланный рилс — в «Корзину» (оттуда можно переслать снова).
    const frTrail = store.load(fr.id).trail || [];
    check('пересланное — в переписке замены', frTrail.includes(fwdReel.message_id), `(${JSON.stringify(frTrail)})`);
    const screenId = Math.max(...frTrail.filter((id) => id !== fwdReel.message_id));
    const screenMsg = { message_id: screenId, date: 0, chat: gchat, photo: sheetMsg.photo, caption: 'Замена', message_thread_id: charsThread, is_topic_message: true };
    await step('«Закрыть» на экране замены — экран убран, пересланное — в «Корзину»', () => press(`rclose:${fr.id}`, screenMsg),
      ['Убираю в «Корзину»', '🧹', 'copyMessage', 'deleteMessage', '!editMessageMedia']);
    const trashThread = topicsNow().trash?.threadId;
    check('пересланное скопировано в «Корзину» и удалено из темы', calls.some((c) => c.method === 'copyMessage' && c.payload.message_id === fwdReel.message_id && c.payload.message_thread_id === trashThread)
      && calls.some((c) => (c.method === 'deleteMessages' && c.payload.message_ids.includes(fwdReel.message_id)) || (c.method === 'deleteMessage' && c.payload.message_id === fwdReel.message_id))
      && !calls.some((c) => c.method === 'copyMessage' && c.payload.message_id === screenId));
    check('после «Закрыть» замена ничего не ждёт, переписка пуста', store.load(fr.id).step === 'ready' && !(store.load(fr.id).trail || []).length);
    // Этап В: текстовый экран сам становится статусом «Убираю в «Корзину»…» и исчезает после уборки переписки.
    tasks.addTrail(fr.id, [81200, 81201]);
    liveStatus.timing.groupGapMs = 0;
    await step('«Закрыть» на текстовом экране — экран стал статусом, переписка уехала, статус убран', () => press(`rclose:${fr.id}`,
      { message_id: 81201, date: 0, chat: gchat, text: 'Замена', message_thread_id: charsThread, is_topic_message: true }),
      ['editMessageText', '🧹 Убираю в «Корзину»', 'copyMessage', 'deleteMessages', 'deleteMessage']);
    liveStatus.timing.groupGapMs = 2000;
    {
      const iSt = calls.findIndex((c) => c.method === 'editMessageText' && c.payload.message_id === 81201 && /Убираю в «Корзину»/.test(c.payload.text || ''));
      const iCopy = calls.findIndex((c) => c.method === 'copyMessage');
      const iGone = calls.findIndex((c) => c.method === 'deleteMessage' && c.payload.message_id === 81201);
      check('текстовый экран: статус → копия → экран убран последним; сам экран в «Корзину» не попал', iSt >= 0 && iSt < iCopy && iCopy < iGone
        && calls.filter((c) => c.method === 'copyMessage').every((c) => c.payload.message_id === 81200)
        && !calls[iSt].payload.reply_markup && !(store.load(fr.id).trail || []).length, `(${iSt} ${iCopy} ${iGone})`);
    }
    const reelMsg = { message_id: frRec.ids[0], date: 0, chat: gchat, video: { file_id: 'x', file_unique_id: frRec.fu[0], width: 1, height: 1, duration: 1 },
      caption: 'рилс', message_thread_id: frRec.threadId, is_topic_message: true };
    // Замена в самом рилсе «Входящих видео» (владелец 2026-12-08): портреты, образ, экран замены с моделями и ценами
    // (промпт не показываем), модель — промпт и генерация шагами в подписи рилса, готовое встаёт НА МЕСТО рилса с
    // «Сохранить», «Отменить», «Ещё раз», «1080p»; «Сохранить» — рилс-референс и готовое в «Готовые видео», рилс снова
    // свободен с «✅ Использовано»; «1080p» — сразу в «Готовые видео», без 480p.
    const frEdits = () => calls.filter((c) => c.method === 'editMessageMedia' && c.payload.message_id === frRec.ids[0]).map((c) => c.payload);
    const frData = (prefix, p = frEdits().at(-1)) => (p?.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data || '').find((d) => d.startsWith(prefix));
    const waitFor = async (fn, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
    const guardedFetch = globalThis.fetch;
    const closedNet = () => Promise.reject(new Error('flow-check: сеть закрыта'));
    await step('Рилс: «Новая замена» под рилсом — портреты «Кем заменить» в самом рилсе; человек один — без «Назад»; новых сообщений нет', () => press(`fresh:${fr.id}`, reelMsg),
      ['editMessageMedia', 'Кем заменить', 'девушка у окна', `pk:${fr.id}:`, `fx:${fr.id}`, '!sendMessage', '!rwho:', '!newphoto:', '!home', '!reply_parameters']);
    check('Рилс: замена держит сам рилс (видео); рилс не в переписке', frameState.holderOf(gchat.id, frRec.ids[0])?.id === fr.id && store.load(fr.id).frame.video
      && store.load(fr.id).step === 'pick_char' && !(store.load(fr.id).trail || []).includes(frRec.ids[0]));
    // Кнопки берём из последней правки рилса ДО шага: шаг очищает журнал вызовов.
    const frPk = frData(`pk:${fr.id}:`);
    await step('Рилс: «Выбрать» — образы в том же рилсе: «Подтвердить», «Назад», «Отмена»', () => press(frPk, reelMsg),
      ['editMessageMedia', 'Подтвердить', `ps:${fr.id}:`, `pc:${fr.id}:`, `fx:${fr.id}`, '!home', '!newphoto:', '!sendPhoto']);
    const frPs = frData(`ps:${fr.id}:`);
    await step('Рилс: «Подтвердить» — экран замены в рилсе: кто → кем, одежда, модели с ценами; без «Написать промпт» и «Закрыть»', () => press(frPs, reelMsg),
      ['editMessageMedia', '🔁 <b>Замена', 'девушка у окна → <b>', `rgo:${fr.id}:flash`, `rgo:${fr.id}:pro`, 'кредит', 'Одежда персонажа', 'Другой персонаж', `fx:${fr.id}`,
        'Нажмите модель', '!done:', '!rclose:', '!Написать промпт', '!sendMessage', '!sendPhoto', '!home']);
    check('Рилс: одна замена, шаг «выбор»', store.load(fr.id).swaps.length === 1 && store.load(fr.id).step === 'select' && store.load(fr.id).frame.view === 'pick');
    const frOutfit = frData(`outfit:${fr.id}:`);
    const frOther = frData(`pick:${fr.id}:`);
    await step('Рилс: галочка одежды — в том же рилсе', () => press(frOutfit, reelMsg), ['editMessageMedia', '☑ Одежда персонажа', '!sendPhoto']);
    await step('Рилс: «Другой персонаж» — снова портреты, теперь с «Назад»', () => press(frOther, reelMsg),
      ['editMessageMedia', 'Кем заменить', `rwho:${fr.id}`, `fx:${fr.id}`]);
    await step('Рилс: «Назад» — экран замены, одежда как была', () => press(`rwho:${fr.id}`, reelMsg), ['editMessageMedia', `rgo:${fr.id}:flash`, '☑ Одежда персонажа']);
    // Модель нажата: сеть закрыта и промпт-модель «занята» — до платной задачи не доходит.
    usePrompter(async () => { throw new Error('промпт-модели заняты'); });
    globalThis.fetch = closedNet;
    await step('Рилс: модель нажата — «Пишу промпт» в рилсе; не вышло — причина, «Ещё раз», «Назад», «Отмена»', async () => {
      await press(`rgo:${fr.id}:flash`, reelMsg);
      await waitFor(() => store.load(fr.id).frame.view === 'fail');
    }, ['Запускаю', 'editMessageCaption', 'Пишу промпт', 'editMessageMedia', 'Промпт не написался', `rretry:${fr.id}`, `rback:${fr.id}`, `fx:${fr.id}`, '!sendMessage', '!sendDocument']);
    globalThis.fetch = guardedFetch;
    usePrompter();
    check('Рилс: после неудачи — задачи нет, промпта нет, модель запомнена; в рилсе снова видео; заглушки не было', !store.load(fr.id).job && !store.load(fr.id).prompt && store.load(fr.id).frame.model === 'flash'
      && store.load(fr.id).step === 'select' && frEdits().at(-1)?.media.type === 'video' && !frEdits().some((p) => p.media.type === 'animation'));
    await step('Рилс: «Назад» под неудачей — снова экран замены', () => press(`rback:${fr.id}`, reelMsg), ['editMessageMedia', `rgo:${fr.id}:pro`, '🔁 <b>Замена']);
    // Готовое (выдуманное, без kie.ai) встаёт НА МЕСТО рилса (владелец 2026-12-08: «готовое видео приходило так же
    // вместо референса»): видео, «Сохранить», «Отменить», «Ещё раз», «1080p» с ценой.
    const frGen = path.join(frDir, 'gen-1-flash.mp4');
    fs.writeFileSync(frGen, 'x');
    const frResult = (n) => ({ n, model: 'flash', usd: 0.5, seconds: 70, file: frGen, r2Key: `reels/${fr.id}/gen-${n}-flash.mp4`, at: new Date().toISOString(),
      swaps: (store.load(fr.id).swaps || []).map((w) => ({ ...w, label: 'девушка у окна' })), prompt: { text: 'TEST', mode: 'reference' } });
    const frRes = frResult(1);
    store.update(fr.id, (x) => { x.results = [frRes]; x.step = 'result'; x.prompt = { text: 'TEST', mode: 'reference' }; });
    const frCaps = () => calls.filter((c) => c.method === 'editMessageCaption' && c.payload.message_id === frRec.ids[0]).map((c) => c.payload);
    // Рилс, на месте которого стоит готовое (так его увидит обработчик кнопки).
    const frAt = (p) => ({ ...reelMsg, video: { file_id: 'FAKE-video', file_unique_id: `frres${p.media?.caption?.length || 0}`, width: 1, height: 1, duration: 1 },
      caption: 'готово', reply_markup: JSON.parse(JSON.stringify(p.reply_markup)) });
    const vThread = () => topicsNow().video?.threadId;
    const kbText = (p) => JSON.stringify(p?.reply_markup || '');
    await step('Рилс: готовое встаёт на место рилса — видео с «Сохранить», «Отменить», «Ещё раз», «1080p» с ценой; новых сообщений нет', () => sendFrameResult(bot.api, store.load(fr.id), frRes, 10),
      ['editMessageMedia', `keep:${fr.id}:v1`, `drop:${fr.id}:v1`, `ragain:${fr.id}:1`, `hd:${fr.id}:1`, '1080p ·', '!sendDocument', '!sendMessage', '!reply_parameters', '!new:', '!home', '!🎞 <i>']);
    const frPlaced = frEdits().at(-1);
    {
      const s = store.load(fr.id);
      check('Рилс: готовое — видео в самом рилсе, ждёт решения; рилс не в переписке', frPlaced?.media.type === 'video' && s.results[0].msgId === frRec.ids[0] && s.results[0].ask
        && s.frame.view === 'result:v1' && s.frame.result?.ref === 'v1' && !(s.trail || []).includes(frRec.ids[0]), `(${s.frame.view})`);
    }
    await step('Рилс: готовое на месте — рилс не переделывается в «Результат ниже»', () => frameState.settle(bot.api, fr.id), ['!editMessageMedia', '!editMessageCaption', '!Результат ниже']);
    await step('Рилс: старые кнопки выбора, пока на месте рилса готовое, — ничего', async () => { await press(`rgo:${fr.id}:pro`, reelMsg); await press(`fx:${fr.id}`, reelMsg); },
      ['!editMessageMedia', '!sendMessage', '!Отменено', '!Запускаю']);
    const frResMsg = frAt(frPlaced);
    // «Ещё раз»: сеть закрыта — задача не создаётся; шаг в подписи (без заглушки), готовое возвращается с кнопками, причина — заметкой.
    globalThis.fetch = closedNet;
    await step('Рилс: «Ещё раз» — шаг в подписи готового, без кнопок и без заглушки; не вышло — готовое на месте с кнопками, причина заметкой', async () => {
      await press(`ragain:${fr.id}:1`, frResMsg);
      await waitFor(() => !store.load(fr.id).redo && !store.load(fr.id).job && calls.some((c) => c.method === 'sendMessage'));
    }, ['Запускаю ещё раз', 'editMessageCaption', 'Создаю задачу', 'editMessageMedia', 'sendMessage', 'Замена не получилась', `keep:${fr.id}:v1`, `ragain:${fr.id}:1`, '!animation']);
    globalThis.fetch = guardedFetch;
    {
      const e = frEdits();
      const note = calls.find((c) => c.method === 'sendMessage' && /не получилась/.test(c.payload.text || ''));
      check('Рилс: «Ещё раз» не вышел — шаг был подписью без кнопок, готовое вернулось тем же видео с кнопками; заметка — ответом на рилс; готовое ждёт решения',
        frCaps().some((p) => !p.reply_markup && /Создаю задачу/.test(p.caption)) && !e.some((p) => p.media.type === 'animation')
        && e.at(-1)?.media.type === 'video' && e.at(-1).media.media === 'FAKE-video' && kbText(e.at(-1)).includes(`ragain:${fr.id}:1`)
        && note?.payload.reply_parameters?.message_id === frRec.ids[0] && !store.load(fr.id).job && !store.load(fr.id).results[0].decision, `(${e.map((p) => p.media.type).join(' ')})`);
    }
    // «1080p» в рилсе: сеть закрыта — апскейл не начинается; готовое 480p снова с кнопками, причина заметкой.
    globalThis.fetch = closedNet;
    await step('Рилс: «1080p» — шаг в подписи рилса; не вышло — готовое снова с кнопками, причина заметкой; нового сообщения с файлом нет', async () => {
      await press(`hd:${fr.id}:1`, frResMsg);
      await waitFor(() => !store.load(fr.id).hdJob && calls.some((c) => c.method === 'sendMessage'));
    }, ['Делаю 1080p', 'editMessageCaption', 'KIE Upscale', '1080p не получился', `keep:${fr.id}:v1`, `hd:${fr.id}:1`, '!sendDocument', '!sendVideo']);
    globalThis.fetch = guardedFetch;
    {
      const s = store.load(fr.id);
      const back = frCaps().at(-1);
      const note = calls.find((c) => c.method === 'sendMessage' && /1080p не получился/.test(c.payload.text || ''));
      check('Рилс: после неудачи 1080p — готовое на месте с подписью и кнопками, 1080p нет, задача 1080p снята; заметка — ответом на рилс',
        !s.hdJob && !s.results[0].hd && !s.results[0].decision && s.frame.view === 'result:v1' && kbText(back).includes(`keep:${fr.id}:v1`) && back.caption === s.frame.result.caption
        && note?.payload.reply_parameters?.message_id === frRec.ids[0], `(${s.frame.view})`);
    }
    // 1080p готов (выдуманный файл, без kie.ai): сразу в «Готовые видео» — рилс-референс и ответом 1080p, 480p не выкладывается.
    const frHd = path.join(frDir, 'gen-1-flash-1080p.mp4');
    fs.writeFileSync(frHd, 'x');
    store.update(fr.id, (x) => { x.results[0].hd = { file: frHd, r2Key: `reels/${fr.id}/gen-1-flash-1080p.mp4`, usd: 0.1, seconds: 20, at: new Date().toISOString() }; });
    await step('Рилс: «1080p» готов — сразу в «Готовые видео»: рилс-референс, ответом 1080p с кнопкой к рилсу; рилс на месте, свободен, «✅ Использовано»', async () => {
      await press(`hd:${fr.id}:1`, frResMsg);
      await waitFor(() => store.load(fr.id).frame.done);
    }, ['Сохраняю 1080p', 'sendVideo', 'Референс', 'sendDocument', '1080p', 'К рилсу во «Входящих видео»', `/${frRec.threadId}/${frRec.ids[0]}`, 'editMessageMedia', '✅ Использовано', `fresh:${fr.id}`]);
    {
      const s = store.load(fr.id);
      const rec = group.postedOf(gchat.id, `hd:${fr.id}:1`);
      const ref = calls.find((c) => c.method === 'sendVideo' && c.payload.message_thread_id === vThread());
      const hd = calls.find((c) => c.method === 'sendDocument' && c.payload.message_thread_id === vThread());
      check('Рилс: в «Готовых видео» — референс, ответом на него 1080p с кнопкой-ссылкой на рилс; 480p не выложено; 1080p сохранён; рилс не удалён',
        !!ref && !!hd && rec?.refId && hd.payload.reply_parameters?.message_id === rec.refId && rec.ids.includes(rec.refId)
        && kbText(hd.payload).includes(`/${frRec.threadId}/${frRec.ids[0]}`) && !group.postedOf(gchat.id, `video:${fr.id}:1`)
        && s.results[0].hd.decision === 'saved' && s.results[0].decision === 'upscaled' && s.frame.done && !frameState.holderOf(gchat.id, frRec.ids[0])
        && frEdits().at(-1)?.media.type === 'video' && frEdits().at(-1).media.media === 'x' && /✅ Использовано/.test(frEdits().at(-1).media.caption)
        && !calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === frRec.ids[0]), `(${JSON.stringify(rec)})`);
    }
    // Ещё замена: готовое — «Отменить» (копией в «Корзину»), потом «Сохранить» из «Корзины».
    await step('Рилс: снова «Новая замена» — портреты в рилсе', () => press(`fresh:${fr.id}`, reelMsg), ['editMessageMedia', 'Кем заменить', '!sendMessage']);
    const frRes2 = frResult(2);
    store.update(fr.id, (x) => { x.results.push(frRes2); x.step = 'result'; });
    await step('Рилс: второе готовое — на месте рилса', () => sendFrameResult(bot.api, store.load(fr.id), frRes2, 10), ['editMessageMedia', `keep:${fr.id}:v2`, '!sendDocument']);
    const frRes2Msg = frAt(frEdits().at(-1));
    await step('Рилс: «Отменить» — готовое копией в «Корзину» с «Сохранить», рилс на месте и свободен', async () => {
      await press(`drop:${fr.id}:v2`, frRes2Msg);
      await waitFor(() => store.load(fr.id).frame.done);
    }, ['copyMessage', `keep:${fr.id}:v2`, 'editMessageMedia', `fresh:${fr.id}`]);
    check('Рилс: после «Отменить» — рилс не удалён, копия — из самого рилса в «Корзину», готовое отменено',
      !calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === frRec.ids[0])
      && calls.some((c) => c.method === 'copyMessage' && c.payload.message_id === frRec.ids[0] && c.payload.message_thread_id === topicsNow().trash?.threadId)
      && store.load(fr.id).results[1].decision === 'dropped' && frEdits().at(-1)?.media.media === 'x');
    const frTrashMsg = { message_id: 99501, date: 0, chat: gchat, message_thread_id: topicsNow().trash?.threadId, is_topic_message: true,
      video: { file_id: 'FAKE-video', file_unique_id: 'frtrash', width: 1, height: 1, duration: 1 }, caption: 'готово' };
    await step('Рилс: «Сохранить» в «Корзине» — в «Готовые видео» рилс-референс и ответом готовое с кнопкой к рилсу', () => press(`keep:${fr.id}:v2`, frTrashMsg),
      ['sendVideo', 'Референс', 'sendDocument', 'К рилсу во «Входящих видео»', 'deleteMessage']);
    {
      const rec = group.postedOf(gchat.id, `video:${fr.id}:2`);
      const doc = calls.find((c) => c.method === 'sendDocument' && c.payload.message_thread_id === vThread());
      check('Рилс: из «Корзины» — пара «референс + готовое», готовое ответом на референс; сообщение в «Корзине» убрано; сохранено',
        rec?.refId && rec.ids.length === 2 && doc?.payload.reply_parameters?.message_id === rec.refId
        && calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === 99501) && store.load(fr.id).results[1].decision === 'saved');
    }
    // И ещё замена: «Сохранить» прямо в рилсе.
    await step('Рилс: ещё «Новая замена» — портреты', () => press(`fresh:${fr.id}`, reelMsg), ['Кем заменить']);
    const frRes3 = frResult(3);
    store.update(fr.id, (x) => { x.results.push(frRes3); x.step = 'result'; });
    await step('Рилс: третье готовое — на месте рилса', () => sendFrameResult(bot.api, store.load(fr.id), frRes3, 10), ['editMessageMedia', `keep:${fr.id}:v3`]);
    const frRes3Msg = frAt(frEdits().at(-1));
    await step('Рилс: «Сохранить» в рилсе — шаг «Сохраняю» в подписи; в «Готовые видео» референс и готовое с кнопкой к рилсу; рилс на месте, свободен, «✅ Использовано»', async () => {
      await press(`keep:${fr.id}:v3`, frRes3Msg);
      await waitFor(() => store.load(fr.id).frame.done);
    }, ['Сохраняю в', 'editMessageCaption', 'sendVideo', 'sendDocument', 'К рилсу во «Входящих видео»', 'editMessageMedia', '✅ Использовано', `fresh:${fr.id}`]);
    check('Рилс: после «Сохранить» — рилс не удалён и свободен (видео рилса), сохранено, кадр отпущен; отдельного статуса не было',
      !calls.some((c) => c.method === 'deleteMessage' && c.payload.message_id === frRec.ids[0]) && frCaps().some((p) => !p.reply_markup && /Сохраняю в/.test(p.caption))
      && frEdits().at(-1)?.media.type === 'video' && frEdits().at(-1).media.media === 'x' && /✅ Использовано/.test(frEdits().at(-1).media.caption)
      && store.load(fr.id).results[2].decision === 'saved' && !frameState.holderOf(gchat.id, frRec.ids[0])
      && !calls.some((c) => c.method === 'sendMessage' && /Сохраняю в/.test(c.payload.text || '')));
    fs.renameSync(frDir, path.join(gdir, `reels-${fr.id}`));

    // Этап И: рилс ещё не разобран — «Видеостудия» сначала смотрит видео, потом замена этим образом.
    await press(`lk:ar:${realIt.charId}:${realIt.vid}`, sheetMsg);
    const lrI = lastSession('lookreel');
    const frI = rawReel('lri', {});
    const frIRec = await group.publishReel(bot.api, store.load(frI.id));
    let lookWatched = 0;
    useWatcher(async () => { lookWatched++; return watchedAs('парень у стены'); });
    const fwdI = { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo },
      message_thread_id: charsThread, is_topic_message: true, video: { file_id: 'x', file_unique_id: frIRec.fu[0], width: 1, height: 1, duration: 1 } };
    await step('И: пересланный неразобранный рилс, пока образ ждёт, — «Смотрю видео», потом замена этим образом', async () => {
      await bot.handleUpdate({ update_id: nextId++, message: fwdI });
      await pause(300);
    }, ['sendMessage 👀 Смотрю видео', '🔁 <b>Замена', `парень у стены → <b>${realIt.name}`, `done:${frI.id}`, '!Что сделать?']);
    {
      const now = store.load(frI.id);
      check('И: видео посмотрели один раз; образ в замене, ожидание закрыто, намерение снято', lookWatched === 1 && now.analysis?.characters?.length === 1 && now.swaps.length === 1
        && now.swaps[0].charId === realIt.charId && store.load(lrI.id).step === 'done' && !now.next && now.threadId === charsThread, `(${lookWatched} ${now.step} ${now.swaps.length})`);
      const trI = now.trail || [];
      const scrI = Math.max(...trI.filter((id) => id !== fwdI.message_id));
      await press(`rclose:${frI.id}`, { message_id: scrI, date: 0, chat: gchat, photo: sheetMsg.photo, caption: 'Замена', message_thread_id: charsThread, is_topic_message: true });
      check('И: после «Закрыть» замена ничего не ждёт, переписка пуста', store.load(frI.id).step === 'ready' && !(store.load(frI.id).trail || []).length);
    }
  }
  useWatcher();
  for (const d of iDirs) fs.rmSync(d, { recursive: true, force: true }); // папки подставных рилсов этого прогона (в каждой — файл-пустышка)
  await step('Пересланное готовое без действий — подсказка', () => bot.handleUpdate({
    update_id: nextId++,
    message: { message_id: nextId++, date: 0, chat: gchat, from, forward_origin: { type: 'user', date: 0, sender_user: bot.botInfo },
      document: { file_id: 'x', file_unique_id: group.postedOf(gchat.id, `video:${gid}:1`)?.fu?.[0] } },
  }), ['уже сохранённое готовое', '!Получаю видео']);

  const g0 = JSON.parse(fs.readFileSync(GROUP_FILE, 'utf8'));
  delete g0.topics.video;
  fs.writeFileSync(GROUP_FILE, JSON.stringify(g0));
  await step('Два видео разом — тема «Готовые видео» создаётся одна', () => Promise.all([group.publishVideo(bot.api, gReel, swapRes(2)), group.publishVideo(bot.api, gReel, swapRes(3))]),
    ['createForumTopic Готовые видео', 'sendDocument']);
  check('одна новая тема на два видео', calls.filter((c) => c.method === 'createForumTopic').length === 1 && calls.filter((c) => c.method === 'sendDocument').length === 2);
  const vThread = topicsNow().video?.threadId;
  fakeGroup.gone.add(vThread);
  await step('Тему удалили руками — создаётся заново, видео доходит', () => group.publishVideo(bot.api, gReel, swapRes(4)), ['createForumTopic Готовые видео', 'sendDocument']);
  check('новая тема записана вместо удалённой', topicsNow().video?.threadId && topicsNow().video.threadId !== vThread && lastCall('sendDocument')?.message_thread_id === topicsNow().video.threadId);
  fakeGroup.sendError = 'Too Many Requests: retry after 5';
  await step('Telegram не принял — основной поток не падает', () => group.publishVideo(bot.api, gReel, swapRes(5)), ['sendDocument']);
  let strictThrew = false;
  try { await group.publishVideo(bot.api, gReel, swapRes(5), { strict: true }); } catch { strictThrew = true; }
  fakeGroup.sendError = null;
  check('выкладка старого (strict) видит ошибку, видео не записано', strictThrew && !group.postedOf(gchat.id, `video:${gid}:5`));
  check('хэштеги из имён', group.hashtag('русая с бантиками') === '#русая_с_бантиками' && group.hashtag('Анна-Мария 2') === '#Анна_Мария_2'
    && group.hashtag('123') === '' && group.hashtag('  ') === '');
  // ── вторая группа (2026-12-03): своя привязка, темы и пульт; свои персонажи и рилсы; админ первой во второй — никто ──
  const pultBefore = group.load(gchat.id).pultId;
  await step('Вторая группа: /start@бот — развёрнута рядом с первой', () => sayGroup(START, null, null, from, gchat2),
    ['createForumTopic Входящие видео', 'createForumTopic Корзина', 'Бот развёрнут', 'Пульт', 'pinChatMessage']);
  check('подключены обе группы; темы — во второй; у неё свой пульт, пульт первой на месте',
    group.all().length === 2 && !!group.load(gchat2.id)?.pultId && group.load(gchat.id).pultId === pultBefore && group.load(gchat2.id).title === gchat2.title
    && calls.filter((c) => c.method === 'createForumTopic').every((c) => c.payload.chat_id === gchat2.id));
  group.forgetAdmins();
  await step('Админ первой группы во второй — тишина', () => sayGroup('просто текст', null, null, ADMIN, gchat2), ['!sendMessage']);
  await step('Владелец во второй группе — бот отвечает там', () => sayGroup('просто текст', null, null, from, gchat2), ['sendMessage', 'Пришлите ссылку на рилс']);
  check('ответ — во вторую группу', lastCall('sendMessage')?.chat_id === gchat2.id);
  const sp1 = store.create(gchat.id, 'reel', { reel: { id: 'sp1' }, step: 'ready' }, { current: false });
  const sp2 = store.create(gchat2.id, 'reel', { reel: { id: 'sp2' }, step: 'ready' }, { current: false });
  const reelIds = (chatId) => store.recentReels(chatId, 1000).map((x) => x.id);
  check('рилсы: у каждой группы свои, в личном чате их нет', reelIds(gchat.id).includes(sp1.id) && !reelIds(gchat.id).includes(sp2.id)
    && reelIds(gchat2.id).includes(sp2.id) && !reelIds(gchat2.id).includes(sp1.id) && !reelIds(OWNER).includes(sp1.id) && !reelIds(OWNER).includes(sp2.id));
  const sc = `cflowspace${tag}`;
  const scFile = path.join(DATA, 'characters', `${sc}.json`);
  fs.writeFileSync(scFile, JSON.stringify({ id: sc, name: 'персонаж второй группы', space: gchat2.id, createdAt: '2099-01-02T00:00:00.000Z',
    identity: { identity_text: 'x' }, variants: [{ vid: 'v1', title: 'проба', preview: 'data/characters/none.jpg', sheetKey: 'x', layout: 2 }] }));
  try {
    const hasSc = (space) => chars.items(space).some((x) => x.charId === sc);
    const legacyIn = (space) => chars.items(space).some((x) => chars.get(x.charId)?.space == null);
    check('персонажи: персонаж второй группы — только в ней; старые (без группы) — везде', hasSc(gchat2.id) && !hasSc(gchat.id) && !hasSc(OWNER)
      && legacyIn(gchat.id) === legacyIn(gchat2.id) && runIn({ chatId: gchat2.id }, () => hasSc()) && !runIn({ chatId: gchat.id }, () => hasSc()));
    check('лист персонажа второй группы выкладывается во вторую', group.groupOfChar(chars.get(sc)) === gchat2.id);
  } finally {
    fs.rmSync(scFile, { force: true });
  }
  const rec1 = group.postedOf(gchat.id, `reel:${gid}`);
  check('выложенное первой группы вторая не узнаёт (пересылка)', !!rec1 && !!group.postedByFile(gchat.id, rec1.fu) && !group.postedByFile(gchat2.id, rec1.fu));
  check('рилс первой группы выкладывается только в первую', group.isBound(gReel.chatId) && gReel.chatId === gchat.id);

  await step('/start в личном чате, группа есть — пульт', () => say('/start'), ['Пульт', 'm:mychars', 'nav:settings', 'donate', '!m:wardrobe', '!m:photo', '!m:new', '!m:reels', '!администратором в группу']);

  // Бота сделали админом в новой группе (владелец 2026-12-12: «добавь меня в админы группы с темами — бот
  // разворачивается и все»): /start@бот следом не пришёл — бот подключает группу и разворачивается сам; чего-то не
  // хватает — подсказка. По ссылке «Добавить в группу» следом приходит /start@бот — тогда разворачивает он.
  group.timing.hintDelayMs = 100;
  const autoRuns = [];
  group.setAutoDeploy((api, chatId) => { const p = deployWithProgress(api, chatId, { pult: true }); autoRuns.push(p); return p; });
  const autoDone = async () => { await pause(300); await Promise.all(autoRuns); await idle(); };
  const gchat4 = { id: -1009990004, type: 'supergroup', title: 'Новая группа', is_forum: true };
  const gchat5 = { id: -1009990005, type: 'supergroup', title: 'Ещё группа', is_forum: true };
  const added = (inChat) => bot.handleUpdate({ update_id: nextId++, my_chat_member: { chat: inChat, from, date: 0,
    old_chat_member: { status: 'left', user: bot.botInfo }, new_chat_member: { status: 'administrator', user: bot.botInfo, can_manage_topics: true } } });
  fakeGroup.forum = false;
  await step('Добавили по ссылке, следом /start (темы выключены) — одна просьба включить темы, без лишней подсказки',
    async () => { await added(gchat4); await sayGroup(`${START} setup`, null, null, from, gchat4); await pause(300); }, ['выключены темы', '!👋']);
  fakeGroup.forum = true;
  await step('Сделали админом, /start не пришёл — бот подключился и развернулся сам: темы, пульт', async () => { await added(gchat5); await autoDone(); },
    ['Разворачиваю бота', 'createForumTopic', 'pinChatMessage', '!👋', '!выключены темы']);
  check('группа с темами подключилась сама, группа без тем — нет', !group.load(gchat4.id) && !!group.load(gchat5.id) && autoRuns.length === 1);
  fakeGroup.forum = false;
  const gchat7 = { id: -1009990007, type: 'supergroup', title: 'Без тем', is_forum: false };
  await step('Сделали админом в группе без тем — подсказка: сначала включить темы, не подключается', async () => { await added(gchat7); await autoDone(); },
    ['👋', START, 'выключены темы', '!createForumTopic', '!Разворачиваю бота']);
  fakeGroup.forum = true;
  check('группа без тем не подключена', !group.load(gchat7.id) && autoRuns.length === 1);
  // Группы прогона, развёрнутые сами, дальше не нужны (язык и пульты дальше перебирают все подключённые группы).
  fs.rmSync(path.join(GROUP_DIR, `${gchat5.id}.json`), { force: true });
  // Владелец 2026-12-04: пришло две подсказки. Telegram шлёт «добавили» дважды (участник, потом админ) и служебное
  // «X добавил бота» — подсказка всё равно одна.
  const gchat6 = { id: -1009990006, type: 'supergroup', title: 'Третья группа', is_forum: true };
  const addedAs = (status) => bot.handleUpdate({ update_id: nextId++, my_chat_member: { chat: gchat6, from, date: 0,
    old_chat_member: { status: status === 'member' ? 'left' : 'member', user: bot.botInfo }, new_chat_member: { status, user: bot.botInfo, can_manage_topics: true } } });
  await step('Добавили (участник, потом админ, плюс служебное «добавил бота») — развернулся один раз, без подсказки', async () => {
    await addedAs('member');
    await bot.handleUpdate({ update_id: nextId++, message: { message_id: nextId++, date: 0, chat: gchat6, from, new_chat_members: [bot.botInfo] } });
    await addedAs('administrator');
    await pause(400);
    await autoDone();
  }, ['Разворачиваю бота', 'createForumTopic', '!👋']);
  check('одно развёртывание: темы созданы по одному разу', autoRuns.length === 2 && !!group.load(gchat6.id)
    && calls.filter((c) => c.method === 'createForumTopic').length === group.DEPLOY.length,
    `(развёртываний ${autoRuns.length}, тем ${calls.filter((c) => c.method === 'createForumTopic').length})`);
  fs.rmSync(path.join(GROUP_DIR, `${gchat6.id}.json`), { force: true });
  group.timing.hintDelayMs = 5000;

  // Живые статусы (владелец 2026-12-07: «вместо таймеров с планетками… "печатает..."»): планеты и таймера нет — статус
  // показывает текст шага (одна правка на шаг), а в шапке чата или темы держится «печатает…». Свои правки — с пометкой
  // __live, до Telegram она не доходит; обычная правка или удаление сообщения останавливает статус. В группе — общий
  // график правок. График чата заводится со сроками на момент первого статуса — поэтому сначала всё останавливаем.
  liveStatus.stopAll();
  Object.assign(liveStatus.timing, { privateMs: 60, groupMs: 150, groupGapMs: 50, actionMs: 100, tickMs: 30 });
  const edits = (chatId, id) => calls.filter((c) => c.method === 'editMessageText' && c.payload.chat_id === chatId && c.payload.message_id === id);
  const typing = (chatId, thread) => calls.filter((c) => c.method === 'sendChatAction' && c.payload.chat_id === chatId && c.payload.action === 'typing'
    && (thread === undefined || (c.payload.message_thread_id ?? null) === thread));
  const noPlanet = () => calls.every((c) => !/[🌍🌎🌏]/u.test(c.payload?.text || '') && !/\d:\d\d<\/i>/.test(c.payload?.text || ''));
  await step('Живой статус в личном чате — текст шага и «печатает…», без планеты и таймера', async () => {
    liveStatus.live(bot.api, OWNER, 77001, '⏳ Работаю…');
    await pause(400);
  }, ['editMessageText', 'Работаю', 'sendChatAction']);
  check('шаг показан одной правкой, ровно своим текстом; «печатает…» повторяется; пометка __live до Telegram не дошла',
    edits(OWNER, 77001).length === 1 && edits(OWNER, 77001)[0].payload.text === '⏳ Работаю…' && typing(OWNER).length >= 3 && noPlanet()
    && calls.every((c) => !('__live' in (c.payload || {}))), `(правок ${edits(OWNER, 77001).length}, «печатает» ${typing(OWNER).length})`);
  await step('Новый шаг — одна правка с новым текстом; тот же шаг повторно — без правки', async () => {
    liveStatus.live(bot.api, OWNER, 77001, '⏳ Второй шаг…');
    await pause(150);
    liveStatus.live(bot.api, OWNER, 77001, '⏳ Второй шаг…');
    liveStatus.live(bot.api, OWNER, 77001, '⏳ Второй шаг…', { startedAt: Date.now() - 60_000 });
    await pause(200);
  }, ['editMessageText', 'Второй шаг', 'sendChatAction', '!Работаю']);
  check('второй шаг — одна правка', edits(OWNER, 77001).length === 1 && edits(OWNER, 77001)[0].payload.text === '⏳ Второй шаг…', `(${edits(OWNER, 77001).length})`);
  await step('Готово — обычная правка: статус остановлен, готовое не перезаписано, «печатает…» снято', async () => {
    await tgEdit(bot.api, OWNER, 77001, '✅ Готово');
    await pause(300);
  }, ['editMessageText', 'Готово', '!sendChatAction']);
  check('после «Готово» правок статуса нет: единственная правка — «Готово»', !liveStatus.isLive(OWNER, 77001)
    && edits(OWNER, 77001).length === 1 && /Готово/.test(edits(OWNER, 77001)[0].payload.text || ''));
  await step('Статус уже показывает свой текст (shown) — правки нет, «печатает…» есть', async () => {
    liveStatus.live(bot.api, OWNER, 77005, '⏳ Только что отправлено…', { bare: true, shown: true });
    await pause(250);
    await bot.api.deleteMessage(OWNER, 77005);
  }, ['sendChatAction', 'deleteMessage', '!editMessageText']);
  await step('Живой статус в группе — шаги по общему графику и «печатает…» в теме задачи', async () => {
    liveStatus.live(bot.api, gchat.id, 77002, '⏳ Группа работает…');
    liveStatus.live(bot.api, gchat.id, 77003, '⏳ Вторая задача…', { threadId: 4242 });
    await pause(800);
  }, ['editMessageText', 'Группа работает', 'Вторая задача', 'sendChatAction']);
  check('в группе каждая задача показана одной правкой; «печатает…» — и в General, и в теме второй задачи',
    edits(gchat.id, 77002).length === 1 && edits(gchat.id, 77003).length === 1 && typing(gchat.id, null).length >= 2 && typing(gchat.id, 4242).length >= 2 && noPlanet(),
    `(${edits(gchat.id, 77002).length} ${edits(gchat.id, 77003).length}; «печатает» ${typing(gchat.id, null).length} и ${typing(gchat.id, 4242).length})`);
  await step('Удаление статуса — статус остановлен, «печатает…» снято', async () => {
    await bot.api.deleteMessages(gchat.id, [77002, 77003]);
    await pause(400);
  }, ['deleteMessages', '!editMessageText', '!sendChatAction']);
  check('в группе живых статусов нет', !liveStatus.isLive(gchat.id, 77002) && !liveStatus.isLive(gchat.id, 77003));
  // Редкий статус (этап Б: развёртывание само много пишет в группу — статус её лимит не съедает).
  liveStatus.timing.slowMs = 800;
  await step('Редкий статус в группе — новые шаги не правят сообщение сразу', async () => {
    liveStatus.live(bot.api, gchat.id, 77004, '⚙️ Шаг 1', { slow: true });
    await pause(120);
    liveStatus.live(bot.api, gchat.id, 77004, '⚙️ Шаг 2', { slow: true });
    liveStatus.live(bot.api, gchat.id, 77004, '⚙️ Шаг 3', { slow: true });
    await pause(200);
  }, ['!editMessageText']);
  await pause(900);
  const slowEdits = edits(gchat.id, 77004);
  check('редкий статус: одна правка по своему сроку (slowMs), сразу с последним шагом; «печатает…» у него редкое',
    slowEdits.length === 1 && slowEdits[0].payload.text === '⚙️ Шаг 3' && typing(gchat.id).length >= 1 && typing(gchat.id).length <= 3,
    `(${slowEdits.length}: ${slowEdits.map((c) => c.payload.text.slice(0, 12)).join(' | ')}; «печатает» ${typing(gchat.id).length})`);
  await bot.api.deleteMessages(gchat.id, [77004]);
  liveStatus.timing.slowMs = 10_000;
  // «Печатает…» без сообщения-статуса (кадр «Входящих фото»): держится от typingOn до typingOff.
  await step('«Печатает…» без статуса — держится, пока не снимут', async () => {
    liveStatus.typingOn(bot.api, gchat.id, 'проба', 4243);
    await pause(350);
  }, ['sendChatAction', '!editMessageText']);
  check('«печатает…» без статуса — в своей теме, несколько раз', typing(gchat.id, 4243).length >= 2, `(${typing(gchat.id, 4243).length})`);
  liveStatus.typingOff('проба');
  await step('После typingOff — тишина', () => pause(300), ['!sendChatAction']);
  liveStatus.stopAll();
  Object.assign(liveStatus.timing, { privateMs: 1000, groupMs: 5000, groupGapMs: 2000, actionMs: 4000, tickMs: 1000 });

  fs.writeFileSync(GROUP_FILE, '{}');
  await step('Группа не подключена — ничего не выкладывается', () => group.publishVideo(bot.api, gReel, swapRes(6)), ['!sendDocument', '!createForumTopic']);
  for (const d of [reelDir, photoDir]) fs.renameSync(d, path.join(gdir, `${path.basename(path.dirname(d))}-${path.basename(d)}`));

  await step('Баланс', () => say('/balance'), [/Баланс kie\.ai|Не удалось узнать баланс/]);
  await step('/help', () => say('/help'), ['Группа.']);
  const charsAfter = fs.readdirSync(path.join(DATA, 'characters')).filter((f) => f.endsWith('.json'))
    .map((f) => [f, fs.readFileSync(path.join(DATA, 'characters', f), 'utf8')]);
  check('база персонажей не изменилась', JSON.stringify(charsAfter) === JSON.stringify(charsBefore));
  const realChanged = realSessionsBefore.filter(([f, body]) => fs.existsSync(path.join(DATA, 'sessions', f)) && fs.readFileSync(path.join(DATA, 'sessions', f), 'utf8') !== body).map(([f]) => f);
  check('настоящие сессии владельца не изменились', !realChanged.length, realChanged.length ? `(изменены: ${realChanged.join(', ')})` : '');
  check('тексты прогона не ушли в настоящие сессии', true, realCurrentHits ? `(перехвачено: ${realCurrentHits})` : '');
} finally {
  await dropFake().catch((e) => console.log(`… выдуманный рилс не убрался: ${e.message} — R2: tests/flow-check/${tag}/`));
  // Вернуть всё как было: снимки файлов и сессии прогона — в tmp/tests/flow-check/.
  const keep = testDir('flow-check', tag);
  fs.mkdirSync(keep, { recursive: true });
  for (const [f, body] of SNAP) {
    const p2 = path.join(DATA, f);
    if (body) fs.writeFileSync(p2, body); else if (fs.existsSync(p2)) fs.renameSync(p2, path.join(keep, f));
  }
  const created = fs.readdirSync(path.join(DATA, 'sessions')).filter((f) => !sessionsBefore.has(f));
  for (const f of created) fs.renameSync(path.join(DATA, 'sessions', f), path.join(keep, f));
  console.log(`\n${failed ? `✗ не прошло: ${failed}` : '✓ все шаги прошли'}${created.length ? ` · сессии прогона (${created.length}) — в ${path.relative(ROOT, keep)}` : ''}`);
  T.save();
  if (process.env.FLOW_DUMP) fs.writeFileSync(process.env.FLOW_DUMP, [...dumped].join('\n'));
  process.exitCode = failed ? 1 : 0;
}
