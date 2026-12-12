// Группы с темами (идея владельца 2026-12-01) — архив готового. Шаг 1 копировал результаты в темы персонажей;
// с 2026-12-01 (решение владельца) темы — по типам, а персонаж — хэштегом в подписи:
//   «Входящие видео» — каждый скачанный рилс и присланное видео: с автором, подписью, ссылкой на источник;
//   «Входящие фото»  — посты Instagram и присланные фото: каждый кадр своим сообщением, кнопки под ним;
//   «Готовые видео»  — замены и анимации файлом (как в личном чате); 1080p — ответом на своё видео;
//   «Готовые фото»   — одним сообщением референс + готовое фото (альбом), ответом — оригинал файлом (в альбоме
//                      Telegram фото пережимает); правка — пара «было + стало» ответом на исходную пару;
//   «Персонажи»      — (до 2026-12-05) лист нового персонажа и листы из раздевалки; сейчас персонажи — в пульте.
// Названия — с 2026-12-07 (этап К); до этого темы назывались «IG Рилсы», «IG Посты», «Видео», «Фотостудия».
// Хэштег — имя персонажа (#русая_с_бантиками): нажатие показывает всё по персонажу во всех темах.
// Закрепить сами темы в списке бот не может (в Bot API нет такого метода) — это делает владелец. Сообщение в теме
// закрепить может: в каждой своей теме бот закрепляет подсказку (src/bot/topichelp.js).
//
// General — рабочий чат с пультом (решение владельца 2026-12-01; личный чат — запасной). Задача идёт там, где её
// начали (2026-12-02): в General или прямо в теме бота — вопросы, статусы и готовое там же (src/core/place.js).
// Готовое — с кнопками «Сохранить» (в свою тему) и «Не нужно» (в «Корзину»); разобрали — переписка задачи уезжает
// в «Корзину» (src/bot/tasks.js). Ответ текстом на фото в «Готовых фото» — правка этого фото. Скачанный рилс и лист
// нового персонажа выкладываются сразу, с кнопками действий. Темы, которые бот не создавал, он не трогает.
//
// Развёртывание (просьба владельца 2026-12-03): бота делают админом группы с темами, владелец бота пишет в General
// /start@бот — бот проверяет, что темы включены, у него есть права (темы, закрепление, удаление сообщений) и группу
// создал владелец бота; запоминает группу, создаёт все свои темы (DEPLOY) и в каждой закрепляет подсказку; пульт — в
// General. Повторный /start достраивает: недостающие темы, изменившиеся подсказки. Тему, которую бот создаёт позже
// (удалили руками), он тоже начинает с подсказки. Ботом пользуются владелец и админы этой группы (src/bot/app.js).
//
// Групп у бота сколько угодно (2026-12-03, план, раздел 11, этап 2): у каждой свои темы, свой пульт и своё выложенное,
// а персонажи и рилсы — свои у каждой группы (src/core/store.js → space). Готовое выкладывается в группу, где идёт
// задача (сессия s.chatId; лист персонажа — в группу персонажа); в личном чате бота архива нет.
// Хранится в data/groups/<id группы>.json (раньше — одна группа в data/group.json: при запуске переносится, старый
// файл остаётся как был):
//   { chatId, title, boundAt, deployedAt, pultId, ownerId,
//     topics: { reels|posts|video|photo|chars|trash: { threadId, name, emoji, at, pinId?, pinHash? } },
//     posted: { '<что>': { threadId, ids: [сообщения], file?: оригинал фото, at } } }
// ownerId — кто подключил: владелец бота (у старых групп поля нет — тоже его). Группу с другим ownerId подключал на
// прежней платформе чужой человек (платформу убрали 2026-12-12): бот её не обслуживает, для него она не подключена
// (load), а её файл остаётся как был.
// posted — что уже выложено: повторная выкладка не дублирует,
// 1080p и правка находят, на что ответить. Темы персонажей шага 1 (topics['char:…']) остаются — их не удаляем.
// Ошибки выкладки только пишутся в журнал: владелец уже получил результат в чате задачи.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { InlineKeyboard } from 'grammy';
import { DATA_DIR, config } from '../core/config.js';
import { tr, inChatLang } from '../core/i18n.js';
import * as store from '../core/store.js';
import * as chars from '../core/characters.js';
import { sessionDir } from '../core/paths.js';
import { here, asArchive, bindTask } from '../core/place.js';
import { MODELS, ANIM_TITLE } from '../kie/seedance.js';
import { sendMedia, sendFile, sendAlbum, fileName, editMedia, available, knownSize } from './media.js';
import { HTML, TG_UPLOAD_LIMIT } from './helpers.js';
import { esc, short, when, costLine } from './ui.js';
import * as reelViews from '../sections/reels/views.js';
import * as animViews from '../sections/anim/views.js';
import { topicHelp } from './topichelp.js';

let DIR = path.join(DATA_DIR, 'groups');
const LEGACY = path.join(DATA_DIR, 'group.json');
let migrated = false;
/** Только для проверок: группы — в другой папке (flow-check не трогает настоящие привязки и выложенное). */
export const useDir = (d) => { DIR = d; migrated = true; };

// Темы (названия и значки согласованы с владельцем 2026-12-03): название — на языке бота (src/core/i18n.js); emoji —
// значок темы, только из разрешённых ботам (getForumTopicIconStickers); icon — цвет, если значок не встал (из списка
// Telegram). Уже созданные темы /start переименовывает и меняет им значок (restyle).
const TOPIC_DEFS = {
  reels: { names: { ru: 'Входящие видео', en: 'Inbox Videos' }, emoji: '5368653135101310687', icon: 7322096 }, // 🎬
  // С 2026-12-07 (владелец, этап К) темы названы по назначению: «Входящие видео» / «Входящие фото» — то, что прислали
  // и скачали; «Готовые видео» / «Готовые фото» — то, что сделал бот. До этого — «IG Рилсы», «IG Посты», «Видео»,
  // «Фотостудия»; ключи (reels, posts, video, photo) прежние, темы в группах переименует развёртывание (restyle).
  video: { names: { ru: 'Готовые видео', en: 'Ready Videos' }, emoji: '5350513667144163474', icon: 16478047 }, // 📺
  photo: { names: { ru: 'Готовые фото', en: 'Ready Photos' }, emoji: '5310039132297242441', icon: 16749490 }, // 🎨
  chars: { names: { ru: 'Персонажи', en: 'Characters' }, emoji: '5350658016700013471', icon: 13338331 }, // 🎭
  // Переписка законченных задач и «Не нужно» (2026-12-02); значка корзины среди разрешённых нет.
  trash: { names: { ru: 'Корзина', en: 'Trash' }, emoji: '5357315181649076022', icon: 16766590 }, // 📁
  posts: { names: { ru: 'Входящие фото', en: 'Inbox Photos' }, emoji: '5409357944619802453', icon: 9367192 }, // 📱 (2026-12-03)
};
export const TOPICS = Object.fromEntries(Object.entries(TOPIC_DEFS)
  .map(([k, d]) => [k, { ...d, get name() { return tr(d.names); } }]));
/** Архивные темы — то, что выкладывает выкладка старого (Корзина — не архив готового). */
// «Персонажи» (chars) с 2026-12-05 (владелец) не создаются и не пополняются: персонажи — в пульте; у групп, где тема
// уже есть, она остаётся как была (старые сообщения и их кнопки работают).
export const ARCHIVE_TOPICS = ['reels', 'video', 'photo'];
/** Темы, которые бот создаёт при развёртывании, — в этом порядке они встают в списке тем. */
export const DEPLOY = ['reels', 'posts', 'video', 'photo', 'trash'];
const TEXT = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
const PHOTO_LIMIT = 10 * 1024 * 1024; // фото (не файлом) Telegram берёт до 10 МБ — больше в альбом идёт уменьшенная копия

// ── хранение ──────────────────────────────────────────────────────────────

const fileOf = (chatId) => path.join(DIR, `${Number(chatId)}.json`);
/** Файл группы chatId (скрипты обслуживания: scripts/free/group-refresh.js). */
export const groupFile = fileOf;

/**
 * Группа для скриптов обслуживания: --chat=<id> из аргументов, иначе единственная подключённая. Иначе — ошибка с
 * понятным текстом (групп нет или их несколько).
 */
export function pickForScript(argv = process.argv) {
  const arg = argv.find((a) => a.startsWith('--chat='))?.slice(7);
  const gs = all();
  const g = arg ? load(Number(arg)) : gs.length === 1 ? gs[0] : null;
  if (g) return g;
  if (arg) throw new Error(`Группа ${arg} не подключена.`);
  throw new Error(gs.length ? `Подключено групп: ${gs.length} — укажите --chat=<id>: ${gs.map((x) => `${x.chatId} «${x.title}»`).join(', ')}` : 'Ни одна группа не подключена.');
}

function save(g) {
  fs.mkdirSync(DIR, { recursive: true });
  const f = fileOf(g.chatId);
  fs.writeFileSync(f + '.tmp', JSON.stringify(g, null, 2));
  fs.renameSync(f + '.tmp', f);
  return g;
}

