// Сборка бота из разделов (src/sections/*/handlers.js) — без запуска: запускает src/bot/index.js,
// а scripts/free/flow-check.js прогоняет нажатия без Telegram.
// Пульт (решение владельца 2026-12-02) — «Персонажи» и «Настройки», баланс строкой; в группе он закреплён в General.
// «Новый рилс» и «Мои рилсы» убраны: ссылку или видео можно прислать в любой момент, рилсы лежат в теме «Рилсы».
// Экраны пульта (nav:…) сменяют друг друга в том же сообщении.
// Ссылка или видео в ЛЮБОЙ момент начинают новый рилс. Фото и текст попадают в «текущую» сессию — ту, что их ждёт;
// фото, которое никто не ждёт, — вопрос «Что сделать с фото?» (src/sections/inbox).
// Группа: задача идёт там, где её начали (General или тема бота), под готовым — «Сохранить» / «Отменить»,
// переписка разобранной задачи уезжает в «Корзину» (src/bot/tasks.js, src/core/place.js).
// Развёртывание (2026-12-03): /start@бот в General новой группы — бот создаёт свои темы и закрепляет в каждой
// подсказку (src/bot/group.js → deploy); /help в теме — подсказка этой темы.
// Кто пользуется ботом (решение владельца 2026-12-03): владелец (OWNER_ID) — везде, админы подключённой группы — в ней;
// «Настройки» и ключи — только владелец. У каждого админа своя «текущая задача» (src/core/place.js → placeKey).
// Групп сколько угодно (2026-12-03): подключить можно только группу, которую создал владелец бота; у каждой свои пульт,
// темы, персонажи и рилсы (src/bot/group.js, src/core/store.js → space).
//
// Платформу (PLATFORM=1, 2026-12-05: группы чужих людей по доступу, их ключи kie.ai, «Пользователи»)
// убрали 2026-12-12 (решение владельца: «бот полностью пользователя») — код в docs/archive/platform-2026-12-12. Группу,
// которую подключил на ней чужой человек, бот не обслуживает: для него она не подключена (src/bot/group.js → load).
//
// Кнопки: <действие>:<id сессии>[:<параметр>] — раздел находится по действию; сессия должна быть того раздела (kinds).
// Свои кнопки без сессии (rl:, lk:, set:, keep:, drop: …) разделы регистрируют сами (register).
import { Bot, InlineKeyboard } from 'grammy';
import { config, IS_STANDALONE } from '../core/config.js';
import { claimMiddleware } from './firstrun.js';
import * as store from '../core/store.js';
import * as chars from '../core/characters.js';
import { here, bindTask, asArchive, runIn, groupPlace } from '../core/place.js';
import { setBotUsername } from '../core/botname.js';
import { sequential, background } from '../core/queue.js';
import { tr, botLang, setLang, inChatLang } from '../core/i18n.js';
import { cred } from '../core/credits.js';
import { live } from './live.js';
import { show, textInPlace, balanceUsd, isOwner, TG_DOWNLOAD_LIMIT, HTML } from './helpers.js';
import * as ui from './ui.js';
import * as group from './group.js';
import * as frame from './frame.js';
import { topicHelp } from './topichelp.js';
import * as tasks from './tasks.js';
import reels, { urlIn, onVideo } from '../sections/reels/handlers.js';
import { startLink } from '../sections/posts/run.js';
import { what } from '../sections/reels/views.js';
import characters, { menuMyChars, menuAddChar, draftBySheet } from '../sections/characters/handlers.js';
import wardrobe from '../sections/wardrobe/handlers.js';
import photo, { startUploadEdit } from '../sections/photo/handlers.js';
import anim, { onStudioText } from '../sections/anim/handlers.js';
import hd from '../sections/hd/handlers.js';
import inbox, { askAboutPhotos, savePhotos } from '../sections/inbox/handlers.js';
import frames from '../sections/inbox/frames.js';
import { waitingLook, takeLook, lookIntoReel } from '../sections/characters/lookreel.js';
import settingsSection, { menuSettings, settingsScreen, keysScreen, modelsScreen, langScreen, onKeyText } from '../sections/settings/handlers.js';
import setup, { onText as onSetupText, begin as beginSetup, needed as setupNeeded, askKieAfterDeploy } from '../sections/setup/handlers.js';

export const SECTIONS = [reels, characters, wardrobe, photo, anim, hd, inbox, frames, settingsSection, setup];

// /balance: баланс kie.ai бота (ключ владельца) — в кредитах.
async function menuBalance(ctx) {
  const b = await balanceUsd();
  return ctx.reply(b == null
    ? tr({ ru: 'Не удалось узнать баланс kie.ai.', en: 'Could not get the kie.ai balance.' })
    : tr({ ru: `💰 Баланс kie.ai: ${cred(b)}`, en: `💰 kie.ai balance: ${cred(b)}` }));
}
const helpScreen = () => ui.help();
const menuHelp = (ctx, where = null) => textInPlace(ctx.api, ctx.chat.id, where, helpScreen());

// m:<раздел>: кнопка под текстом — раздел на месте этого сообщения (where), под пультом группы — новым сообщением.
// settings — «Настройки» под сообщением «ни одна модель не смогла посмотреть видео» (reels/views.js).
const MENU_ACTIONS = { mychars: menuMyChars, addchar: menuAddChar, settings: menuSettings };

/** Пульт: «Персонажи», «Настройки», баланс kie.ai строкой (недавний — не старше минуты). */
async function rootView(inGroup = !!here()?.track) {
  return ui.root(await balanceUsd({ maxAgeMs: 60_000 }), inGroup);
}
const rootScreen = () => rootView();
// nav:<экран> — экраны пульта в том же сообщении.
// «Настройки» и их подменю (владелец 2026-12-04): ключи, модели, язык, помощь.
const NAV = { root: rootScreen, settings: settingsScreen, keys: keysScreen, models: modelsScreen, lang: langScreen, help: helpScreen };

