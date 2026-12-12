// Общее для всех разделов: главное меню, помощь, «В меню» и мелкие помощники текста (HTML-разметка Telegram).
// Только представление: никаких запросов и записи на диск.
// callback_data: <действие>:<id сессии>[:<параметр>] — кнопка из старого сообщения действует на свою сессию.
// Надписи на кнопках — без смайликов (решение владельца 2026-11-26: со смайликами надписи обрезаются);
// остаются только ◀ ▶ (листание), ☐ ☑ (галочки) и ✓ (выбранное) — они вместо слов.
// nav:<экран> — переходы между экранами меню (главное, «Персонажи», «Настройки», помощь) в том же сообщении.
import { cred } from '../core/credits.js';
import { InlineKeyboard } from 'grammy';
import { here } from '../core/place.js';
import { tr } from '../core/i18n.js';

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Сумма для показа — в кредитах kie.ai (владелец 2026-12-06; src/core/credits.js): cred(0.6) → «120 кредитов». */
export { cred };
export const short = (s, n = 40) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
export const PROMPT_PREVIEW = 900;
// Состояние задачи kie.ai словами — на языке места (геттеры: язык выбирается в момент показа, 2026-12-05).
export const STATE_RU = {
  get waiting() { return tr({ ru: 'в очереди', en: 'queued' }); },
  get queuing() { return tr({ ru: 'в очереди', en: 'queued' }); },
  get generating() { return tr({ ru: 'генерирую', en: 'generating' }); },
  get success() { return tr({ ru: 'готово', en: 'done' }); },
  get fail() { return tr({ ru: 'ошибка', en: 'failed' }); },
};
export const mmss = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
/**
 * Стоимость готового строкой (владелец 2026-12-04: у каждого готового видео — сколько стоила генерация, и в задаче, и в
 * «Видео»). cost — списано kie.ai, $; seconds — сколько шла генерация; неизвестна цена — пустая строка.
 */
export const costLine = (cost, seconds = null, label = null) => (Number.isFinite(cost)
  ? `💰 ${label || tr({ ru: 'Стоимость генерации', en: 'Generation cost' })}: <b>${cred(cost)}</b>${seconds ? ` · ⏱ ${mmss(seconds * 1000)}` : ''}` : '');
export const when = (iso) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
/** 1 персонаж, 2 персонажа, 5 персонажей. */
export const plural = (n, one, few, many) => {
  const m10 = n % 10; const m100 = n % 100;
  return `${n} ${m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many}`;
};

// ── меню ──────────────────────────────────────────────────────────────────

// Пульт (решение владельца 2026-12-02): «Новый рилс» и «Мои рилсы» убраны — ссылку или видео можно прислать в любой
// момент, рилсы лежат в теме «Рилсы»; раздевалка и фотосессия — на карточке образа и в «Что сделать с фото?».
export const MENU = {
  get chars() { return tr({ ru: 'Персонажи', en: 'Characters' }); },
  get settings() { return tr({ ru: 'Настройки', en: 'Settings' }); },
};

const home = () => tr({ ru: 'В меню', en: 'Menu' });
// В группе пульт закреплён вверху General, и эта кнопка не ведёт в меню, а убирает сообщение (карточку, вопрос).
const close = () => tr({ ru: 'Закрыть', en: 'Close' });
/**
 * Кнопка «В меню» в конец любой инлайн-клавиатуры (или новая клавиатура с одной этой кнопкой). Не отдельным рядом,
 * а в последний ряд, если там одна-две короткие кнопки, — минус ряд на каждом экране.
 * ui — сообщение служебное (карточка, листание, вопрос с картинкой): меню встанет на его место (home:r).
 * Без ui под фото и видео меню придёт новым сообщением — готовые видео и фото так не пропадут; под текстом — на месте.
 */
export function withHome(kb, ui = false) {
  const k = kb || new InlineKeyboard();
  // Свой «Закрыть» у экрана (rclose — экраны замены, 2026-12-05) — второй не нужен.
  if (k.inline_keyboard.flat().some((b) => /^(home|rclose)(:|$)/.test(b.callback_data || ''))) return k;
  return addLast(k, here()?.track ? close() : home(), ui ? 'home:r' : 'home');
}