/** Одна группа старого вида (data/group.json) → data/groups/<id>.json. Старый файл не трогаем. */
function migrate() {
  if (migrated) return;
  migrated = true;
  try {
    const g = JSON.parse(fs.readFileSync(LEGACY, 'utf8'));
    if (g?.chatId && !fs.existsSync(fileOf(g.chatId))) {
      save({ topics: {}, posted: {}, ...g });
      console.log(`[group] группа «${g.title}» перенесена в ${path.relative(DATA_DIR, fileOf(g.chatId))}`);
    }
  } catch { /* старого файла нет */ }
}

/** Файл группы chatId как есть (и группы чужого человека с прежней платформы) или null. */
function readGroup(chatId) {
  try { const g = JSON.parse(fs.readFileSync(fileOf(chatId), 'utf8')); return g?.chatId ? { topics: {}, posted: {}, ...g } : null; } catch { return null; }
}

/**
 * Группу подключал на прежней платформе чужой человек (платформу убрали 2026-12-12): хозяин записан, и это не владелец
 * бота. Такую группу бот не обслуживает — иначе её админы генерировали бы за ключ владельца.
 */
const foreign = (g) => g.ownerId != null && String(g.ownerId) !== String(config.ownerId);

/**
 * Подключённая группа chatId или null (не подключена, личный чат). Группа чужого человека с прежней платформы — тоже
 * null: для бота она не подключена (пульт, темы, выкладка, списки групп), а файл её остаётся как был.
 */
export function load(chatId) {
  if (chatId == null || !Number(chatId)) return null;
  migrate();
  const g = readGroup(chatId);
  return g && !foreign(g) ? g : null;
}

/** Все подключённые группы (без групп чужих людей с прежней платформы). */
export function all() {
  migrate();
  let files = [];
  try { files = fs.readdirSync(DIR).filter((f) => /^-?\d+\.json$/.test(f)); } catch { /* групп ещё нет */ }
  return files.map((f) => load(Number(f.slice(0, -5)))).filter(Boolean);
}

/** Подключена ли группа chatId. */
export const isBound = (chatId) => !!load(chatId);

const tgText = (e) => String(e?.description || e?.message || e);
const threadOf = (ctx) => (ctx.msg?.is_topic_message ? { message_thread_id: ctx.msg.message_thread_id } : {});

// ── привязка ──────────────────────────────────────────────────────────────

// Права бота, без которых группа не работает: темы — создавать свои, закрепление — подсказки и пульт, удаление —
// переписка законченной задачи уезжает в «Корзину». Названия — как в настройках администратора в Telegram.
const RIGHTS = [
  ['can_manage_topics', { ru: 'Управление темами', en: 'Manage Topics' }],
  ['can_pin_messages', { ru: 'Закрепление сообщений', en: 'Pin Messages' }],
  ['can_delete_messages', { ru: 'Удаление сообщений', en: 'Delete Messages' }],
];

/** Что мешает работать в этой группе: нет тем, бот не админ, не хватает прав. null — всё в порядке. */
export async function problemOf(api, chatId) {
  const chat = await api.getChat(chatId);
  const me = await api.getMe();
  const again = tr({ ru: `— и напишите здесь ещё раз /start@${me.username}.`, en: `— then send /start@${me.username} here again.` });
  if (!chat.is_forum) {
    return tr({ ru: 'В группе выключены темы. Включите: настройки группы → «Темы»', en: 'Topics are off in this group. Turn them on: group settings → “Topics”' }) + ` ${again}`;
  }
  const member = await api.getChatMember(chatId, me.id);
  if (member.status !== 'administrator' && member.status !== 'creator') {
    return tr({ ru: 'Сделайте бота администратором группы', en: 'Make the bot an admin of this group' }) + ` ${again}`;
  }
  const miss = member.status === 'administrator' ? RIGHTS.filter(([k]) => !member[k]).map(([, t]) => `«${tr(t)}»`) : [];
  if (!miss.length) return null;
  return tr({
    ru: `Дайте боту ${miss.length > 1 ? 'права' : 'право'} ${miss.join(', ')} (настройки группы → Администраторы → бот)`,
    en: `Give the bot ${miss.length > 1 ? 'these rights' : 'this right'}: ${miss.join(', ')} (group settings → Administrators → the bot)`,
  }) + ` ${again}`;
}

/**
 * Группу создал владелец бота? (решение владельца 2026-12-03: бот работает только в группах своего владельца.)
 * null — да; иначе — что сказать.
 */
export async function ownerProblem(api, chatId) {
  const m = await api.getChatMember(chatId, Number(config.ownerId)).catch(() => null);
  if (m?.status === 'creator') return null;
  return tr({
    ru: 'Бот работает только в группах, которые создали вы сами. Создайте новую группу, включите в ней темы и добавьте туда бота.',
    en: 'The bot only works in groups you created yourself. Create a new group, turn on Topics in it and add the bot there.',
  });
}

/** Через сколько после добавления в группу подсказать про /start@бот (проверки ставят меньше). */
// topicGapMs / topicSettleMs / hintGapMs — паузы развёртывания (владелец 2026-12-07: «может быть какую-то паузу делать»).
// Приложения Telegram иногда не показывают в списке только что созданную тему, хотя она есть (ссылка открывает), и
// показывают после нового сообщения в ней. Замечено, когда тема и первое сообщение в ней идут подряд, пачкой. Поэтому:
// между созданием тем — topicGapMs; первое сообщение темы (её подсказка) — не раньше чем через topicSettleMs после
// создания; между подсказками — hintGapMs. Заодно развёртывание реже упирается в «подождите» от Telegram.
export const timing = { hintDelayMs: 5000, topicGapMs: 1500, topicSettleMs: 4000, hintGapMs: 1200 };
const pause = (ms) => (ms > 0 ? new Promise((r) => { setTimeout(r, ms); }) : Promise.resolve());
// Когда в неподключённой группе последний раз писали /start@бот: тогда отдельная подсказка не нужна.
const startSeen = new Map();
// Когда в группе последний раз ставили подсказку «👋 Чтобы развернуть бота…»: Telegram присылает два события «бота
// добавили» (добавили и следом сделали админом) — подсказка одна (владелец 2026-12-04: приходило две).
const hinted = new Map();
const HINT_AGAIN_MS = 10 * 60 * 1000;
// Развернуться самому, когда хозяин сделал бота админом (владелец 2026-12-12: «добавь меня в админы группы с темами —
// бот разворачивается и все»). Само развёртывание с прогрессом — в src/bot/app.js (он импортирует этот файл, не
// наоборот): app.js ставит его сюда через setAutoDeploy. binding — группы, которые прямо сейчас подключаются сами.
let autoDeploy = null;
export const setAutoDeploy = (fn) => { autoDeploy = fn; };
const binding = new Set();
/** Служебное сообщение группы (кого-то добавили, вышел, сменили название…) — не текст от человека. */
const isService = (m) => !!(m.new_chat_members || m.left_chat_member || m.new_chat_title || m.new_chat_photo || m.group_chat_created
  || m.supergroup_chat_created || m.migrate_from_chat_id || m.migrate_to_chat_id || m.pinned_message || m.forum_topic_created
  || m.forum_topic_edited || m.chat_shared || m.users_shared);

/** /start (или /start@этот_бот, с параметром или без) — команда развернуть бота или показать пульт. */
export const isStartOf = (ctx) => {
  const m = /^\/start(?:@(\w+))?(?:\s|$)/i.exec(ctx.message?.text || '');
  return !!m && (!m[1] || m[1].toLowerCase() === String(ctx.me?.username || '').toLowerCase());
};

/**
 * Всё, что пришло не из личного чата (кто может писать боту — проверено раньше, src/bot/app.js). Подключённая группа:
 * General, темы бота и кнопки — дальше, в разделы (как личный чат; задача идёт там, где начали); темы, созданные не
 * ботом, — не трогаем. Неподключённая: /start@бот — подключить (развернёт обработчик /start), остальное — подсказка.
 */