const inBoundGroup = (chatId) => group.isBound(chatId);
// Алерт и ответ на /settings админу группы.
const OWNER_ONLY = () => tr({ ru: 'Настройки и ключи — только у владельца бота.', en: 'Settings and keys belong to the bot owner only.' });
// Всё входящее — в General (владелец 2026-12-04): уведомление в теме, откуда перенесли, живёт 30 секунд.
export const timing = { movedNoteMs: 30_000 };
const MOVED = () => tr({
  ru: '↪️ Перенёс в General: ссылки, фото и видео присылайте туда — здесь только готовое.',
  en: '↪️ Moved to General: send links, photos and videos there — this topic is for results only.',
});
// Шаги задач, которые ждут ответ (текст, фото, ссылку) там, где их начали: такое сообщение в теме не переносится.
const WAITS = {
  wardrobe: ['await_outfit', 'await_add', 'await_add_text'], photo: ['await_ref', 'await_edit'], anim: ['await_anim_prompt'],
  reel: ['edit_prompt', 'await_photo'], addchar: ['await_photo'], lookreel: ['await_reel'], inbox: ['await_mix'],
};
function waitingHere(chatId) {
  const s = store.current(chatId);
  if (!s) return false;
  if (s.kind === 'anim' && s.step === 'confirm_video' && Date.now() - (s.anim?.promptAt || 0) < 5000) return true; // продолжение длинного промпта
  return (WAITS[s.kind] || []).includes(s.step);
}

// GroupAnonymousBot: так Telegram подписывает сообщения админа, который пишет от имени группы.
const ANONYMOUS_ADMIN = 1087968824;
const ANONYMOUS_HINT = () => tr({
  ru: 'Вы пишете от имени группы — бот не видит, кто это. Выключите «Анонимность» в своих правах администратора (настройки группы → Администраторы → вы) и отправьте команду ещё раз.',
  en: 'You are posting as the group — the bot can\'t see who you are. Turn off “Remain anonymous” in your admin rights (group settings → Administrators → you) and send the command again.',
});

/** Полоска прогресса: ▓▓▓░░░░░░░ 30%. */
const progressBar = (done, total) => {
  const k = Math.round((done / total) * 10);
  return `${'▓'.repeat(k)}${'░'.repeat(10 - k)} ${Math.round((done / total) * 100)}%`;
};

/**
 * Развернуть или достроить бота в подключённой группе chatId — с прогрессом (владелец 2026-12-04). В личном чате
 * владельца бота — одно сообщение «шаг N из M», название шага, полоска и процент (живой статус: текст шага и «печатает…»),
 * в конце на его месте — итог (отчёт о развёртывании больше не пишется в группу). В General на это время — такое же
 * сообщение, развернулись — удаляется: там остаются пульт и подсказки. Личный чат недоступен (владелец не открывал
 * бота) — итог в General, как раньше. pult — последним шагом прислать закреплённый пульт (/start).
 */
