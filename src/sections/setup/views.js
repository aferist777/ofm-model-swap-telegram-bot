// Экраны мастера настройки бота пользователя (план, раздел 11, этап 5) — на языке бота (src/core/i18n.js).
// Первый запуск (владелец 2026-12-12: «нажимает старт — бот говорит: добавь меня в админы группы с темами — бот
// разворачивается и всё»): «Старт» → группа (groupStep) → бот развернулся → ключ kie.ai (обязательно) → «Готово»
// (doneStep). /setup — ключи подряд: kie.ai → Google AI Studio (бесплатно, можно пропустить) → Claude (по желанию).
// Хранилища Cloudflare R2 в мастере и «Настройках» нет (владелец 2026-12-12: «нам вообще не нужен r2»): файлы для моделей
// идут через kie.ai (src/core/files.js).
// Кнопки — без смайликов.
import { InlineKeyboard } from 'grammy';
import { tr } from '../../core/i18n.js';
import { esc, cred } from '../../bot/ui.js';

/** Ключи по порядку (/setup — все подряд; первый запуск — только kie.ai). */
export const ORDER = ['kie', 'google', 'claude'];
const head = (step, title) => `🔑 <b>${title}</b>\n\n`;
const B = (texts) => tr(texts);
/** Ссылка «Добавить в группу»: Telegram предложит выбрать группу и выдать боту права (как в основном боте). */
export const groupLink = (username) => `https://t.me/${username}?startgroup=setup&admin=manage_topics+pin_messages+delete_messages`;

const LINKS = {
  kie: 'https://kie.ai/api-key',
  google: 'https://aistudio.google.com/apikey',
  claude: 'https://console.anthropic.com/settings/keys',
};

/** Строка над экраном — что получилось с прошлым сообщением (сохранён ключ, не подошёл и т. п.). */
const top = (note) => (note ? `${note}\n\n` : '');

/** Экран ключа (kie | google | claude). now — хвост ключа, если он уже есть. */
export function keyStep(step, { now = null, note = '' } = {}) {
  const T = {
    kie: {
      title: { ru: 'Ключ kie.ai — обязательно', en: 'kie.ai key — required' },
      body: {
        ru: 'kie.ai делает генерации: замены в рилсах, фото, листы персонажей, анимацию. Платите вы — со своего счёта kie.ai, '
          + 'только за сделанное.\n\n1. Зарегистрируйтесь на kie.ai и пополните баланс.\n2. Откройте страницу ключей и скопируйте ключ.\n'
          + '3. Пришлите ключ сюда — я проверю его и удалю сообщение.',
        en: 'kie.ai does the generations: reel swaps, photos, character sheets, animation. You pay from your own kie.ai balance, '
          + 'only for what is generated.\n\n1. Sign up at kie.ai and top up your balance.\n2. Open the API key page and copy the key.\n'
          + '3. Send the key here — I will check it and delete the message.',
      },
      open: { ru: 'Открыть kie.ai', en: 'Open kie.ai' },
    },
    google: {
      title: { ru: 'Ключ Google AI Studio — бесплатно, по желанию', en: 'Google AI Studio key — free, optional' },
      body: {
        ru: 'Google бесплатно смотрит видео рилсов и пишет описания (в пределах дневных лимитов). Без него это делает kie.ai — '
          + 'за деньги.\n\n1. Откройте Google AI Studio → «Create API key».\n2. Пришлите ключ сюда.',
        en: 'Google watches reel videos and writes descriptions for free (within daily limits). Without it kie.ai does this — '
          + 'for money.\n\n1. Open Google AI Studio → “Create API key”.\n2. Send the key here.',
      },
      open: { ru: 'Открыть Google AI Studio', en: 'Open Google AI Studio' },
    },
    claude: {
      title: { ru: 'Ключ Claude — по желанию, платно', en: 'Claude key — optional, paid' },
      body: {
        ru: 'Claude пишет тексты — описания и промпты — быстрее и аккуратнее. Без него тексты пишут Google и kie.ai.\n\n'
          + '1. Откройте консоль Anthropic → API keys → «Create key».\n2. Пришлите ключ сюда.',
        en: 'Claude writes texts — descriptions and prompts — faster and more carefully. Without it Google and kie.ai write them.\n\n'
          + '1. Open the Anthropic console → API keys → “Create key”.\n2. Send the key here.',
      },
      open: { ru: 'Открыть Anthropic', en: 'Open Anthropic' },
    },
  }[step];
  const nowLine = now ? `\n\n${tr({ ru: 'Сейчас', en: 'Current' })}: ${esc(now)} ✓ — ${tr({ ru: 'можно прислать другой или нажать «Дальше»', en: 'send another one or tap “Next”' })}` : '';
  const kb = new InlineKeyboard().url(B(T.open), LINKS[step]).row();
  if (now) kb.text(B({ ru: 'Дальше', en: 'Next' }), `su:next:${step}`);
  else if (step !== 'kie') kb.text(B({ ru: 'Пропустить', en: 'Skip' }), `su:skip:${step}`);
  return { text: top(note) + head(step, tr(T.title)) + tr(T.body) + nowLine, kb, noHome: true };
}