export async function onGroupUpdate(ctx, next) {
  let pass = false;
  try {
    const chat = ctx.chat;
    if (!chat || (chat.type !== 'group' && chat.type !== 'supergroup')) return undefined;
    const g = load(chat.id);
    const u = ctx.me.username;
    const hint = tr({
      ru: `Чтобы развернуть бота — темы и подсказки в них, — напишите здесь, в General: /start@${u}`,
      en: `To set up the bot — topics with a guide in each — send this here, in General: /start@${u}`,
    });
    if (ctx.callbackQuery) {
      if (g) pass = true;
      else await ctx.answerCallbackQuery({ text: tr({ ru: 'Эта группа не подключена к боту.', en: 'This group is not connected to the bot.' }) });
    } else if (ctx.myChatMember) {
      // Бота сделали админом или убрали из группы.
      const status = ctx.myChatMember.new_chat_member.status;
      if (status === 'left' || status === 'kicked') {
        if (g) console.warn(`[group] бота убрали из группы «${chat.title}» — выкладывать некуда`);
      } else if (g) {
        const why = await problemOf(ctx.api, chat.id);
        if (why) console.warn(`[group] у бота в группе «${chat.title}» не хватает прав`);
        await ctx.reply(why ? `⚠️ ${why}` : tr({
          ru: `✅ Права бота в порядке. /start@${u} — достроить темы и подсказки.`,
          en: `✅ The bot's rights are fine. /start@${u} — add missing topics and guides.`,
        }));
      } else {
        // Бота добавили или сделали админом в новой группе. Через несколько секунд (по ссылке «Добавить в группу»
        // следом приходит /start@бот — тогда развернёт он): всё в порядке — подключиться и развернуться самому; чего-то
        // не хватает (темы, права, группа не хозяина) — подсказка, что сделать. Просто добавили (ещё не админ) — подсказка
        // не чаще раза в 10 минут; сделали админом — проверить снова (за это время могли и права дать).
        const { api } = ctx;
        const chatId = chat.id;
        const admin = status === 'administrator' || status === 'creator';
        if (!admin) {
          if (Date.now() - (hinted.get(chatId) || 0) < HINT_AGAIN_MS) return undefined; // подсказка уже стоит в очереди или ушла
          hinted.set(chatId, Date.now());
        }
        setTimeout(async () => {
          try {
            if (load(chatId) || binding.has(chatId) || Date.now() - (startSeen.get(chatId) || 0) < 30_000) return;
            const why = await ownerProblem(api, chatId) || await problemOf(api, chatId);
            if (!why && autoDeploy) {
              binding.add(chatId);
              try {
                if (load(chatId)) return;
                bindChat(await api.getChat(chatId), 'сам, бота сделали админом');
              } finally { binding.delete(chatId); }
              await autoDeploy(api, chatId);
              return;
            }
            if (admin) hinted.set(chatId, Date.now());
            await api.sendMessage(chatId, why ? `👋 ${hint}\n\n${tr({ ru: 'Но сначала', en: 'But first' })}: ${why}` : `👋 ${hint}`);
          } catch (e) { console.warn('[group] новая группа:', tgText(e)); }
        }, timing.hintDelayMs).unref?.();
      }
    } else if (ctx.message) {
      if (g) {
        if (ctx.message.is_topic_message) pass = fromTopic(ctx, g);
        else pass = true; // General — как личный чат
      } else if (isStartOf(ctx)) {
        startSeen.set(chat.id, Date.now());
        pass = await bind(ctx); // дальше /start развернёт темы и пришлёт пульт
      }
      // Служебное «бота добавили» (new_chat_members и т. п.) — не повод: подсказку даст событие «бота добавили» выше.
      // На обычное сообщение — подсказка, но не чаще раза в 10 минут на группу.
      else if (!isService(ctx.message) && Date.now() - (hinted.get(chat.id) || 0) >= HINT_AGAIN_MS) {
        hinted.set(chat.id, Date.now());
        await ctx.reply(`👋 ${hint}`, threadOf(ctx));
      }
    }
  } catch (e) {
    console.error('[group]', tgText(e));
    return undefined;
  }
  return pass ? next() : undefined;
}

/** Привязать эту группу (её создал владелец бота, темы включены, у бота есть права). true — привязана. */
async function bind(ctx) {
  const chat = ctx.chat;
  const why = await ownerProblem(ctx.api, chat.id) || await problemOf(ctx.api, chat.id);
  if (why) { await ctx.reply(`⚠️ ${why}`, threadOf(ctx)); return false; }
  bindChat(chat, '/start');
  return true;
}

/** Записать группу chat подключённой (проверки — у вызывающего). how — для журнала. */
function bindChat(chat, how) {
  // Группа чужого человека с прежней платформы, которую владелец (теперь её создатель) подключает заново: прежний файл
  // не теряем — копией рядом, <id>.platform-<хозяин>-<время>.json (в списки групп такие имена не попадают).
  if (fs.existsSync(fileOf(chat.id))) {
    const copy = path.join(DIR, `${Number(chat.id)}.platform-${readGroup(chat.id)?.ownerId ?? 'x'}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.json`);
    fs.copyFileSync(fileOf(chat.id), copy);
    console.log(`[group] «${chat.title}»: прежняя запись группы сохранена в ${path.basename(copy)}`);
  }
  save({ chatId: chat.id, title: chat.title || '', boundAt: new Date().toISOString(), ownerId: Number(config.ownerId), topics: {}, posted: {} });
  console.log(`[group] подключена группа «${chat.title}» (${chat.id}): ${how}`);
}

// ── развёртывание: темы и подсказки (2026-12-03) ─────────────────────────

const hashOf = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);

function setTopic(chatId, key, patch) {
  const g = load(chatId);
  if (g?.topics?.[key]) save({ ...g, topics: { ...g.topics, [key]: { ...g.topics[key], ...patch } } });
}

/**
 * Подсказка темы key — закреплённым сообщением в теме. Текст не менялся — ничего не делает (null); поменялся —
 * правит закреплённое на месте ('updated'); подсказки нет или её удалили — новая, закреплена ('pinned').
 * Тему удалили — ошибка «thread not found» уходит наверх (тему создаст заново вызывающий).
 */
async function pinHelp(api, chatId, key) {
  const g = load(chatId);
  const t = g?.topics?.[key];
  const text = topicHelp(key);
  if (!t || !text) return null;
  const hash = hashOf(text);
  if (t.pinId && t.pinHash === hash) return null;
  if (t.pinId) {
    try {
      await api.editMessageText(g.chatId, t.pinId, text, TEXT);
      setTopic(chatId, key, { pinHash: hash });
      return 'updated';
    } catch (e) {
      if (/not modified/i.test(tgText(e))) { setTopic(chatId, key, { pinHash: hash }); return null; }
      // Подсказку удалили руками — пришлём новую.
    }
  }
  const m = await api.sendMessage(g.chatId, text, { ...TEXT, message_thread_id: t.threadId });
  setTopic(chatId, key, { pinId: m.message_id, pinHash: hash });
  await api.pinChatMessage(g.chatId, m.message_id, { disable_notification: true });
  return 'pinned';
}

/**
 * Название и значок темы — как сейчас в TOPICS (тему создали со старым названием или на другом языке). true —
 * переименовал. Название, которое владелец поменял руками, бот не знает и не трогает: сравнивает с тем, что ставил сам.
 */
async function restyle(api, chatId, key) {
  const g = load(chatId);
  const t = g?.topics?.[key];
  const { name, emoji } = TOPICS[key];
  if (!t || (t.name === name && t.emoji === emoji)) return false;
  try {
    await api.editForumTopic(g.chatId, t.threadId, { name, icon_custom_emoji_id: emoji });
  } catch (e) {
    if (!/TOPIC_NOT_MODIFIED/i.test(tgText(e))) throw e;
  }
  setTopic(chatId, key, { name, emoji });
  return true;
}

/**
 * Развернуть бота в подключённой группе chatId: все темы DEPLOY по порядку, в каждой — закреплённая подсказка; у старых
 * тем — новые названия и значки. Повторный вызов достраивает недостающее. Отчёт { first, created, renamed, updated, failed }.
 * onStep(i) — перед темой №i (0…DEPLOY.length-1) и перед подсказками новых тем (i = DEPLOY.length): прогресс
 * развёртывания (src/bot/app.js, владелец 2026-12-04).
 */
export function deploy(api, chatId, { onStep } = {}) {
  // Темы и подсказки — на языке бота (один на всё развёртывание), выкладка — без места (asArchive).
  return inChatLang(chatId, () => asArchive(async () => {
    const r = { first: !load(chatId)?.deployedAt, created: [], renamed: [], updated: [], failed: [] };
    // Два прохода (2026-12-07): сначала все темы, с паузой между ними; подсказки в новые темы — потом, после выдержки.
    const fresh = [];
    for (const [i, key] of DEPLOY.entries()) {
      onStep?.(i);
      const { name } = TOPICS[key];
      const create = async () => {
        await topicId(api, chatId, key, { hint: false });
        r.created.push(name);
        fresh.push(key);
        await pause(timing.topicGapMs);
      };
      try {
        if (!load(chatId)?.topics?.[key]) { await create(); continue; }
        let res;
        try {
          if (await restyle(api, chatId, key)) r.renamed.push(name);
          res = await pinHelp(api, chatId, key);
        } catch (e) {
          if (!topicGone(e)) throw e;
          forgetTopic(chatId, key);
          await create();
          continue;
        }
        if (res) r.updated.push(name);
      } catch (e) {
        console.warn(`[group] развёртывание, тема «${name}»:`, tgText(e));
        r.failed.push(`«${name}» — ${tgText(e)}`);
      }
    }
    if (fresh.length) {
      onStep?.(DEPLOY.length);
      await pause(timing.topicSettleMs);
      for (const key of fresh) {
        // Не вышло — тема всё равно работает, подсказку дошлёт следующий /start.
        await pinHelp(api, chatId, key).catch((e) => console.warn(`[group] подсказка «${TOPICS[key].name}» не закреплена:`, tgText(e)));
        await pause(timing.hintGapMs);
      }
    }
    const g = load(chatId);
    if (g && !g.deployedAt) save({ ...g, deployedAt: new Date().toISOString() });
    return r;
  }));
}

/**
 * После обновления бота (запуск): темы всех подключённых групп — с нынешними названиями и подсказками. Этап К
 * (2026-12-07) переименовал темы, а тексты бота называют их по-новому, — группа не должна ждать /start. Тема уже
 * названа как надо и подсказка та же — ни одного запроса. Недостающие темы не создаёт (это делает /start); ошибки —
 * в журнал. Возвращает, сколько тем переименовано.
 */