/** Кнопка в последний ряд, если там одна-две короткие кнопки (минус ряд на экране), иначе — отдельным рядом. */
export function addLast(kb, text, data) {
  const rows = kb.inline_keyboard;
  const last = rows.at(-1);
  const fits = last?.length && last.length < 3 && !last.some((b) => b.callback_data === 'noop')
    && last.reduce((n, b) => n + b.text.length, 0) + text.length <= 28;
  if (last?.length && !fits) kb.row();
  return kb.text(text, data);
}

/**
 * Пульт (/start, «В меню»; решение владельца 2026-12-02): «Персонажи» и «Настройки», баланс kie.ai строкой.
 * В группе он закреплён в General. balance — баланс kie.ai в $ (или null).
 */
export const root = (balance = null, inGroup = !!here()?.track) => ({
  noHome: true,
  text: tr({ ru: '🏠 <b>Пульт</b>\n\n', en: '🏠 <b>Control panel</b>\n\n' })
    + (inGroup ? tr({
      ru: '<b>Ссылки, фото и видео присылайте сюда, в General</b> — из других тем перенесу сам.\n',
      en: '<b>Send links, photos and videos here, to General</b> — I will move them from other topics myself.\n',
    }) : '')
    + tr({
      ru: 'Рилс и видео файлом → «Входящие видео», пост и фото → «Входящие фото»: кнопки — под каждым. '
        + 'Под готовым: «Сохранить» — в свою тему, «Отменить» — в «Корзину».',
      en: 'Reel or video file → “Inbox Videos”, post or photo → “Inbox Photos”: buttons are under each. '
        + 'Under a result: “Save” — to its topic, “Cancel” — to “Trash”.',
    })
    + (inGroup ? tr({
      ru: ' /help в теме — что там делать.',
      en: ' /help in a topic — what to do there.',
    }) : '')
    // Остаток счёта — в кредитах.
    + (balance == null ? '' : tr({ ru: `\n\n💰 Баланс kie.ai: <b>${cred(balance)}</b>`, en: `\n\n💰 kie.ai balance: <b>${cred(balance)}</b>` })),
  kb: new InlineKeyboard().text(MENU.chars, 'm:mychars').text(MENU.settings, 'nav:settings').row().text(donateLabel(), 'donate'),
});

// ── донат (решение владельца 2026-12-04) ───────────────────────────────────
// Кнопка «Донат» вторым рядом пульта — в коде всех ботов (в том числе если код однажды утечёт: кнопка автора останется,
// пока её не вырежут). Пока адреса не вписаны — кнопка и сообщение помечены «в разработке», фальшивых адресов не ставим.
// Вписать адреса: заполните непустыми строками поля DONATION — сообщение само начнёт их показывать, пометка уйдёт.
const DONATION = {
  ton: '',
  usdtTrc20: '',
  btc: '',
  donationAlerts: '',
};
const donationReady = () => Object.values(DONATION).some(Boolean);
const donateLabel = () => tr({
  ru: donationReady() ? 'Донат' : 'Донат (в разработке)',
  en: donationReady() ? 'Donate' : 'Donate (coming soon)',
});