/**
 * Первый экран хозяина: группа. claimed — только что стал хозяином (первый «Старт»). Бот разворачивается сам, как
 * только его сделали админом (src/bot/group.js), дальше — ключ kie.ai в личном чате (src/bot/app.js → afterDeploy).
 */
export function groupStep(username, { note = '', claimed = false } = {}) {
  const u = esc(username);
  return {
    text: top(note) + (claimed ? tr({ ru: '✅ <b>Вы — хозяин бота.</b>\n\n', en: '✅ <b>You are the owner of this bot.</b>\n\n' }) : '') + tr({
      ru: '👋 Добавьте меня администратором в группу с темами — дальше я всё сделаю сам: темы, подсказки, пульт.\n\n'
        + '1. Создайте группу в Telegram и включите в ней «Темы».\n'
        + '2. «Добавить в группу» → выберите её → подтвердите права.\n\n'
        + `Не развернулся — напишите в группе: <code>/start@${u}</code> — подскажу, чего не хватает.`,
      en: '👋 Add me as an admin to a group with Topics — I will do the rest myself: topics, guides, control panel.\n\n'
        + '1. Create a Telegram group and turn on “Topics” in it.\n'
        + '2. “Add to a group” → pick it → confirm the rights.\n\n'
        + `If it did not set itself up, send this in the group: <code>/start@${u}</code> — I will tell you what is missing.`,
    }),
    kb: new InlineKeyboard().url(B({ ru: 'Добавить в группу', en: 'Add to a group' }), groupLink(username)),
    noHome: true,
  };
}

/** Всё готово: группа развёрнута, ключ kie.ai есть. */
export function doneStep(note = '') {
  return {
    text: top(note) + tr({
      ru: '✅ <b>Готово — бот работает.</b>\n\nПульт — в General вашей группы: присылайте туда ссылки на рилсы, фото и видео.\n'
        + 'Google и Claude — по желанию: /settings → «Ключи».',
      en: '✅ <b>Done — the bot is running.</b>\n\nThe control panel is in General of your group: send links to reels, photos and videos there.\n'
        + 'Google and Claude are optional: /settings → “Keys”.',
    }),
    kb: new InlineKeyboard().text(B({ ru: 'Пульт', en: 'Control panel' }), 'nav:root'),
    noHome: true,
  };
}

// ── строки о том, что пришло ──
export const NOTE = {
  saved: (title, tail, usd) => tr({ ru: `✅ Ключ ${title} сохранён: ${tail}`, en: `✅ ${title} key saved: ${tail}` }) + (usd != null ? ` · ${tr({ ru: 'баланс', en: 'balance' })} ${cred(usd)}` : ''),
  bad: (title, why) => tr({ ru: `✗ Ключ ${title} не подошёл: ${esc(why)}. Пришлите другой.`, en: `✗ The ${title} key did not work: ${esc(why)}. Send another one.` }),
  groupReady: () => tr({
    ru: '✅ Группа готова: темы, подсказки и пульт на месте. Остался ключ kie.ai — без него бот ничего не сгенерирует.',
    en: '✅ The group is ready: topics, guides and the control panel are in place. One thing left: the kie.ai key — without it the bot cannot generate anything.',
  }),
  notKey: () => tr({ ru: '✗ Это не похоже на ключ — пришлите ключ одним сообщением, без пробелов.', en: '✗ This does not look like a key — send the key as one message, without spaces.' }),
};