export async function refreshTopics(api) {
  let renamed = 0;
  for (const g of all()) {
    await inChatLang(g.chatId, () => asArchive(async () => {
      for (const key of DEPLOY) {
        if (!load(g.chatId)?.topics?.[key]) continue;
        try {
          if (await restyle(api, g.chatId, key)) renamed++;
          await pinHelp(api, g.chatId, key);
        } catch (e) { console.warn(`[group] «${g.title || g.chatId}», тема ${key}: не обновлена —`, tgText(e)); }
      }
    }));
  }
  return renamed;
}

/** Ссылка на тему key группы chatId (частная группа: t.me/c/<id без -100>/<тема>) или null. */
export function topicLink(chatId, key) {
  const t = chatId ? load(chatId)?.topics?.[key] : null;
  return t?.threadId ? `https://t.me/c/${String(load(chatId).chatId ?? chatId).replace(/^-100/, '')}/${t.threadId}` : null;
}

/**
 * Отчёт о развёртывании для General: первое — полностью; повторное — только что поменялось (или null). chatId — названия
 * тем ссылками на сами темы (владелец 2026-12-06: Telegram иногда не показывает новую тему в списке, а по ссылке она есть).
 */
export function deployText(r, chatId = null) {
  const keyOf = (name) => Object.keys(TOPICS).find((k) => TOPICS[k].name === name);
  const named = (n) => { const url = topicLink(chatId, keyOf(n)); return url ? `<a href="${url}">${esc(n)}</a>` : esc(n); };
  const list = (xs) => xs.map((n) => `«${named(n)}»`).join(', ');
  const failed = r.failed.length
    ? `\n\n⚠️ ${tr({ ru: 'Не получилось', en: 'Failed' })}: ${esc(r.failed.join('; '))}. ${tr({ ru: 'Напишите /start ещё раз.', en: 'Send /start again.' })}`
    : '';
  if (r.first) {
    const topics = list(DEPLOY.map((k) => TOPICS[k].name));
    // Отчёт читают в личном чате с ботом (в General — только если личный чат закрыт).
    return tr({
      ru: `✅ <b>Бот развёрнут.</b>\n\nТемы: ${topics} — в каждой закреплена подсказка (/help в теме — она же).`
        + '\n\nПульт — здесь, в General. Ссылки, фото и видео присылайте сюда, из других тем перенесу сам. '
        + 'Персонажи и рилсы у группы свои. '
        + 'Пользуются все админы; «Настройки» и ключи — только владелец.',
      en: `✅ <b>The bot is set up.</b>\n\nTopics: ${topics} — each has a pinned guide (/help in a topic shows it too).`
        + '\n\nThe control panel is here, in General. Send links, photos and videos here; I move anything from other topics myself. '
        + 'This group has its own characters and reels. '
        + 'All admins can use the bot; settings and keys are for the owner only.',
    }) + failed;
  }
  const n = (xs, one, many) => (xs.length > 1 ? many : one);
  const parts = [];
  if (r.created.length) parts.push(tr({ ru: `создал ${n(r.created, 'тему', 'темы')} ${list(r.created)}`, en: `created ${n(r.created, 'topic', 'topics')} ${list(r.created)}` }));
  if (r.renamed?.length) parts.push(tr({ ru: `новые названия и значки: ${list(r.renamed)}`, en: `new names and icons: ${list(r.renamed)}` }));
  if (r.updated.length) parts.push(tr({ ru: `обновил подсказки: ${list(r.updated)}`, en: `updated guides: ${list(r.updated)}` }));
  if (!parts.length && !failed) return null;
  return `${parts.length ? `🔧 ${tr({ ru: 'Достроил', en: 'Done' })}: ${parts.join('; ')}.` : ''}${failed}`.trim();
}

/** Тема бота по id темы в группе chatId: ключ (reels, posts…) или null. */
export function topicKeyOf(chatId, threadId) {
  if (!threadId) return null;
  const hit = Object.entries(load(chatId)?.topics || {}).find(([k, t]) => TOPICS[k] && t.threadId === threadId);
  return hit ? hit[0] : null;
}

// ── админы группы (решение владельца 2026-12-03) ─────────────────────────

const ADMIN_TTL = 5 * 60 * 1000;
const admins = new Map(); // группа → { ids, at }

/**
 * userId — админ подключённой группы chatId? Список админов бот запоминает на 5 минут; человека нет в списке —
 * перечитывает (могли только что назначить), но не чаще раза в 30 секунд.
 */
export async function isAdmin(api, chatId, userId) {
  if (!load(chatId) || !userId) return false;
  const known = admins.get(chatId);
  const age = known ? Date.now() - known.at : Infinity;
  if (age < ADMIN_TTL && known.ids.has(userId)) return true;
  if (age < 30_000) return false;
  try {
    const list = await api.getChatAdministrators(chatId);
    admins.set(chatId, { ids: new Set((Array.isArray(list) ? list : []).filter((m) => m.user && !m.user.is_bot).map((m) => m.user.id)), at: Date.now() });
  } catch (e) {
    console.warn('[group] список админов:', tgText(e));
    return !!known?.ids.has(userId);
  }
  return admins.get(chatId).ids.has(userId);
}
/** Забыть списки админов (проверки). */
export const forgetAdmins = () => { admins.clear(); };

// ── сообщение в теме ──────────────────────────────────────────────────────

/** Настоящий ответ на сообщение (в теме reply_to_message без ответа — служебное «тема создана»). */
const realReply = (msg) => {
  const r = msg.reply_to_message;
  return r && !r.forum_topic_created && r.message_id !== msg.message_thread_id ? r : null;
};

/** Фото фотосессии, выложенное в группе chatId сообщением messageId (пара или оригинал файлом): { sid, n } или null. */
export function photoByMessage(chatId, messageId) {
  const posted = load(chatId)?.posted || {};
  for (const [key, rec] of Object.entries(posted)) {
    if (!key.startsWith('photo:') || !(rec.ids?.includes(messageId) || rec.file === messageId)) continue;
    const [, sid, n] = key.split(':');
    return { sid, n: Number(n) };
  }
  return null;
}

/**
 * Сессия переезжает туда, где с ней сейчас работают (чат и тема текущего места), и дальше бот пишет по ней:
 * туда пойдут её вопросы, статусы и готовое. Возвращает свежую сессию (или null).
 */
export function adopt(sid) {
  const p = here();
  let s = store.load(sid);
  if (!s || !p || p.archive || !p.chatId) return s;
  const threadId = p.threadId || null;
  if (s.chatId !== p.chatId || (s.threadId || null) !== threadId) s = store.update(sid, (x) => { x.chatId = p.chatId; x.threadId = threadId; });
  bindTask(sid);
  return s;
}

/**
 * Правка фото ответом в «Готовых фото»: фотосессия этого фото ждёт текст правки и становится текущей там, где ответили
 * (переезжает туда: статус и готовое придут туда же; «Сохранить» — пара «было + стало» в «Готовые фото»). false — фото не найдено.
 */
export function armPhotoEdit(chatId, { sid, n }) {
  const s = store.load(sid);
  if (!s || !(s.images || []).some((x) => x.n === n)) return false;
  adopt(sid);
  store.update(sid, (x) => { x.chatId = chatId; x.editing = { n }; x.step = 'await_edit'; });
  store.setCurrent(chatId, sid);
  return true;
}

/**
 * Сообщение в теме подключённой группы. В теме бота (текст, фото, видео, файл) — обработать там же: задача
 * пойдёт в этой теме (true). Ответ текстом на фото в «Готовых фото» — правка этого фото. Темы, которые создавал не бот,
 * и служебные сообщения не трогаем (false).
 */
function fromTopic(ctx, g) {
  const msg = ctx.message;
  const mine = new Set(Object.values(g.topics || {}).map((t) => t.threadId));
  if (!mine.has(msg.message_thread_id)) return false;
  if (!(msg.text || msg.photo || msg.video || msg.document)) return false;
  const target = msg.text ? realReply(msg) : null;
  const photo = target ? photoByMessage(g.chatId, target.message_id) : null;
  if (photo && !armPhotoEdit(g.chatId, photo)) console.warn(`[group] правка ответом: фото ${photo.sid} №${photo.n} не найдено`);
  return true;
}

// ── темы ──────────────────────────────────────────────────────────────────

const creating = new Map(); // «группа:тема» → обещание: два результата разом не создадут две одинаковые темы

/** id темы key в группе chatId (создаёт тему, если её ещё нет). key — ключ TOPICS (reels | posts | video | photo | chars | trash). */
// Название темы и подсказка — на языке бота, каким он был в начале: тему создают и из выкладки, вне места группы.
// hint: false — только создать (развёртывание ставит подсказки вторым проходом, после выдержки).
const topicId = (api, chatId, key, opts) => inChatLang(chatId, () => topicIdIn(api, chatId, key, opts));
async function topicIdIn(api, chatId, key, { hint = true } = {}) {
  const known = load(chatId)?.topics?.[key];
  if (known) return known.threadId;
  const ck = `${chatId}:${key}`;
  if (!creating.has(ck)) {
    creating.set(ck, (async () => {
      const g = load(chatId);
      const { name, icon, emoji } = TOPICS[key];
      const t = await api.createForumTopic(g.chatId, name, { icon_color: icon, icon_custom_emoji_id: emoji });
      const now = load(chatId);
      if (now) save({ ...now, topics: { ...now.topics, [key]: { threadId: t.message_thread_id, name, emoji, at: new Date().toISOString() } } });
      console.log(`[group] «${g.title}»: создана тема «${name}»`);
      // Первое сообщение новой темы — её подсказка, закреплена (2026-12-03). Не вышло — тема всё равно работает,
      // подсказку дошлёт следующий /start. Сообщение — после выдержки (timing выше): теме нужно время «появиться».
      if (hint) {
        await pause(timing.topicSettleMs);
        await asArchive(() => pinHelp(api, chatId, key)).catch((e) => console.warn(`[group] подсказка «${name}» не закреплена:`, tgText(e)));
      }
      return t.message_thread_id;
    })().finally(() => creating.delete(ck)));
  }
  return creating.get(ck);
}