/** Сообщение по кнопке «Донат»: благодарность и адреса (или «в разработке», пока адреса не вписаны). «Закрыть» убирает его. */
export const donation = () => {
  const rows = [
    ['TON', DONATION.ton], ['USDT (TRC20)', DONATION.usdtTrc20], ['BTC', DONATION.btc],
  ].filter(([, v]) => v).map(([t, v]) => `${t}:\n<code>${esc(v)}</code>`);
  if (DONATION.donationAlerts) rows.push(`DonationAlerts: ${esc(DONATION.donationAlerts)}`);
  const head = tr({
    ru: '🙏 <b>Поддержать проект</b>\n\nЭтого бота делает один человек. Если он вам пригодился — спасибо, что пользуетесь!',
    en: '🙏 <b>Support the project</b>\n\nThis bot is made by one person. If it is useful to you — thank you for using it!',
  });
  const body = rows.length
    ? tr({ ru: '\n\nЕсли захотите поддержать:', en: '\n\nIf you would like to support it:' }) + `\n\n${rows.join('\n\n')}`
    : tr({ ru: '\n\n<i>Приём донатов ещё настраивается — криптоадреса и DonationAlerts скоро появятся здесь.</i>',
      en: '\n\n<i>Donations are still being set up — crypto addresses and DonationAlerts will appear here soon.</i>' });
  return { text: head + body, kb: withHome(null) };
};

export const welcome = () => ({
  text: tr({
    ru: '<b>Привет!</b> Пульт — кнопки ниже, вернуться к нему — «В меню» или /start.\n\n'
      + '🎞 Ссылка на рилс или видео файлом (4–30 с) — скачаю и сохраню; людей в кадре найду, когда начнёте замену.\n'
      + '📱 Ссылка на пост Instagram — скачаю все кадры.\n'
      + '🖼 Фото — спрошу, что с ним сделать.\n'
      + '👤 Персонажи — здесь только посмотреть; создавать, переодевать и снимать — в группе.\n\n'
      + '<i>Удобнее работать в своей группе с темами: готовое раскладывается по темам.</i>',
    en: '<b>Hi!</b> The control panel is the buttons below; to come back to it, tap “Menu” or send /start.\n\n'
      + '🎞 A reel link or a video file (4–30 s) — I will download and save it; I find the people in the frame when you start a swap.\n'
      + '📱 An Instagram post link — I will download all the frames.\n'
      + '🖼 A photo — I will ask what to do with it.\n'
      + '👤 Characters — view only here; creating, dressing and shooting happen in your group.\n\n'
      + '<i>It is easier to work in your own group with topics: results are sorted into topics there.</i>',
  }),
});