export function deployWithProgress(api, chatId, opts = {}) {
  // Одно развёртывание на группу (2026-12-07: оно идёт в фоне, и второй /start пришёл бы поверх первого): пока идёт —
  // повторный вызов получает его же; нужен пульт, а идущее — без него (смена языка) — ещё один проход следом.
  const id = Number(chatId);
  const cur = deploying.get(id);
  if (cur) {
    // Развёртывание уже идёт (его статус — в группе): повторную команду просто убрать.
    if (opts.commandId) api.deleteMessage(chatId, opts.commandId).catch(() => {});
    return !opts.pult || cur.pult ? cur.promise : cur.promise.then(() => deployWithProgress(api, chatId, { ...opts, commandId: null }));
  }
  // В месте группы (развёртывание зовут и из личного чата — смена языка): пульт и кнопки — как в группе; язык — один
  // на всё развёртывание.
  const promise = runIn(groupPlace(chatId), () => inChatLang(chatId, () => deployIn(api, chatId, opts)))
    .finally(() => deploying.delete(id));
  deploying.set(id, { promise, pult: !!opts.pult });
  return promise;
}
const deploying = new Map(); // группа → { promise, pult }: развёртывание, которое сейчас идёт
async function deployIn(api, chatId, { pult = false, commandId = null } = {}) {
  const title = group.load(chatId)?.title || '';
  const steps = [
    tr({ ru: 'проверяю права и темы', en: 'checking rights and topics' }),
    ...group.DEPLOY.map((k) => tr({ ru: `тема «${group.TOPICS[k].name}»`, en: `topic “${group.TOPICS[k].name}”` })),
    tr({ ru: 'подсказки в темах', en: 'guides in the topics' }), // второй проход: после выдержки (src/bot/group.js, timing)
    ...(pult ? [tr({ ru: 'пульт в General', en: 'control panel in General' })] : []),
  ];
  const n = steps.length;
  const head = tr({ ru: `⚙️ <b>Разворачиваю бота</b>${title ? ` · «${ui.esc(title)}»` : ''}`, en: `⚙️ <b>Setting up the bot</b>${title ? ` · “${ui.esc(title)}”` : ''}` });
  const text = (i) => `${head}\n${tr({ ru: `Шаг ${i + 1} из ${n}`, en: `Step ${i + 1} of ${n}` })} · ${steps[i]}\n${progressBar(i, n)}`;
  const owner = Number(config.ownerId); // итог — владельцу бота
  const send = (to) => asArchive(() => api.sendMessage(to, text(0), { ...HTML, link_preview_options: { is_disabled: true } }))
    .then((m) => m.message_id, () => null);
  // Сначала статус в группе, потом уборка команды /start, потом личный чат (владелец 2026-12-06: раньше команда
  // пропадала, а первым появлялось сообщение в личном чате — в группе секунду-другую не было видно ничего).
  const gm = await send(chatId);
  if (commandId) await api.deleteMessage(chatId, commandId).catch(() => {});
  const dm = owner ? await send(owner) : null;
  // В личном чате шаги сменяются сразу; в группе статус правится редко (timing.slowMs в src/bot/live.js): развёртывание само
  // пишет в группу много (темы, подсказки, закрепы), а Telegram даёт боту около 20 сообщений и правок в минуту на
  // группу — частые правки статуса съедали этот запас, и создание тем упиралось в «подождите» (2026-12-06).
  const step = (i) => {
    if (dm) live(api, owner, dm, text(i));
    if (gm) live(api, chatId, gm, text(i), { slow: true });
  };
  step(0);
  let final = null;
  let keepInGroupMs = 0;
  let ok = false;
  try {
    const why = await group.problemOf(api, chatId);
    if (why) { final = `⚠️ ${ui.esc(why)}`; keepInGroupMs = 3 * 60_000; } else {
      const r = await group.deploy(api, chatId, { onStep: (i) => step(1 + i) });
      ok = true;
      final = group.deployText(r, chatId) || tr({ ru: `✅ Проверил${title ? ` «${ui.esc(title)}»` : ''}: темы и подсказки на месте.`, en: `✅ Checked${title ? ` “${ui.esc(title)}”` : ''}: topics and guides are in place.` });
      keepInGroupMs = r.first ? 0 : 60_000;
    }
  } catch (e) {
    console.warn('[group] развёртывание:', e.description || e.message);
    final = `⚠️ ${ui.esc(e.description || e.message)}`;
    keepInGroupMs = 3 * 60_000;
  }
  if (pult) {
    step(n - 1);
    await sendPult(api, chatId).catch((e) => console.warn('[pult]', e.description || e.message));
  }
  if (gm) await api.deleteMessage(chatId, gm).catch(() => {});
  if (dm) {
    await api.editMessageText(owner, dm, final, { ...HTML, link_preview_options: { is_disabled: true } })
      .catch((e) => console.warn('[group] итог развёртывания:', e.description || e.message));
    // Первый запуск (владелец 2026-12-12): группа готова, а ключа kie.ai нет — следом экран ключа.
    if (ok) await askKieAfterDeploy(api, owner).catch((e) => console.warn('[setup] экран ключа после развёртывания:', e.description || e.message));
    return undefined;
  }
  // В личный чат не дошло — итог в General (первое развёртывание остаётся, остальное исчезает само).
  const m = await asArchive(() => api.sendMessage(chatId, final, { ...HTML, link_preview_options: { is_disabled: true } })).catch(() => null);
  if (m && keepInGroupMs) setTimeout(() => { api.deleteMessage(chatId, m.message_id).catch(() => {}); }, keepInGroupMs).unref?.();
  return undefined;
}

/**
 * Пульт в General подключённой группы: новым сообщением, закрепить; старый пульт открепить и убрать, /start владельца —
 * тоже (General остаётся чистым). Отправляется в General, даже если /start написали в теме.
 * Пульт всегда текстом: экраны пульта (настройки) сменяются в нём, а карточка персонажей приходит отдельным сообщением
 * под ним (2026-12-02: пульт превращался в карточку-картинку, «В меню» убирало её — и закреплённого пульта не оставалось).
 */
// Всегда в месте группы: кнопки пульта — как в группе, кто бы и откуда ни позвал.
const sendPult = (api, chatId) => runIn(groupPlace(chatId), () => inChatLang(chatId, () => sendPultIn(api, chatId)));
async function sendPultIn(api, chatId) {
  const g = group.load(chatId);
  const v = await rootView(true);
  const m = await asArchive(() => api.sendMessage(g.chatId, v.text, { ...HTML, link_preview_options: { is_disabled: true }, reply_markup: v.kb }));
  await api.pinChatMessage(g.chatId, m.message_id, { disable_notification: true }).catch((e) => console.warn('[pult] не закреплён:', e.description || e.message));
  if (g.pultId) {
    await api.unpinChatMessage(g.chatId, g.pultId).catch(() => {});
    await api.deleteMessage(g.chatId, g.pultId).catch(() => {});
  }
  group.setPult(g.chatId, m.message_id);
  return m.message_id;
}
async function showPult(ctx) {
  const id = await sendPult(ctx.api, ctx.chat.id);
  if (ctx.message) await ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {});
  return id;
}

/**
 * Обновить закреплённый пульт группы на месте (2026-12-06): бот запустился после обновления — тот же пульт с нынешними
 * строками и кнопками. Пульта нет или он пропал — ничего (его вернёт /start). true — пульт сейчас верный.
 */
export const refreshPult = (api, chatId) => runIn(groupPlace(chatId), () => inChatLang(chatId, async () => {
  const g = group.load(chatId);
  if (!g?.pultId) return false;
  const v = await rootView(true);
  try {
    await api.editMessageText(g.chatId, g.pultId, v.text, { ...HTML, link_preview_options: { is_disabled: true }, reply_markup: v.kb });
    return true;
  } catch (e) {
    if (/not modified/i.test(e.description || e.message || '')) return true;
    console.warn('[pult] не обновлён:', e.description || e.message);
    return false;
  }
}));