/** Создать архивные темы группы по порядку (выкладка старого начинает с этого — темы встают в списке одна за другой). */
export async function ensureTopics(api, chatId) {
  for (const key of ARCHIVE_TOPICS) await topicId(api, chatId, key);
}

function forgetTopic(chatId, key) {
  const g = load(chatId);
  if (g?.topics?.[key]) { delete g.topics[key]; save(g); }
}

// Тему удалили или закрыли руками — создаём заново.
const topicGone = (e) => /thread not found|TOPIC_DELETED|TOPIC_CLOSED|TOPIC_ID_INVALID/i.test(tgText(e));

/**
 * send(chatId, threadId) в тему key группы chatId; тему удалили — создаём заново и повторяем. Возвращает { res, thread }.
 * Как выкладка в архив: в переписку текущей задачи не записывается (src/core/place.js).
 */
export function sendTo(api, chatId, key, send) {
  return asArchive(async () => {
    const attempt = async () => { const thread = await topicId(api, chatId, key); return { res: await send(chatId, thread), thread }; };
    try { return await attempt(); } catch (e) {
      if (!topicGone(e)) throw e;
      forgetTopic(chatId, key);
      return attempt();
    }
  });
}

/** Отпечатки файлов сообщения (file_unique_id) — по ним бот узнаёт выложенное, когда его пересылают. */
export function fileUniques(m) {
  return [].concat(m || []).flatMap((x) => [x?.photo?.at(-1)?.file_unique_id, x?.video?.file_unique_id, x?.document?.file_unique_id]).filter(Boolean);
}

/** Запомнить закреплённый пульт в General группы (его не убирать с перепиской задач, «В меню» под ним — на месте). */
export function setPult(chatId, messageId) {
  const g = load(chatId);
  if (g) save({ ...g, pultId: messageId });
}

// ── что уже выложено ──────────────────────────────────────────────────────

export const postedOf = (chatId, key) => load(chatId)?.posted?.[key] || null;

function mark(chatId, key, rec) {
  const g = load(chatId);
  if (!g) return null;
  const next = { ...(g.posted[key] || {}), ...rec, at: new Date().toISOString() };
  save({ ...g, posted: { ...g.posted, [key]: next } });
  return next;
}

/** Ссылка на выложенное в группе chatId сообщение (частная группа: t.me/c/<id без -100>/<тема>/<сообщение>). */
export function linkTo(chatId, rec) {
  return load(chatId) && rec?.ids?.length ? `https://t.me/c/${String(chatId).replace(/^-100/, '')}/${rec.threadId}/${rec.ids[0]}` : null;
}

/** Что выложено в группе chatId сообщением messageId (рилс, лист, пара фото, оригинал…): { key, rec } или null. */
export function postedByMessage(chatId, messageId) {
  for (const [key, rec] of Object.entries(load(chatId)?.posted || {})) {
    if (rec.ids?.includes(messageId) || rec.file === messageId) return { key, rec };
  }
  return null;
}
/** Это сообщение — выложенное в архив группы (его не убирать вместе с перепиской задачи). */
export const isArchived = (chatId, messageId) => !!messageId && !!postedByMessage(chatId, messageId);

/**
 * Выложенное в группе chatId с этим файлом (file_unique_id) — так бот узнаёт пересланное из темы: { key, rec } или null.
 * Пересланное из другой группы — не узнаёт: у неё свои персонажи и рилсы.
 */
export function postedByFile(chatId, uniques) {
  const want = new Set([].concat(uniques).filter(Boolean));
  if (!want.size) return null;
  for (const [key, rec] of Object.entries(load(chatId)?.posted || {})) {
    if ((rec.fu || []).some((u) => want.has(u))) return { key, rec };
  }
  return null;
}

/**
 * Группа, куда выкладывать лист персонажа: его группа (space); у старых персонажей (без space) — группа, где сейчас
 * работают, иначе (личный чат, вне обработки) — единственная подключённая группа, как было до 2026-12-03.
 */
export function groupOfChar(c) {
  if (c?.space != null) return c.space;
  const here0 = chars.spaceHere();
  if (here0 != null && isBound(here0)) return here0;
  const gs = all();
  return gs.length === 1 ? gs[0].chatId : null;
}

// ── кнопки под выложенным (просьба владельца 2026-12-02) ──────────────────

/** Под рилсом во «Входящих видео»: новая замена — задача пойдёт прямо в этой теме. */
export const reelKb = (sid) => new InlineKeyboard().text(tr({ ru: 'Новая замена', en: 'New swap' }), `fresh:${sid}`);
/** Под листом образа в «Персонажах» — быстрые действия; удалить персонажа — только в пульте. */
export const lookKb = (charId, vid) => new InlineKeyboard()
  .text(tr({ ru: 'Фотостудия', en: 'Photo Studio' }), `lk:ph:${charId}:${vid}`).text(tr({ ru: 'Переодеть', en: 'Change outfit' }), `lk:wr:${charId}:${vid}`).row()
  .text(tr({ ru: 'Анимировать по рилсу', en: 'Animate from a reel' }), `lk:ar:${charId}:${vid}`).row()
  .text(tr({ ru: 'Анимировать по промпту', en: 'Animate from a prompt' }), `lk:ap:${charId}:${vid}`);

// Ответ — только на сообщение в той же теме (тему могли создать заново).
const replyIn = (rec, thread) => (rec?.ids?.length && rec.threadId === thread ? rec.ids[0] : null);
const replyParams = (id) => (id ? { reply_parameters: { message_id: id, allow_sending_without_reply: true } } : {});
// Файл на диске или остался в Telegram (уборка через час, src/core/cleanup.js) — уйдёт по file_id или вернётся оттуда.
const exists = (f) => !!f && available(f);
const fits = (f, limit = TG_UPLOAD_LIMIT) => exists(f) && (knownSize(f) || Infinity) <= limit;

/**
 * Выложить в группу chatId: она не подключена (личный чат) — null; ошибка — в журнал и null (strict — наверх: выкладка
 * старого считает их).
 */
async function safe(what, chatId, fn, strict) {
  try { return load(chatId) ? await inChatLang(chatId, () => fn(chatId)) : null; } catch (e) {
    if (strict) throw e;
    console.warn(`[group] не выложено (${what}):`, tgText(e));
    return null;
  }
}

// ── хэштеги ───────────────────────────────────────────────────────────────

/** «русая с бантиками» → «#русая_с_бантиками». Только цифры или пусто — без хэштега (Telegram их не считает тегом). */
export function hashtag(name) {
  const t = String(name || '').replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return t && !/^\d+$/.test(t) ? `#${t}` : '';
}
const tags = (names) => [...new Set([].concat(names).map(hashtag).filter(Boolean))].join(' ');
/** Имя персонажа из базы (его могли переименовать); нет в базе — запасное. */
const nameOf = (charId, fallback = '') => (charId && chars.get(charId)?.name) || fallback;
const lines = (...xs) => xs.filter(Boolean).join('\n');

// ── «Рилсы» ───────────────────────────────────────────────────────────────

// Рилс кладётся в тему сразу после скачивания, без разбора (этап И, 2026-12-07): под ним — данные источника (автор,
// длина, подпись автора, ссылка). Описание от модели и «В кадре» появляются после первой замены (refreshReelCaption).
// По рилсу что-то сохранили в «Готовые видео» — внизу «✅ Использовано» (2026-12-08, как у кадров «Входящих фото»).
// tail — строка в конце (кадр рилса «ждёт решения»: «результат ниже»; src/bot/frame.js).
const savedFrom = (s) => (s.results || []).some((r) => r.decision === 'saved' || r.hd?.decision === 'saved');
export function reelCaption(s, tail = '') {
  const src = s.reel.source?.url || s.srcUrl;
  const people = (s.analysis?.characters || []).map((c) => c.label).filter(Boolean);
  const about = s.analysis?.summary_short || s.reel.source?.caption || '';
  return lines(
    `🎞 <b>${tr({ ru: 'Рилс', en: 'Reel' })}</b>${s.reel.source?.author ? ` · ${esc(s.reel.source.author)}` : ''} · ${Math.round(s.reel.duration || 0)} ${tr({ ru: 'с', en: 's' })} · ${when(s.createdAt)}`,
    about ? esc(short(about, 400)) : '',
    people.length ? `👥 ${tr({ ru: 'В кадре', en: 'In the frame' })}: ${esc(short(people.join(', '), 200))}` : '',
    src ? `<a href="${esc(src)}">${tr({ ru: 'Источник', en: 'Source' })}</a>` : '',
    savedFrom(s) ? tr({ ru: '✅ Использовано', en: '✅ Used' }) : '',
    tail,
  );
}