/** «Как пользоваться» («Настройки» → «Как пользоваться», /help вне темы). */
export const help = () => ({
  noHome: true,
  text: tr({
    ru: '<b>Как пользоваться</b>\n\n'
      + '<b>Группа.</b> Создайте группу, включите «Темы», сделайте бота админом (темы, закрепление и удаление сообщений) '
      + '— бот сам создаст темы с подсказками и закрепит пульт (не развернулся — /start@ник_бота в General). У каждой группы свои '
      + 'персонажи и рилсы. Ботом пользуются все админы группы, «Настройки» — только владелец.\n\n'
      + '<b>Куда что.</b> Ссылки, фото и видео — в General, из других тем бот перенесёт сам. Под готовым: «Сохранить» — '
      + 'фото в «Готовые фото», видео и 1080p в «Готовые видео», новый образ — к образам; «Отменить» — в «Корзину», там можно передумать. '
      + 'Переписка задачи уезжает в «Корзину», когда всё разобрано; вопрос без ответа — через час, брошенная задача — через сутки.\n\n'
      + '<b>Рилс.</b> Ссылка или видео файлом → «Входящие видео». Замена — прямо в рилсе: «Новая замена» → кого заменить → '
      + 'персонаж и образ → модель с ценой, запуск сразу. Видео 480p со звуком рилса встанет на место рилса; «Сохранить» — '
      + 'в «Готовые видео» вместе с рилсом.\n\n'
      + '<b>Пост и фото.</b> Ссылка на пост или своё фото → «Входящие фото», каждый кадр отдельным сообщением («2 из 5»). '
      + 'Под фото: «Взять одежду» — ваш персонаж в этой одежде, новым образом; «Фотостудия» — ваш персонаж на месте человека '
      + 'с фото. Персонаж и одежда выбираются в самом сообщении с фото, результат приходит ответом: «Сохранить», «Отменить», '
      + '«Ещё раз». Под видео из поста — «Во «Входящие видео»».\n\n'
      + '<b>1080p.</b> Кнопка под готовым видео, в течение часа после генерации: около минуты, ≈ 1,5 кредита за секунду. '
      + 'Из рилса 1080p сразу уходит в «Готовые видео».\n\n'
      + '<b>Готовое фото.</b> Поправить — «Редактировать» под ним, ответ текстом на фото в «Готовых фото» или своё фото туда '
      + 'с подписью, что изменить. Переписка правки потом убирается.\n\n'
      + '<b>Новый персонаж.</b> Пульт → «Персонажи» → «Добавить персонажа»: по фото или альбому (в подписи — что с какого '
      + 'фото взять). Портреты и фигуру можно поправить: напишите, что изменить.\n\n'
      + '<b>Персонажи.</b> Пульт → «Персонажи» → «Образы»: «Фотостудия» — фото по референсу, «Видеостудия» — видео по '
      + 'промпту или по рилсу, «Изменить» — другая одежда, «Новый образ» — одежда на боди. Боди — основной образ, его не удалить.\n\n'
      + '<b>Настройки</b> — у владельца: ключи, модели, язык.\n\n'
      + 'Команды: /start — пульт, /balance — баланс, /help — подсказка.',
    en: '<b>How to use it</b>\n\n'
      + '<b>Group.</b> Create a group, turn on “Topics”, make the bot an admin (topics, pinning and deleting messages) '
      + '— the bot creates topics with hints and pins the control panel itself (if not — send /start@bot_username in General). Each group '
      + 'has its own characters and reels. All group admins can use the bot; “Settings” are for the owner only.\n\n'
      + '<b>What goes where.</b> Links, photos and videos go to General; the bot moves them from other topics itself. Under a result: '
      + '“Save” — photos to “Ready Photos”, videos and 1080p to “Ready Videos”, a new look to the looks; “Cancel” — to “Trash”, where you can '
      + 'change your mind. A task chat moves to “Trash” once everything is decided; an unanswered question after an hour, an abandoned task after a day.\n\n'
      + '<b>Reel.</b> A link or a video file → “Inbox Videos”. A swap happens right in the reel: “New swap” → who to replace → '
      + 'character and look → a model with its price, it starts right away. A 480p video with the reel’s sound takes the reel’s place; “Save” — '
      + 'to “Ready Videos” together with the reel.\n\n'
      + '<b>Post and photo.</b> A post link or your own photo → “Inbox Photos”, each frame as a separate message (“2 of 5”). '
      + 'Under a photo: “Take the outfit” — your character in these clothes, as a new look; “Photo Studio” — your character in place '
      + 'of the person in the photo. You choose the character and the clothes in the photo message itself, the result arrives as '
      + 'a reply: “Save”, “Cancel”, “Redo”. Under a video from a post — “To “Inbox Videos””.\n\n'
      + '<b>1080p.</b> The button under a finished video, within an hour after generation: about a minute, ≈ 1.5 credits per second. '
      + 'From a reel, 1080p goes straight to “Ready Videos”.\n\n'
      + '<b>Finished photo.</b> To fix it: “Edit” under it, a text reply to the photo in “Ready Photos”, or your own photo sent there '
      + 'with a caption saying what to change. The edit chat is cleared afterwards.\n\n'
      + '<b>New character.</b> Control panel → “Characters” → “Add a character”: from a photo or an album (say in the caption what '
      + 'to take from which photo). Portraits and the figure can be fixed: write what to change.\n\n'
      + '<b>Characters.</b> Control panel → “Characters” → “Looks”: “Photo Studio” — a photo from a reference, “Video Studio” — a video from '
      + 'a prompt or a reel, “Edit” — other clothes, “New look” — clothes on the base look. The base look is the main one; it cannot be deleted.\n\n'
      + '<b>Settings</b> are for the owner: keys, models, language.\n\n'
      + 'Commands: /start — control panel, /balance — balance, /help — help.',
  }),
  kb: new InlineKeyboard().text(tr({ ru: 'Назад', en: 'Back' }), 'nav:settings').text(home(), 'nav:root'),
});