/**
 * При запуске, в каждой подключённой группе: закреплённый пульт на месте? Закреплено не то сообщение (пульт удалили,
 * он стал картинкой у прежних версий) — новый пульт. Не получилось узнать — ничего не делаем. Последним закреплённым
 * может оказаться подсказка темы (2026-12-03: Telegram отдаёт самое новое закреплённое во всей группе) — тогда про пульт
 * не узнать, не трогаем.
 */
export async function ensurePult(api) {
  // В месте группы: пульт — как в группе. Группы чужих людей с прежней платформы в списке нет (src/bot/group.js).
  for (const g of group.all()) await runIn(groupPlace(g.chatId), () => ensurePultIn(api, g));
}
async function ensurePultIn(api, g) {
  try {
    const chat = await api.getChat(g.chatId);
    const pin = chat.pinned_message;
    // Пульт на месте — освежить его текст и кнопки (после обновления бота они могли поменяться).
    if (g.pultId && pin?.message_id === g.pultId && pin.text) { await refreshPult(api, g.chatId); return; }
    if (pin && Object.values(g.topics || {}).some((t) => t.pinId === pin.message_id)) return;
    await sendPult(api, g.chatId);
    console.log(`[pult] «${g.title}»: закреплённого пульта не было — прислал новый`);
  } catch (e) { console.warn('[pult] проверка:', e.description || e.message); }
}
const isPult = (ctx, m) => { const g = group.load(ctx.chat?.id); return !!g && !!m && m.message_id === g.pultId; };

/**
 * Корень бота: /start и кнопка «В меню». В группе — закреплённый пульт (showPult). В личном чате меню — только
 * инлайн-кнопками: нижняя клавиатура дублировала их, поэтому она убирается (remove_keyboard) — на /start всегда,
 * на «В меню» — если в этом чате ещё не убирали. where — сообщение, на место которого встаёт меню, или null.
 */
async function showRoot(ctx, isStart = false, where = null) {
  if (inBoundGroup(ctx.chat.id)) return showPult(ctx);
  if (isStart || !store.uiFlag(ctx.chat.id, 'keyboardRemoved')) {
    const m = await ctx.reply(isStart ? ui.welcome().text : '🏠', { ...HTML, reply_markup: { remove_keyboard: true } });
    // «🏠» нужен только чтобы убрать старую клавиатуру снизу — само сообщение сразу удаляем (владелец 2026-12-04).
    if (!isStart) await ctx.api.deleteMessage(ctx.chat.id, m.message_id).catch(() => {});
    store.uiFlag(ctx.chat.id, 'keyboardRemoved', true);
  }
  return textInPlace(ctx.api, ctx.chat.id, where, await rootScreen());
}
// Кнопка нажата под текстом — экран встанет на его место; под фото и видео (старые кнопки) — новым сообщением.
const textMsg = (ctx) => (ctx.callbackQuery?.message?.text ? ctx.callbackQuery.message : null);

/** Подсказка «вне задачи»: в группе исчезает через минуту вместе с сообщением владельца (пульт и так закреплён). */
const noWhere = (ctx, text) => tasks.tempReply(ctx, text, here()?.track ? HTML : { ...HTML, reply_markup: ui.root().kb });

/**
 * Переслали в чат сообщение, которое бот сам выкладывал в тему (узнаёт по файлу): рилс — «Новая замена», лист образа —
 * быстрые действия. null — не наше или действий нет (тогда обычный путь: фото — «Что сделать?»).
 */
function forwardOffer(hit, uniques = []) {
  const [kind] = hit.key.split(':');
  if (kind === 'reel') {
    const s = store.load(hit.rec.sid);
    if (!s?.reel) return null; // разобран рилс или нет — не важно: разбор начнёт «Новая замена» (этап И)
    return {
      text: tr({
        ru: `🎞 <b>Рилс</b> · ${ui.esc(ui.short(what(s), 160))}\nЧто сделать?`,
        en: `🎞 <b>Reel</b> · ${ui.esc(ui.short(what(s), 160))}\nWhat to do?`,
      }),
      kb: group.reelKb(s.id),
    };
  }
  // Сообщение персонажа (2026-12-04) — образ, который был на пересланной картинке; старые листы — их образ.
  const look = group.lookOfPosted(hit, uniques);
  const cv = look && chars.variant(look.charId, look.vid);
  if (!cv || cv.variant.deleted) return null;
  return {
    text: tr({
      ru: `👤 <b>${ui.esc(cv.character.name)}</b> · ${ui.esc(cv.variant.title)}\nЧто сделать?`,
      en: `👤 <b>${ui.esc(cv.character.name)}</b> · ${ui.esc(cv.variant.title)}\nWhat to do?`,
    }),
    kb: group.lookKb(look.charId, look.vid),
  };
}

/**
 * Собрать бота. before — перехватчики запросов к Telegram, которые должны стоять ближе к сети, чем перехватчик места
 * (проверочный прогон подставляет так выдуманный Telegram).
 */