/** Скачанный рилс — видео в «Рилсы» (один раз на рилс). */
export const publishReel = (api, s, { strict } = {}) => safe('рилс', s?.chatId, async (chatId) => {
  if (!s?.reel?.id) return null;
  const key = `reel:${s.reel.id}`;
  const done = postedOf(chatId, key);
  if (done) return done;
  const file = path.join(sessionDir('reel', s.id), 'ref.mp4');
  if (!fits(file)) return null;
  const { res, thread } = await sendTo(api, chatId, 'reels', (chatId, thread) => sendMedia(file, (x) => api.sendVideo(chatId, x,
    { ...HTML, caption: reelCaption(s), supports_streaming: true, message_thread_id: thread, reply_markup: reelKb(s.id) }), `reel-${s.id}.mp4`));
  return mark(chatId, key, { threadId: thread, ids: [res.message_id], sid: s.id, fu: fileUniques(res) });
}, strict);

/**
 * Рилс разобран (при первой замене): подпись под ним во «Входящих видео» дополняется описанием и людьми в кадре.
 * Рилса в теме нет или подпись уже такая — ничего.
 */
export const refreshReelCaption = (api, s) => safe('подпись рилса', s?.chatId, async (chatId) => {
  const rec = s?.reel?.id ? postedOf(chatId, `reel:${s.reel.id}`) : null;
  if (!rec?.ids?.length) return null;
  // В рилсе сейчас идёт замена (он — кадр задачи, src/bot/frame.js): подпись встанет сама, когда кадр освободится.
  if (s.frame && !s.frame.done && s.frame.msgId === rec.ids[0]) return rec;
  await api.editMessageCaption(chatId, rec.ids[0], { ...HTML, caption: reelCaption(s), reply_markup: reelKb(s.id) })
    .catch((e) => { if (!/not modified/i.test(e.description || e.message)) throw e; });
  return rec;
});

// ── «Готовые видео» ───────────────────────────────────────────────────────────────

/** Кто в видео, первая строка подписи, имя файла — у замены, анимации и (старых) видео по фото. */
function videoInfo(s, r) {
  if (s.kind === 'anim') {
    return {
      names: [nameOf(s.charId, s.charName)],
      line: lines(`🎞 <b>${tr({ ru: 'Анимация', en: 'Animation' })}</b> · ${esc(ANIM_TITLE[r.model] || r.model || 'Seedance')}${r.duration ? ` · ${r.duration} ${tr({ ru: 'с', en: 's' })}` : ''}`,
        s.variantTitle ? `${tr({ ru: 'Образ', en: 'Look' })}: ${esc(s.variantTitle)}` : ''),
      filename: (hd) => animViews.animFileName(s, r, hd),
    };
  }
  if (s.kind === 'photo') {
    return {
      names: [nameOf(s.charId, s.charName)],
      line: `🎞 <b>${tr({ ru: `Видео по фото №${r.imageN}`, en: `Video from photo #${r.imageN}` })}</b>${r.duration ? ` · ${r.duration} ${tr({ ru: 'с', en: 's' })}` : ''}`,
      filename: (hd) => fileName([s.charName, `видео по фото №${r.imageN}`, hd ? '1080p' : '']),
    };
  }
  const sw = r.swaps || [];
  return {
    names: sw.filter((w) => w.charId).map((w) => nameOf(w.charId, w.name)),
    line: lines(`🎬 <b>${tr({ ru: 'Замена', en: 'Swap' })}</b> · ${esc(MODELS[r.model]?.title || r.model || 'Seedance')}`, sw.length ? reelViews.swapLines(sw) : ''),
    filename: (hd) => reelViews.resultFileName(s, r, hd),
  };
}

// Замена в рилсе — в «Готовые видео» парой (владелец 2026-12-08: «в готовые присылать сразу и референс и готовое видео…
// и под готовым видео кнопка для перехода к тому референсу во входящих видео»): сначала рилс-референс, ответом на него —
// готовое с кнопкой-ссылкой на рилс во «Входящих видео». Референс выкладывается один раз на запись (refId): повтор
// «Сохранить» после сбоя второго референса не шлёт.
const isSwap = (s) => (s.kind || 'reel') === 'reel' && !!s.reel?.id;
const reelLinkOf = (chatId, s) => (s.reel?.id ? linkTo(chatId, postedOf(chatId, `reel:${s.reel.id}`)) : null);
/** Кнопка под готовым в «Готовых видео»: к рилсу-референсу во «Входящих видео». */
const toReelKb = (link) => (link ? new InlineKeyboard().url(tr({ ru: 'К рилсу во «Входящих видео»', en: 'To the reel in “Inbox Videos”' }), link) : undefined);

/** Рилс-референс замены — видео в тему thread (с диска или по file_id из Telegram). null — его нет. */
async function sendReference(api, chatId, thread, s) {
  const src = s.reel.source?.url || s.srcUrl;
  const caption = lines(
    `🎞 <b>${tr({ ru: 'Референс', en: 'Reference' })}</b>${s.reel.source?.author ? ` · ${esc(s.reel.source.author)}` : ''} · ${Math.round(s.reel.duration || 0)} ${tr({ ru: 'с', en: 's' })}`,
    src ? `<a href="${esc(src)}">${tr({ ru: 'Источник', en: 'Source' })}</a>` : '',
  );
  const opts = { ...HTML, caption, supports_streaming: true, message_thread_id: thread, disable_notification: true };
  const file = path.join(sessionDir('reel', s.id), 'ref.mp4');
  if (fits(file)) return sendMedia(file, (x) => api.sendVideo(chatId, x, opts), `reel-${s.id}.mp4`);
  return s.frame?.fileId ? api.sendVideo(chatId, s.frame.fileId, opts) : null;
}

/**
 * Выложить готовое под ключом key в «Готовые видео»: у замены — сначала референс (один раз), потом send(chatId, thread,
 * replyTo) ответом на него. Запись: ids = [готовое, референс].
 */
async function postWithRef(api, chatId, key, s, send) {
  let ref = isSwap(s) ? postedOf(chatId, key) : null;
  if (isSwap(s) && !ref?.refId) {
    try {
      const { res, thread } = await sendTo(api, chatId, 'video', (cid, th) => sendReference(api, cid, th, s));
      if (res) ref = mark(chatId, key, { threadId: thread, refId: res.message_id, refFu: fileUniques(res) });
    } catch (e) { console.warn('[group] референс не выложен:', tgText(e)); }
  }
  const { res, thread } = await sendTo(api, chatId, 'video', (cid, th) => send(cid, th, ref?.refId && ref.threadId === th ? ref.refId : null));
  const refId = ref?.refId && ref.threadId === thread ? ref.refId : null;
  return mark(chatId, key, { threadId: thread, ids: [res.message_id, ...(refId ? [refId] : [])], fu: [...fileUniques(res), ...(refId ? ref.refFu || [] : [])] });
}

/** Готовое видео (замена, анимация) — файлом в «Готовые видео»; у замены — с рилсом-референсом и кнопкой к рилсу. */
export const publishVideo = (api, s, r, { strict } = {}) => safe('видео', s?.chatId, async (chatId) => {
  const key = `video:${s.id}:${r.n}`;
  const done = postedOf(chatId, key);
  if (done?.ids?.length) return done;
  if (!exists(r?.file)) return null;
  const v = videoInfo(s, r);
  const kb = isSwap(s) ? toReelKb(reelLinkOf(chatId, s)) : undefined;
  // Сколько стоила генерация (владелец 2026-12-04) — и здесь, в чистой копии, а не только в задаче.
  const caption = lines(tags(v.names), v.line, costLine(r.usd), r.at ? `<i>${when(r.at)}</i>` : '');
  return postWithRef(api, chatId, key, s, (chatId, thread, replyTo) => (fits(r.file)
    ? sendFile(api, chatId, r.file, { filename: v.filename(false), caption, kb, replyTo, extra: { message_thread_id: thread } })
    : api.sendMessage(chatId, `${caption}\n\n<i>${tr({ ru: 'Файл больше 50 МБ — Telegram его не примет; ссылка на сутки была в сообщении с результатом', en: 'The file is over 50 MB — Telegram will not take it; a 1-day link was in the result message' })}: ${esc(path.basename(r.file))}</i>`,
      { ...HTML, message_thread_id: thread, reply_markup: kb, ...replyParams(replyTo) })));
}, strict);

/**
 * 1080p — файлом в «Готовые видео»: ответом на своё видео, если оно выложено; иначе (1080p из рилса — сразу, без 480p,
 * владелец 2026-12-08) — как готовое: с рилсом-референсом и кнопкой к рилсу.
 */
export const publishHd = (api, s, r, { strict } = {}) => safe('1080p', s?.chatId, async (chatId) => {
  const key = `hd:${s.id}:${r.n}`;
  const done = postedOf(chatId, key);
  if (done?.ids?.length) return done;
  if (!fits(r?.hd?.file)) return null;
  const v = videoInfo(s, r);
  const to = postedOf(chatId, `video:${s.id}:${r.n}`);
  const total = Number.isFinite(r.usd) && Number.isFinite(r.hd.usd) ? costLine(r.usd + r.hd.usd, null, tr({ ru: 'Всего с видео', en: 'Total with the video' })) : '';
  if (to?.ids?.length) {
    const { res, thread } = await sendTo(api, chatId, 'video', (chatId, thread) => sendFile(api, chatId, r.hd.file, {
      filename: v.filename(true),
      caption: lines(tags(v.names), '📺 <b>1080p</b>', replyIn(to, thread) ? '' : v.line, costLine(r.hd.usd, null, tr({ ru: 'Стоимость 1080p', en: '1080p cost' })), total),
      replyTo: replyIn(to, thread), extra: { message_thread_id: thread },
    }));
    return mark(chatId, key, { threadId: thread, ids: [res.message_id], fu: fileUniques(res) });
  }
  const kb = isSwap(s) ? toReelKb(reelLinkOf(chatId, s)) : undefined;
  const caption = lines(tags(v.names), `${v.line.split('\n')[0]} · 📺 <b>1080p</b>`, v.line.split('\n').slice(1).join('\n'), total || costLine(r.hd.usd, null, tr({ ru: 'Стоимость 1080p', en: '1080p cost' })),
    r.hd.at ? `<i>${when(r.hd.at)}</i>` : '');
  return postWithRef(api, chatId, key, s, (chatId, thread, replyTo) => sendFile(api, chatId, r.hd.file, {
    filename: v.filename(true), caption, kb, replyTo, extra: { message_thread_id: thread },
  }));
}, strict);

// ── «Готовые фото» ──────────────────────────────────────────────────────────

const photoModel = (img) => (img.model === 'seedream' ? 'Seedream 5.5' : 'Nano Banana 2');
/** Картинка для альбома: сам файл, если Telegram возьмёт его фото (до 10 МБ), иначе уменьшенная копия. */
const albumFile = (img) => (fits(img.file, PHOTO_LIMIT) ? img.file : img.preview);
const refFileOf = (s) => (s.refKey ? path.join(sessionDir('photo', s.id), path.basename(s.refKey)) : null);

/**
 * Фото фотосессии — в «Готовые фото»: референс + фото одним сообщением (альбом), правка — исходное + новое ответом на
 * исходную пару; без референса — одним фото. Ответом — оригинал файлом. Если пара уже выложена, а оригинал не дошёл,
 * повтор досылает только оригинал.
 */
export const publishPhoto = (api, s, img, { strict } = {}) => safe('фото', s?.chatId, async (chatId) => {
  const key = `photo:${s.id}:${img.n}`;
  let rec = postedOf(chatId, key);
  if (rec?.file) return rec;
  if (!exists(img?.file)) return null;
  if (!rec) {
    const src = img.edit ? (s.images || []).find((x) => x.n === img.edit.of) : null;
    const srcRec = src ? postedOf(chatId, `photo:${s.id}:${src.n}`) : null;
    const first = src ? (exists(src.file) ? albumFile(src) : null) : (exists(refFileOf(s)) ? refFileOf(s) : null);
    const look = chars.variant(s.charId, s.vid)?.variant?.title;
    const caption = lines(
      s.uploaded ? '' : tags([nameOf(s.charId, s.charName)]), // своё фото на правке — без хэштега персонажа
      img.edit
        ? `✏️ <b>${tr({ ru: `Правка фото №${img.edit.of} → №${img.n}`, en: `Photo edit #${img.edit.of} → #${img.n}` })}</b>\n${tr({ ru: '«', en: '“' })}${esc(short(img.edit.text, 300))}${tr({ ru: '»', en: '”' })}`
        : `📸 <b>${tr({ ru: `Фото №${img.n}`, en: `Photo #${img.n}` })}</b> · ${tr({ ru: `одежда ${img.mode === 'ref' ? 'как на референсе' : 'персонажа'}`, en: `outfit ${img.mode === 'ref' ? 'as in the reference' : 'of the character'}` })}`,
      `${photoModel(img)}${look ? ` · ${tr({ ru: `образ «${esc(look)}»`, en: `look “${esc(look)}”` })}` : ''}`,
      `<i>${first ? `${img.edit ? tr({ ru: 'Было → стало', en: 'Before → after' }) : tr({ ru: 'Референс → результат', en: 'Reference → result' })}. ` : ''}${tr({ ru: 'Оригинал — файлом ниже.', en: 'The original is a file below.' })}</i>`,
    );
    const { res, thread } = await sendTo(api, chatId, 'photo', (chatId, thread) => {
      const opts = { message_thread_id: thread, ...replyParams(replyIn(srcRec, thread)) };
      return first
        ? sendAlbum([{ type: 'photo', file: first, options: { caption, parse_mode: 'HTML' } }, { type: 'photo', file: albumFile(img) }],
          (media) => api.sendMediaGroup(chatId, media, opts))
        : sendMedia(albumFile(img), (x) => api.sendPhoto(chatId, x, { ...HTML, caption, ...opts }));
    });
    rec = mark(chatId, key, { threadId: thread, ids: [].concat(res).map((m) => m.message_id), fu: fileUniques(res) });
  }
  // Оригинал — файлом, ответом на пару: в альбоме Telegram фото пережимает (решение владельца 2026-12-01).
  const { res: doc } = await sendTo(api, chatId, 'photo', (chatId, thread) => sendFile(api, chatId, img.file, {
    filename: fileName([s.charName, `фото №${img.n}`], path.extname(img.file) || '.png'),
    replyTo: replyIn(rec, thread), extra: { message_thread_id: thread },
  }));
  return mark(chatId, key, { file: doc.message_id, fu: [...(rec.fu || []), ...fileUniques(doc)] });
}, strict);

// ── «Входящие фото» (посты — владелец 2026-12-04; по одному кадру и свои фото — 2026-12-07, этап К) ──
// Пост Instagram по ссылке: каждый кадр — своим сообщением, по порядку; в подписи «2 из 5» (видно, что кадры одного
// поста), у первого — текст автора (свёрнут), у каждого — ссылка на пост. Под фото — «Взять одежду» и «Фотостудия»
// (дальше — выбор персонажа), под видео карусели — «Во «Входящие видео»» (там по нему делают замену). До 2026-12-07
// пост шёл альбомом без кнопок (Telegram не ставит их под альбом) — так он и остался в личном чате (sendPostAlbum).
// Сюда же ложатся фото, которые прислали сами (не из Instagram): копия каждого с теми же кнопками (publishInboxPhotos).

/** Пауза между кадрами одного поста: Telegram даёт группе около 20 сообщений в минуту. Проверки ставят 0. */
export const postTiming = { gapMs: 400 };
const gap = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : null);

/** Кнопки под фото во «Входящих фото»: фото берётся из самого сообщения (src/sections/inbox/handlers.js). */
export const inboxPhotoKb = () => new InlineKeyboard()
  .text(tr({ ru: 'Взять одежду', en: 'Take the outfit' }), 'ip:dr').text(tr({ ru: 'Фотостудия', en: 'Photo Studio' }), 'ip:ph');
/** Кнопка под видео карусели: положить его во «Входящие видео» (как рилс). */
export const postVideoKb = (sid, n) => new InlineKeyboard().text(tr({ ru: 'Во «Входящие видео»', en: 'To “Inbox Videos”' }), `ipv:${sid}:${n}`);

/** Кадр поста влезает в Telegram: фото — до 10 МБ, видео — до 50 МБ. */
export const fitsPost = (x) => fits(x.file, x.type === 'video' ? TG_UPLOAD_LIMIT : PHOTO_LIMIT);

/** Подпись кадра №i (с нуля) из total: «Пост · @автор · 2 из 5», у первого — текст автора, у каждого — ссылка. */
function postItemCaption(s, i, total) {
  const p = s.post;
  const head = `📱 <b>${tr({ ru: 'Пост', en: 'Post' })}</b>${p.author ? ` · @${esc(p.author)}` : ''}${total > 1 ? ` · ${tr({ ru: `${i + 1} из ${total}`, en: `${i + 1} of ${total}` })}` : ''}`;
  const text = i === 0 && p.caption ? `<blockquote expandable>${esc(short(p.caption, 850))}</blockquote>` : '';
  return lines(head, text, `<a href="${esc(p.url)}">${tr({ ru: 'Пост в Instagram', en: 'Post on Instagram' })}</a>`);
}

function postCaption(s) {
  const p = s.post;
  const items = p.items.filter(fitsPost);
  const photos = items.filter((x) => x.type === 'photo').length;
  const videos = items.length - photos;
  const what = [photos && `${photos} ${tr({ ru: 'фото', en: photos === 1 ? 'photo' : 'photos' })}`, videos && `${videos} ${tr({ ru: 'видео', en: videos === 1 ? 'video' : 'videos' })}`].filter(Boolean).join(tr({ ru: ' и ', en: ' and ' }));
  const head = `📱 <b>${tr({ ru: 'Пост', en: 'Post' })}</b>${p.author ? ` · @${esc(p.author)}` : ''}${what ? ` · ${what}` : ''}`;
  const text = p.caption ? `<blockquote expandable>${esc(short(p.caption, 850))}</blockquote>` : '';
  return lines(head, text, `<a href="${esc(p.url)}">${tr({ ru: 'Пост в Instagram', en: 'Post on Instagram' })}</a>`);
}

/**
 * Альбом(ы) поста в чат to (тема thread или без неё — личный чат). Возвращает все сообщения по порядку.
 */