export function createBot(token = config.telegramToken, { before = [] } = {}) {
  const bot = new Bot(token);
  for (const t of before) bot.api.config.use(t);
  bot.api.config.use(tasks.placeTransformer);
  // Поздний ответ на нажатие кнопки не срывает действие — один перехватчик на все обработчики (2026-12-06).
  bot.api.config.use(tasks.answerTransformer);
  // Чаты — одновременно, внутри чата — по порядку (src/core/queue.js; обновления принимает grammY runner).
  bot.use(sequential((ctx) => ctx.chat?.id ?? ctx.from?.id ?? null));
  // Ник бота — для ссылок на личный чат с ним (src/core/botname.js).
  bot.use((ctx, next) => { setBotUsername(ctx.me?.username); return next(); });

  // Отдельная программа у пользователя (раздел 12, этап 2): пока хозяина нет — хозяин тот, кто первым нажмёт «Старт»
  // (владелец 2026-12-12; src/bot/firstrun.js).
  if (IS_STANDALONE) bot.use(claimMiddleware());
  // Хозяин сделал бота админом в новой группе с темами — бот разворачивается сам, без /start (src/bot/group.js).
  group.setAutoDeploy((api, chatId) => deployWithProgress(api, chatId, { pult: true }));
  // Кто может пользоваться ботом (решение владельца 2026-12-03): владелец — везде; админы подключённой группы — только
  // в ней. Остальным — тишина (кнопка в группе — объяснение, чтобы не крутилась). Админ, который пишет «от имени
  // группы» (анонимно), — для бота никто: на /start@бот — подсказка выключить анонимность. Группа, которую подключил
  // на прежней платформе чужой человек, не подключена (src/bot/group.js → load): её админам — тишина.
  bot.use(async (ctx, next) => {
    if (isOwner(ctx)) return next();
    const chatId = ctx.chat?.id;
    if (ctx.from?.id === ANONYMOUS_ADMIN && group.isStartOf(ctx)) return ctx.reply(ANONYMOUS_HINT()).catch(() => {});
    if (!ctx.from || ctx.from.is_bot) return undefined;
    if (!group.isBound(chatId)) return undefined;
    if (!(await group.isAdmin(ctx.api, chatId, ctx.from.id))) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: tr({ ru: 'Бот слушается только админов группы.', en: 'The bot only listens to group admins.' }), show_alert: true }).catch(() => {});
      return undefined;
    }
    return next();
  });
  // Место (чат и тема) — на всю обработку; переписка задачи в группе записывается (src/bot/tasks.js).
  bot.use(tasks.placeMiddleware());
  // Группа с темами (src/bot/group.js): General и темы бота подключённой группы — как личный чат (задача идёт там,
  // где начали); темы, созданные не ботом, — не трогаем; другие группы — только развёртывание по /start@бот.
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') return group.onGroupUpdate(ctx, next);
    await next();
  });
  // «Настройки» и ключи — только владельцу: ключи — его деньги (админам группы — объяснение).
  bot.use(async (ctx, next) => {
    if (isOwner(ctx)) return next();
    if (/^(nav:(settings|keys|models|lang)|m:settings|set:|key:|su:|lang:)/.test(ctx.callbackQuery?.data || '')) {
      return ctx.answerCallbackQuery({ text: OWNER_ONLY(), show_alert: true });
    }
    if (/^\/(settings|setup)(@\w+)?(\s|$)/i.test(ctx.message?.text || '')) return tasks.tempReply(ctx, OWNER_ONLY());
    return next();
  });

  // ── всё входящее — в General (владелец 2026-12-04) ──
  // Сообщение в теме бота, которого там не ждёт задача этой темы, переносится в General и обрабатывается там, как
  // присланное туда: копия в General, оригинал из темы удаляется сразу, в теме — уведомление, через 30 секунд оно
  // исчезает. Задачи, начатые кнопками в теме («Переодеть», «Фотостудия», «Анимировать», «Новая замена», правка фото
  // ответом), ждут ответ там же — такие сообщения остаются в теме. Команды (/help, /start) — как были.
  const moving = new Map(); // альбом (media_group_id) → { msgs, timer }: переносится целиком, одним альбомом
  async function moveToGeneral(api, chatId, thread, msgs) {
    const sorted = [...msgs].sort((a, b) => a.message_id - b.message_id);
    const ids = sorted.map((x) => x.message_id);
    let copies;
    try { copies = await asArchive(() => api.copyMessages(chatId, chatId, ids)); } catch (e) {
      console.warn('[move] в General не перенесено:', e.description || e.message);
      return;
    }
    // Сначала уведомление в теме, потом уборка оригинала (владелец 2026-12-06: сообщение пропадало раньше объяснения).
    const note = await asArchive(() => api.sendMessage(chatId, MOVED(), { message_thread_id: thread })).catch(() => null);
    await api.deleteMessages(chatId, ids).catch((e) => console.warn('[move] из темы не удалено:', e.description || e.message));
    if (note) setTimeout(() => { api.deleteMessage(chatId, note.message_id).catch(() => {}); }, timing.movedNoteMs).unref?.();
    for (const [i, x] of sorted.entries()) {
      const copy = { ...x, message_id: copies?.[i]?.message_id ?? x.message_id };
      delete copy.is_topic_message; delete copy.message_thread_id; delete copy.reply_to_message;
      try { await bot.handleUpdate({ update_id: 0, message: copy }); } catch (e) { console.error('[move]', e); }
    }
  }
  bot.use(async (ctx, next) => {
    const m = ctx.message;
    if (!m?.is_topic_message || !inBoundGroup(ctx.chat.id) || /^\//.test(m.text || '')) return next();
    const topicKey = group.topicKeyOf(ctx.chat.id, m.message_thread_id);
    if (!topicKey || waitingHere(ctx.chat.id)) return next();
    // «Готовые фото» (владелец 2026-12-04; до 2026-12-07 — «Фотостудия»): своё фото сюда — это правка фото, его не переносим (src/sections/photo).
    if (topicKey === 'photo' && (m.photo || /^image\//.test(m.document?.mime_type || ''))) return next();
    // «Входящие фото» (этап К, 2026-12-07): фото, присланное прямо туда, остаётся там — копией с кнопками (savePhotos).
    if (topicKey === 'posts' && (m.photo || /^image\//.test(m.document?.mime_type || ''))) return next();
    if (!m.media_group_id) return moveToGeneral(ctx.api, ctx.chat.id, m.message_thread_id, [m]);
    let a = moving.get(m.media_group_id);
    if (!a) { a = { msgs: [] }; moving.set(m.media_group_id, a); }
    a.msgs.push(m);
    clearTimeout(a.timer);
    a.timer = setTimeout(() => { moving.delete(m.media_group_id); void moveToGeneral(ctx.api, ctx.chat.id, m.message_thread_id, a.msgs); }, 1200);
    return undefined;
  });

  // ── пульт и команды ──
  // Обёртки: grammy передаёт обработчику вторым аргументом next, а разделам второй аргумент — «где показать».
  // /start в подключённой группе: сначала развернуть (недостающие темы и подсказки), потом закреплённый пульт.
  // В личном чате, пока нет подключённой группы или ключа kie.ai, — мастер: группа, потом ключ (владелец 2026-12-12).
  bot.command('start', async (ctx) => {
    if (ctx.chat.type === 'private' && isOwner(ctx) && setupNeeded()) return beginSetup(ctx);
    // Группа: развернуть с прогрессом (итог — в личный чат владельца бота), последним шагом — пульт; /start — убрать.
    if (inBoundGroup(ctx.chat.id)) {
      // В фоне (2026-12-07): развёртывание — около 20 секунд, группа на это время не «замирает» (кнопки, ссылки).
      // Команду /start убирает само развёртывание — после того, как показало статус.
      const { api } = ctx;
      const chatId = ctx.chat.id;
      const commandId = ctx.message?.message_id ?? null;
      background('развёртывание', () => deployWithProgress(api, chatId, { pult: true, commandId }));
      return undefined;
    }
    return showRoot(ctx, true);
  });
  // /setup — мастер настройки заново. Ключи и хранилище — только в личном чате: в группе их увидели бы админы.
  bot.command('setup', (ctx) => (ctx.chat.type === 'private' ? beginSetup(ctx, 'kie')
    : tasks.tempReply(ctx, tr({ ru: 'Настройка ключей — в личном чате с ботом: /setup', en: 'Key setup is in the private chat with the bot: /setup' }))));
  // /help в теме бота — подсказка этой темы (исчезает через 3 минуты: она и так закреплена); в остальных местах — помощь.
  bot.command('help', (ctx) => {
    const key = inBoundGroup(ctx.chat.id) && ctx.message?.is_topic_message ? group.topicKeyOf(ctx.chat.id, ctx.message.message_thread_id) : null;
    if (key && topicHelp(key)) return tasks.tempReply(ctx, topicHelp(key), { ...HTML, link_preview_options: { is_disabled: true } }, 3 * 60_000);
    return menuHelp(ctx);
  });
  bot.command('balance', (ctx) => menuBalance(ctx));
  bot.command('settings', (ctx) => menuSettings(ctx));

  // ── пересланное из тем бота: предложить действия ──
  bot.on('message', async (ctx, next) => {
    const m = ctx.message;
    if (!m.forward_origin || !inBoundGroup(ctx.chat.id)) return next();
    const hit = group.postedByFile(ctx.chat.id, group.fileUniques(m));
    if (!hit) return next();
    // Образ ждёт рилс («Видеостудия»), переслали рилс из «Входящих видео» — сразу замена этим образом.
    const look = hit.key.startsWith('reel:') ? waitingLook(ctx.chat.id) : null;
    if (look && store.load(hit.rec.sid)?.reel) {
      await takeLook(ctx.api, look, hit.rec.sid);
      return lookIntoReel(ctx.api, ctx.chat.id, hit.rec.sid, look, null);
    }
    const offer = forwardOffer(hit, group.fileUniques(m));
    if (!offer) {
      // Кадр из «Входящих фото» (пост или своё фото, этап К): второй раз туда не кладём — кнопки уже под ним.
      if (hit.key.startsWith('post:') || hit.key.startsWith('inph:')) {
        const link = group.linkTo(ctx.chat.id, hit.rec);
        return tasks.tempReply(ctx, tr({
          ru: 'Это уже лежит во «Входящих фото» — кнопки под самим кадром.',
          en: 'This is already in “Inbox Photos” — the buttons are under the frame itself.',
        }), { ...HTML, ...(link ? { reply_markup: new InlineKeyboard().url(tr({ ru: 'Во Входящие фото', en: 'To Inbox Photos' }), link) } : {}) });
      }
      // Фото из «Готовых фото» — как любое фото: ляжет во «Входящие фото», там его можно взять в работу.
      if (hit.key.startsWith('photo:')) return next();
      return noWhere(ctx, tr({
        ru: 'Это уже сохранённое готовое. Для замены перешлите исходный рилс из темы «Входящие видео»; персонажи — в пульте → «Персонажи».',
        en: 'This is an already saved result. For a swap, forward the original reel from the “Inbox Videos” topic; characters are in the control panel → “Characters”.',
      }));
    }
    const sent = await ctx.reply(offer.text, { ...HTML, reply_markup: offer.kb });
    tasks.attachCompanions(sent.message_id, [m.message_id]); // начнут задачу — пересланное уйдёт с её перепиской
    // Ничего не нажали за час — пересланное и это предложение удаляются, не в «Корзину» (владелец 2026-12-04).
    // Задача по кнопке забирает их в свою переписку — тогда не трогаем (src/bot/tasks.js, finishTask, вид fwd).
    const f = store.create(ctx.chat.id, 'fwd', { step: 'offer' }, { current: false });
    tasks.addTrail(f.id, [m.message_id, sent.message_id]);
    return undefined;
  });

  // ── текст: ссылка — новый рилс; иначе — в текущую сессию ──
  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text.trim();
    if (await onSetupText(ctx, text)) return undefined; // ключ в мастере настройки
    const url = urlIn(text);
    if (url) return startLink(ctx, url); // ссылка на любом шаге: пост Instagram — во «Входящие фото», остальное — рилс
    if (await onKeyText(ctx, text)) return undefined; // ключ kie.ai / Google после кнопки «Ключ …» в настройках
    // Ответ текстом на портреты или фигуру черновика — пожелание к нему (владелец 2026-12-08), даже если «текущая»
    // задача чата уже другая.
    const draft = draftBySheet(ctx.chat.id, ctx.message.reply_to_message?.message_id);
    if (draft && await characters.onText(ctx, draft, text)) { bindTask(draft.id); return undefined; }
    const s = store.current(ctx.chat.id);
    // «Видеостудия» образа ждёт ответ: текст — промпт анимации (новая задача анимации, переписка — её).
    if (s?.kind === 'lookreel' && s.step === 'await_reel') return onStudioText(ctx, s, text);
    const kind = s?.kind || 'reel';
    for (const sec of SECTIONS) {
      if (s && sec.onText && (sec.textKinds || sec.kinds).includes(kind) && await sec.onText(ctx, s, text)) { bindTask(s.id); return undefined; }
    }
    return noWhere(ctx, here()?.track
      ? tr({ ru: 'Пришлите ссылку на рилс, видео или фото. Пульт закреплён вверху General.', en: 'Send a reel link, a video or a photo. The control panel is pinned at the top of General.' })
      : tr({ ru: 'Пришлите ссылку на рилс, видео или фото — или выберите раздел:', en: 'Send a reel link, a video or a photo — or choose a section:' }));
  });

  // ── видео файлом — всегда новый рилс ──
  bot.on('message:video', (ctx) => onVideo(ctx, ctx.message.video));

  // ── фото — в ту сессию, что его ждёт; никто не ждёт — «Что сделать с фото?» ──
  // Альбом (несколько фото одним сообщением) приходит отдельными сообщениями с общим media_group_id;
  // собираем их 1,5 с и обрабатываем вместе. Подпись бывает только у одного из фото.
  const albums = new Map();
  async function onPhotos(ctx, photos, caption, ids = []) {
    if (photos.some((p) => p.size > TG_DOWNLOAD_LIMIT)) return ctx.reply(tr({ ru: 'Фото больше 20 МБ — пришлите поменьше.', en: 'The photo is larger than 20 MB — please send a smaller one.' }));
    const s = store.current(ctx.chat.id);
    const kind = s?.kind || 'reel';
    const track = (sid) => { bindTask(sid); if (here()?.track) tasks.addTrail(sid, ids); };
    for (const sec of SECTIONS) {
      if (s && sec.onPhotos && (sec.photoKinds || sec.kinds).includes(kind) && await sec.onPhotos(ctx, s, photos, caption)) { track(s.id); return undefined; }
    }
    // Тема «Готовые фото» (владелец 2026-12-04): своё фото с подписью — правка этого фото (без подписи — спросить, что
    // исправить). Из альбома — первое фото.
    if (group.topicKeyOf(ctx.chat.id, here()?.threadId) === 'photo') {
      await startUploadEdit(ctx, photos[0], caption);
      if (here()?.sid) track(here().sid);
      return undefined;
    }
    // Подключённая группа (этап К, владелец 2026-12-07): фото без вопроса ложится во «Входящие фото», кнопки — под ним.
    // Личный чат (тем нет) — прежний вопрос «Что сделать с фото?».
    if (inBoundGroup(ctx.chat.id)) return savePhotos(ctx, photos, caption, ids);
    await askAboutPhotos(ctx, photos, caption, ids);
    if (here()?.sid) track(here().sid);
    return undefined;
  }
  function collectPhoto(ctx, fileId, size, fu = null) {
    const gid = ctx.message.media_group_id;
    const caption = ctx.message.caption || '';
    if (!gid) return onPhotos(ctx, [{ fileId, size, fu }], caption, [ctx.message.message_id]);
    let a = albums.get(gid);
    if (!a) { a = { ctx, photos: [], caption: '', ids: [] }; albums.set(gid, a); }
    a.photos.push({ fileId, size, fu });
    a.ids.push(ctx.message.message_id);
    if (caption) a.caption = caption;
    clearTimeout(a.timer);
    a.timer = setTimeout(() => { albums.delete(gid); onPhotos(a.ctx, a.photos, a.caption, a.ids).catch((e) => console.error('[album]', e)); }, 1500);
    return undefined;
  }
  bot.on('message:photo', (ctx) => { const p = ctx.message.photo.at(-1); return collectPhoto(ctx, p.file_id, p.file_size, p.file_unique_id); });
  bot.on('message:document', (ctx) => {
    const d = ctx.message.document;
    if (/^image\//.test(d.mime_type || '')) return collectPhoto(ctx, d.file_id, d.file_size, d.file_unique_id);
    if (/^video\//.test(d.mime_type || '')) return onVideo(ctx, d);
    return ctx.reply(tr({ ru: 'Не понял файл. Пришлите видео (рилс) или фото.', en: 'I did not understand that file. Send a video (reel) or a photo.' }));
  });

  // ── кнопки ──
  bot.callbackQuery('noop', (ctx) => ctx.answerCallbackQuery());
  // «В меню» («Закрыть» в группе): в группе пульт закреплён — под пультом его экраны встают на место (пульт
  // перестал быть текстом — новый закреплённый пульт), под остальным (карточка, вопрос) сообщение просто убирается;
  // готовое, которое ещё не разобрали, не убирается. В личном чате: под текстом и служебной карточкой (home:r) —
  // меню на месте, под готовыми видео и фото — новым сообщением.
  bot.callbackQuery(/^home(?::r)?$/, async (ctx) => {
    const m = ctx.callbackQuery.message;
    if (inBoundGroup(ctx.chat.id)) {
      if (isPult(ctx, m)) {
        await ctx.answerCallbackQuery();
        return m.text ? textInPlace(ctx.api, ctx.chat.id, m, await rootScreen()) : sendPult(ctx.api, ctx.chat.id);
      }
      const undecided = (m?.reply_markup?.inline_keyboard || []).flat().some((b) => /^keep:/.test(b.callback_data || ''));
      if (undecided) return ctx.answerCallbackQuery({ text: tr({ ru: 'Сначала «Сохранить» или «Отменить».', en: 'First “Save” or “Cancel”.' }), show_alert: true });
      await ctx.answerCallbackQuery();
      if (m && !group.isArchived(ctx.chat.id, m.message_id)) await ctx.api.deleteMessage(ctx.chat.id, m.message_id).catch(() => {});
      return undefined;
    }
    await ctx.answerCallbackQuery();
    return showRoot(ctx, false, m && (m.text || ctx.callbackQuery.data === 'home:r') ? m : null);
  });
  // Раздел пульта: под пультом группы — отдельным сообщением (пульт остаётся закреплённым текстом), под остальным
  // текстом — на его месте.
  bot.callbackQuery(/^m:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const where = textMsg(ctx);
    return MENU_ACTIONS[ctx.match[1]]?.(ctx, isPult(ctx, where) ? null : where);
  });
  bot.callbackQuery(/^nav:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const screen = NAV[ctx.match[1]];
    return screen ? show(ctx, await screen()) : undefined;
  });
  // «Настройки» → «Язык» (владелец 2026-12-04): сменить язык бота; поменялся — в каждой подключённой группе переименовать
  // темы и обновить подсказки (развёртывание с прогрессом — итог в личный чат владельца).
  bot.callbackQuery(/^lang:(ru|en)$/, async (ctx) => {
    const next = ctx.match[1];
    const before = botLang();
    setLang(next);
    await ctx.answerCallbackQuery({ text: next === 'en' ? 'Language: English' : 'Язык: русский' });
    await show(ctx, langScreen());
    if (before === next) return undefined;
    const { api } = ctx;
    const groups = group.all();
    // Группы — по одной, в фоне: личный чат на это время отвечает.
    background('язык: перестройка групп', async () => {
      for (const g of groups) await deployWithProgress(api, g.chatId).catch((e) => console.warn('[lang] группа', g.chatId, e.description || e.message));
    });
    return undefined;
  });
  // «Донат» (решение владельца 2026-12-04): отдельным сообщением, пульт не трогаем (он закреплён). «Закрыть» уберёт его.
  bot.callbackQuery('donate', async (ctx) => {
    await ctx.answerCallbackQuery();
    const v = ui.donation();
    return ctx.reply(v.text, { ...HTML, reply_markup: v.kb });
  });
  tasks.register(bot);
  for (const sec of SECTIONS) sec.register?.(bot);

  bot.callbackQuery(/^(\w+):([\w-]+)(?::(\w+))?$/, async (ctx) => {
    const [, action, sid, arg] = ctx.match;
    const msg = ctx.callbackQuery.message;
    const c = {
      ctx, action, sid, arg, msg, chatId: ctx.chat.id,
      ok: (text) => ctx.answerCallbackQuery(text ? { text } : undefined),
      alert: (text) => ctx.answerCallbackQuery({ text, show_alert: true }),
    };
    if (characters.isFree(action, sid)) return characters.free(c);

    if (!store.load(sid)) return c.alert(tr({ ru: 'Эта сессия не найдена', en: 'This session was not found' }));
    // Сессия живёт там, где с ней работали последним (личный чат, General или тема группы): туда идут её статусы и
    // готовое. Нажали кнопку сессии в другом месте — она переезжает сюда, и дальше бот пишет по ней (переписка).
    const s = group.adopt(sid);
    Object.assign(c, {
      s, kind: s.kind || 'reel',
      // show — под текстом на месте, под фото и видео новым сообщением (кнопки под готовыми видео и фото);
      // replace — на месте и под служебной карточкой (она убирается). Обе возвращают id сообщения с экраном.
      show: (v) => textInPlace(ctx.api, c.chatId, msg?.text ? msg : null, v),
      replace: (v) => textInPlace(ctx.api, c.chatId, msg || null, v),
    });
    const sec = SECTIONS.find((x) => x.actions?.[action]);
    if (!sec) return c.ok();
    if (!sec.kinds.includes(c.kind)) return sec.wrongKind ? sec.wrongKind(c) : c.ok();
    const stop = sec.guard?.(c);
    if (stop) return stop;
    // Задача в кадре «Входящих фото» (этап Л) идёт одними кнопками и сообщений не ждёт — «текущей» в теме не
    // становится: так несколько кадров идут одновременно и не уводят друг у друга текст и фото.
    if (!frame.inFrame(s)) store.setCurrent(c.chatId, sid);
    return sec.actions[action](c);
  });

  bot.catch((err) => console.error('[bot]', err.error || err));
  return bot;
}

/** После перезапуска: довести генерации, которые шли. */
export const resumeAll = (api) => { for (const sec of SECTIONS) sec.resume?.(api); };

export const COMMANDS = [
  { command: 'start', description: '🏠 Пульт' },
  { command: 'balance', description: '💰 Баланс kie.ai' },
  { command: 'settings', description: '⚙️ Настройки' },
  { command: 'setup', description: '🔧 Настройка ключей по шагам' },
  { command: 'help', description: '❓ Подсказка (в теме — что делать в этой теме)' },
];