export async function sendPostAlbum(api, to, thread, s) {
  const items = s.post.items.filter(fitsPost);
  const caption = postCaption(s);
  const sent = [];
  for (let i = 0; i < items.length; i += 10) {
    const chunk = items.slice(i, i + 10);
    const first = i === 0;
    const extra = { ...(thread ? { message_thread_id: thread } : {}), ...(first ? {} : replyParams(sent[0]?.message_id)) };
    if (chunk.length === 1) {
      const x = chunk[0];
      const opts = { ...extra, ...(first ? { caption, parse_mode: 'HTML' } : {}) };
      sent.push(await sendMedia(x.file, (m) => (x.type === 'video'
        ? api.sendVideo(to, m, { ...opts, supports_streaming: true }) : api.sendPhoto(to, m, opts))));
    } else {
      const msgs = await sendAlbum(chunk.map((x, k) => ({
        type: x.type, file: x.file,
        options: { ...(first && k === 0 ? { caption, parse_mode: 'HTML' } : {}), ...(x.type === 'video' ? { supports_streaming: true } : {}) },
      })), (media) => api.sendMediaGroup(to, media, extra));
      sent.push(...msgs);
    }
  }
  return sent;
}

/**
 * Пост — во «Входящие фото» группы, по одному кадру. Уже выложен — запись. Запись: ids всех кадров по порядку,
 * отпечатки (пересланный кадр узнаётся). Кадр не дошёл — запись помнит, сколько уже лежит (partial): повтор по той же
 * ссылке досылает остальные, а не кладёт пост второй раз.
 */
export const publishPost = (api, s, { strict } = {}) => safe('пост', s?.chatId, async (chatId) => {
  const key = `post:${s.post.id}`;
  let rec = postedOf(chatId, key);
  if (rec && !rec.partial) return rec;
  const items = s.post.items.filter(fitsPost);
  if (!items.length) return null;
  for (let i = rec?.ids?.length || 0; i < items.length; i++) {
    const x = items[i];
    if (i) await gap(postTiming.gapMs);
    const { res, thread } = await sendTo(api, chatId, 'posts', (to, t) => {
      const opts = { ...HTML, caption: postItemCaption(s, i, items.length), message_thread_id: t };
      return sendMedia(x.file, (m) => (x.type === 'video'
        ? api.sendVideo(to, m, { ...opts, supports_streaming: true, reply_markup: postVideoKb(s.id, x.n) })
        : api.sendPhoto(to, m, { ...opts, reply_markup: inboxPhotoKb() })));
    });
    rec = mark(chatId, key, {
      threadId: thread, ids: [...(rec?.ids || []), res.message_id], fu: [...(rec?.fu || []), ...fileUniques(res)], sid: s.id,
      partial: i < items.length - 1,
    });
  }
  return rec;
}, strict);

/**
 * Фото, которые прислали в группу сами (не из Instagram), — во «Входящие фото»: копия каждого своим сообщением (тот же
 * файл Telegram: качество и «фото / файлом» остаются как прислали), подпись «Фото · 2 из 3», кнопки под каждым.
 * msgs — [{ id, fu }] по порядку; caption — подпись, с которой прислали (у первого). Запись inph:<первая копия>:
 * ids, отпечатки. Копия не дошла — то, что уже лежит, записано, ошибка — наверх (strict) или null.
 */
export const publishInboxPhotos = (api, chatId, msgs, caption = '', { strict } = {}) => safe('фото во входящие', chatId, async () => {
  const total = msgs.length;
  const at = when(new Date().toISOString());
  const ids = [];
  let threadId = null;
  const record = () => (ids.length ? mark(chatId, `inph:${ids[0]}`, { threadId, ids: [...ids], fu: msgs.slice(0, ids.length).flatMap((m) => m.fu || []) }) : null);
  try {
    for (const [i, m] of msgs.entries()) {
      if (i) await gap(postTiming.gapMs);
      const head = `🖼 <b>${tr({ ru: 'Фото', en: 'Photo' })}</b> · ${at}${total > 1 ? ` · ${tr({ ru: `${i + 1} из ${total}`, en: `${i + 1} of ${total}` })}` : ''}`;
      const text = i === 0 && String(caption || '').trim() ? `<blockquote expandable>${esc(short(caption, 850))}</blockquote>` : '';
      const { res, thread } = await sendTo(api, chatId, 'posts', (to, t) => api.copyMessage(to, chatId, m.id,
        { ...HTML, caption: lines(head, text), message_thread_id: t, reply_markup: inboxPhotoKb() }));
      ids.push(res.message_id);
      threadId = thread;
    }
  } catch (e) {
    record();
    throw e;
  }
  return record();
}, strict);

// ── «Персонажи»: у каждого персонажа одно сообщение (владелец 2026-12-04) ──
//
// В теме «Персонажи» у персонажа СВОЁ сообщение-меню: лист образа (портреты + в рост), ◀ n/N ▶ — листание его образов
// (первый кадр — первый образ), под ним быстрые действия показанного образа. Листание меняет это же сообщение.
// Запись выложенного: posted['char:<id>'] = { threadId, ids: [сообщение], vid — показанный образ, fu — отпечатки всех
// картинок, что в нём были (пересланное узнаётся), looks — какой образ у какого отпечатка }.
// С 2026-12-05 (владелец) бот в тему ничего не пишет: новые персонажи и образы — только в пульте → «Персонажи».
// Старые сообщения остаются: ◀ ▶ под ними правят их на месте (showCharLook), удалённый персонаж своё убирает
// (unpublishChar). Выкладка (publishChar) и сведение прежних листов (migrateCharPosts) убраны.

const charKey = (id) => `char:${id}`;
const aliveLooks = (c) => (c?.variants || []).filter((v) => !v.deleted);
const lookFu = (msg, vid) => Object.fromEntries(fileUniques(msg).map((u) => [u, vid]));

/** Подпись и кнопки сообщения персонажа, показан образ vid (нет такого — первый). */
export function charMenu(c, vid) {
  const looks = aliveLooks(c);
  const k = Math.max(0, looks.findIndex((v) => v.vid === vid));
  const v = looks[k];
  const m = looks.length;
  const kb = new InlineKeyboard();
  if (m > 1) kb.text('◀', `cl:${c.id}:${looks[(k - 1 + m) % m].vid}`).text(`${k + 1} / ${m}`, 'noop').text('▶', `cl:${c.id}:${looks[(k + 1) % m].vid}`).row();
  kb.text(tr({ ru: 'Фотостудия', en: 'Photo Studio' }), `lk:ph:${c.id}:${v.vid}`).text(tr({ ru: 'Переодеть', en: 'Change outfit' }), `lk:wr:${c.id}:${v.vid}`).row()
    .text(tr({ ru: 'Анимировать по рилсу', en: 'Animate from a reel' }), `lk:ar:${c.id}:${v.vid}`).row()
    .text(tr({ ru: 'Анимировать по промпту', en: 'Animate from a prompt' }), `lk:ap:${c.id}:${v.vid}`);
  const caption = lines(tags([c.name]), `👤 <b>${esc(c.name)}</b> · ${esc(v.title || '')}`, m > 1 ? `<i>${tr({ ru: `образ ${k + 1} из ${m}`, en: `look ${k + 1} of ${m}` })}</i>` : '');
  return { v, caption, kb };
}

/** Новая картинка в сообщении персонажа: отпечатки — к записи (пересланное узнаётся по любой показанной картинке). */
function markShown(chatId, c, vid, msg, extra = {}) {
  const rec = postedOf(chatId, charKey(c.id)) || {};
  return mark(chatId, charKey(c.id), { ...extra, vid, fu: [...new Set([...(rec.fu || []), ...fileUniques(msg)])], looks: { ...(rec.looks || {}), ...lookFu(msg, vid) } });
}

/** ◀ ▶ под сообщением персонажа: показать образ vid в этом же сообщении (msg — сообщение с кнопкой). */
export async function showCharLook(api, chatId, msg, c, vid) {
  const menu = charMenu(c, vid);
  const shown = await editMedia(api, chatId, msg.message_id, { type: 'photo', file: menu.v.preview, caption: menu.caption }, menu.kb);
  const rec = postedOf(chatId, charKey(c.id));
  if (shown && rec?.ids?.includes(msg.message_id)) markShown(chatId, c, menu.v.vid, shown);
  return shown;
}

/** Персонаж удалён (General): убрать его сообщение из «Персонажей» и запись о нём. */
export const unpublishChar = (api, c) => safe('персонаж', groupOfChar(c), async (chatId) => {
  const g = load(chatId);
  const rec = g.posted[charKey(c.id)];
  if (rec?.ids?.length) await api.deleteMessage(g.chatId, rec.ids[0]).catch((e) => console.warn('[group] сообщение персонажа не удалено:', tgText(e)));
  const posted = { ...g.posted };
  delete posted[charKey(c.id)];
  save({ ...load(chatId), posted });
  return true;
});

/** Персонаж (и показанный образ) по выложенному: запись char:… и отпечаток картинки. null — не персонаж. */
export function lookOfPosted(hit, uniques = []) {
  const [kind, a, b] = hit.key.split(':');
  if (kind === 'char') {
    const u = [].concat(uniques).find((x) => hit.rec.looks?.[x]);
    return { charId: a, vid: (u && hit.rec.looks[u]) || hit.rec.vid };
  }
  if (kind === 'look') return { charId: a, vid: b };
  if (kind === 'wardrobe') {
    const r = (store.load(a)?.results || []).find((x) => x.n === Number(b));
    return r?.vid ? { charId: store.load(a).charId, vid: r.vid } : null;
  }
  return null;
}
