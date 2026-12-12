// «Настройки» (владелец 2026-12-04): короткий первый экран — что под каждой кнопкой — и подменю: «Ключи» (kie.ai, Google,
// Claude), «Модели» (галочки лесенок и что сейчас на паузе), «Язык», «Как пользоваться». Всё — в том же
// сообщении; «Назад» из подменю — в «Настройки», из «Настроек» — в пульт. Экран ключа — «Назад» в «Ключи».
import { InlineKeyboard } from 'grammy';
import { GOOGLE_LADDER, KIE_VIDEO_LADDER, KIE_TEXT_LADDER, KIE_MODELS, CLAUDE_LADDER, shortTitle } from '../../kie/models.js';
import { esc, cred } from '../../bot/ui.js';
import { KEYS } from '../../core/keys.js';
import { tr } from '../../core/i18n.js';

const chain = (ids) => ids.map(shortTitle).join(' → ');
const hhmm = (t) => new Date(t).toLocaleTimeString(tr({ ru: 'ru-RU', en: 'en-GB' }), { hour: '2-digit', minute: '2-digit' });
const textOnly = KIE_TEXT_LADDER.filter((m) => !KIE_MODELS[m].video);

/**
 * Первый экран «Настроек»: коротко, что под каждой кнопкой. («Пользователи» и «Срок пробы» были у платформы — её убрали
 * 2026-12-12.)
 */
export const settings = () => {
  const kb = new InlineKeyboard()
    .text(tr({ ru: 'Ключи', en: 'Keys' }), 'nav:keys').text(tr({ ru: 'Модели', en: 'Models' }), 'nav:models').row()
    .text(tr({ ru: 'Язык', en: 'Language' }), 'nav:lang').text(tr({ ru: 'Как пользоваться', en: 'How to use' }), 'nav:help').row();
  return {
    text: tr({
      ru: '⚙️ <b>Настройки</b>\n\n'
        + '<b>Ключи</b> — kie.ai, Google и Claude.\n'
        + '<b>Модели</b> — какие нейросети смотрят видео и пишут тексты и в каком порядке.\n'
        + '<b>Язык</b> — Русский или English.\n'
        + '<b>Как пользоваться</b> — инструкция по разделам.',
      en: '⚙️ <b>Settings</b>\n\n'
        + '<b>Keys</b> — kie.ai, Google and Claude.\n'
        + '<b>Models</b> — which neural networks watch videos and write texts, and in what order.\n'
        + '<b>Language</b> — Русский or English.\n'
        + '<b>How to use</b> — a guide to the sections.',
    }),
    noHome: true,
    kb: kb.text(tr({ ru: 'Назад', en: 'Back' }), 'nav:root'),
  };
};

/** «Ключи»: что задано сейчас; кнопки — поменять ключ. keys — хвосты { kie, google, claude }. */
export const keysMenu = (keys = {}) => ({
  text: tr({
    ru: '🔑 <b>Настройки · Ключи</b>\n\n'
      + `kie.ai: ${keys.kie || 'не задан'} — генерации, обязателен\n`
      + `Google AI Studio: ${keys.google || 'не задан'} — бесплатно смотрит видео и пишет тексты\n`
      + `Claude: ${keys.claude || 'не задан'} — тексты быстрее и аккуратнее, платно\n\n`
      + '<i>Нажмите кнопку, чтобы добавить или поменять.</i>',
    en: '🔑 <b>Settings · Keys</b>\n\n'
      + `kie.ai: ${keys.kie || 'not set'} — generations, required\n`
      + `Google AI Studio: ${keys.google || 'not set'} — watches videos and writes texts for free\n`
      + `Claude: ${keys.claude || 'not set'} — faster, more careful texts, paid\n\n`
      + '<i>Tap a button to add or change.</i>',
  }),
  noHome: true,
  kb: new InlineKeyboard()
    .text(tr({ ru: 'Ключ kie.ai', en: 'kie.ai key' }), 'key:kie').text(tr({ ru: 'Ключ Google', en: 'Google key' }), 'key:google').text(tr({ ru: 'Ключ Claude', en: 'Claude key' }), 'key:claude').row()
    .text(tr({ ru: 'Назад', en: 'Back' }), 'nav:settings'),
});

/** «Язык»: current — 'ru' | 'en'. После смены бот переименовывает темы и обновляет подсказки в группах. */
export const langMenu = (current) => ({
  text: tr({
    ru: '🌐 <b>Настройки · Язык</b>\n\n'
      + `Сейчас: <b>${current === 'en' ? 'English' : 'Русский'}</b>.\n\n`
      + 'После смены переименую темы и обновлю подсказки в ваших группах — прогресс пришлю сюда.',
    en: '🌐 <b>Settings · Language</b>\n\n'
      + `Current: <b>${current === 'en' ? 'English' : 'Русский'}</b>.\n\n`
      + 'After the change I will rename the topics and update the guides in your groups — I will send the progress here.',
  }),
  noHome: true,
  kb: new InlineKeyboard()
    .text(`${current === 'ru' ? '✓ ' : ''}Русский`, 'lang:ru').text(`${current === 'en' ? '✓ ' : ''}English`, 'lang:en').row()
    .text(tr({ ru: 'Назад', en: 'Back' }), 'nav:settings'),
});

/** «Модели»: st — settings.get(), pause — ladders.status(), keys — хвосты ключей { kie, google, claude }. */
export function models(st, pause, keys = {}) {
  const { google, kie, claude } = st.ladders;
  const box = (on) => (on ? '☑' : '☐');
  const googleState = !google ? tr({ ru: 'выключена', en: 'off' })
    : pause.googlePausedUntil ? tr({ ru: `⏸ на паузе до ${hhmm(pause.googlePausedUntil)} — ${esc(pause.googleWhy)}`, en: `⏸ paused until ${hhmm(pause.googlePausedUntil)} — ${esc(pause.googleWhy)}` })
      : tr({ ru: 'работает', en: 'working' });
  const resting = pause.resting.filter((r) => GOOGLE_LADDER.includes(r.model))
    .map((r) => tr({ ru: `${shortTitle(r.model)} — отдыхает до ${hhmm(r.until)}`, en: `${shortTitle(r.model)} — resting until ${hhmm(r.until)}` }));
  const claudeRest = pause.resting.find((r) => CLAUDE_LADDER.includes(r.model));
  const claudeState = !claude ? tr({ ru: 'выключен', en: 'off' })
    : !keys.claude ? tr({ ru: 'нет ключа — нажмите «Ключ Claude»', en: 'no key — tap “Claude key”' })
      : claudeRest ? tr({ ru: `⏸ отдыхает до ${hhmm(claudeRest.until)} (перегрузка, лимит или ключ) — тексты пишет Google`, en: `⏸ resting until ${hhmm(claudeRest.until)} (overload, limit or key) — Google writes the texts` })
        : tr({ ru: 'работает', en: 'working' });
  return {
    text: tr({
      ru: '🧠 <b>Настройки · Модели</b>\n\n'
        + '<b>Лесенки моделей</b> — кто смотрит видео рилса и пишет тексты. '
        + 'Тексты: Claude → Google → kie.ai. Видео: бесплатный Google, при лимите или отказе — платный kie.ai.\n\n'
        + `${box(claude)} <b>Claude Sonnet 5.5</b> — платно, быстро; только тексты\n<i>Сейчас: ${claudeState}</i>\n\n`
        + `${box(google)} <b>Google Gemini API</b> — бесплатно\n${chain(GOOGLE_LADDER)}\n<i>Сейчас: ${googleState}</i>`
        + (google && resting.length ? `\n<i>${resting.join('; ')}</i>` : '') + '\n\n'
        + `${box(kie)} <b>kie.ai</b> — платно, от дешёвой к дорогой\nВидео: ${chain(KIE_VIDEO_LADDER)}\n`
        + `Тексты: те же и ${chain(textOnly)} (видео не смотрит)\n\n`
        + '<i>Модель Google перегружена — беру следующую. Лимит у 3.5 Flash Lite — пробую 3.1 Flash Lite, '
        + 'у остальных — сразу kie.ai. Дневные лимиты Google обновляются в полночь по Калифорнии.</i>',
      en: '🧠 <b>Settings · Models</b>\n\n'
        + '<b>Model ladders</b> — who watches the reel video and writes the texts. '
        + 'Texts: Claude → Google → kie.ai. Video: free Google, on a limit or a refusal — paid kie.ai.\n\n'
        + `${box(claude)} <b>Claude Sonnet 5.5</b> — paid, fast; texts only\n<i>Now: ${claudeState}</i>\n\n`
        + `${box(google)} <b>Google Gemini API</b> — free\n${chain(GOOGLE_LADDER)}\n<i>Now: ${googleState}</i>`
        + (google && resting.length ? `\n<i>${resting.join('; ')}</i>` : '') + '\n\n'
        + `${box(kie)} <b>kie.ai</b> — paid, from cheap to expensive\nVideo: ${chain(KIE_VIDEO_LADDER)}\n`
        + `Texts: the same plus ${chain(textOnly)} (does not watch video)\n\n`
        + '<i>A Google model is overloaded — I take the next one. A limit on 3.5 Flash Lite — I try 3.1 Flash Lite, '
        + 'on the others — kie.ai right away. Google daily limits reset at midnight Pacific time.</i>',
    }),
    noHome: true,
    kb: new InlineKeyboard()
      .text(`${box(claude)} ${tr({ ru: 'Claude для текстов (платно)', en: 'Claude for texts (paid)' })}`, 'set:claude').row()
      .text(`${box(google)} ${tr({ ru: 'Лесенка Google (бесплатно)', en: 'Google ladder (free)' })}`, 'set:google').row()
      .text(`${box(kie)} ${tr({ ru: 'Лесенка kie.ai (платно)', en: 'kie.ai ladder (paid)' })}`, 'set:kie').row()
      .text(tr({ ru: 'Назад', en: 'Back' }), 'nav:settings'),
  };
}

/**
 * Экран ключа: что стоит сейчас, где взять новый, «пришлите сообщением».
 * state — { tail: '…ab12' | null, ok: true | false | null, usd?, why? } (ok: null — не проверяли).
 */
export function keyScreen(name, state) {
  const k = KEYS[name];
  const now = !state.tail ? tr({ ru: 'не задан', en: 'not set' })
    : state.ok === true ? tr({ ru: `${state.tail} — работает${state.usd != null ? `, баланс ${cred(state.usd)}` : ''}`, en: `${state.tail} — working${state.usd != null ? `, balance ${cred(state.usd)}` : ''}` })
      : state.ok === false ? tr({ ru: `${state.tail} — не работает: ${esc(state.why || '')}`, en: `${state.tail} — not working: ${esc(state.why || '')}` })
        : state.tail;
  return {
    text: tr({
      ru: `🔑 <b>Ключ ${k.title}</b>\nСейчас: ${now}\n\n`
        + `Где взять: <a href="${k.link}">${k.link.replace('https://', '')}</a>\n\n`
        + 'Пришлите новый ключ сообщением — проверю его, запишу в .env и сразу включу. '
        + 'Сообщение с ключом удалю из чата.',
      en: `🔑 <b>${k.title} key</b>\nCurrent: ${now}\n\n`
        + `Where to get it: <a href="${k.link}">${k.link.replace('https://', '')}</a>\n\n`
        + 'Send the new key as a message — I will check it, save it to .env and turn it on right away. '
        + 'I will delete the message with the key from the chat.',
    }),
    noHome: true,
    kb: new InlineKeyboard().text(tr({ ru: 'Назад', en: 'Back' }), 'key:back'),
  };
}

/** Ключ проверен и сохранён. */
export const keySaved = (name, tail, info, deleted) => ({
  text: tr({
    ru: `✅ Ключ ${KEYS[name].title} сохранён и уже работает: ${tail}${info.usd != null ? ` · баланс ${cred(info.usd)}` : ''}.`
      + (deleted ? '\nСообщение с ключом удалено из чата.' : '\n<b>Удалите сообщение с ключом из чата сами</b> — бот не смог.'),
    en: `✅ The ${KEYS[name].title} key is saved and already working: ${tail}${info.usd != null ? ` · balance ${cred(info.usd)}` : ''}.`
      + (deleted ? '\nThe message with the key was deleted from the chat.' : '\n<b>Delete the message with the key from the chat yourself</b> — the bot could not.'),
  }),
  noHome: true,
  kb: new InlineKeyboard().text(tr({ ru: 'К ключам', en: 'To keys' }), 'nav:keys').text(tr({ ru: 'В меню', en: 'Menu' }), 'nav:root'),
});

/** Ключ не подошёл — старый остаётся. */
export const keyBad = (name, why, deleted) => ({
  text: tr({
    ru: `✗ Ключ ${KEYS[name].title} не сохранён: ${esc(why)}\nСтарый ключ остаётся.`
      + (deleted ? '\nСообщение с ключом удалено из чата.' : '\n<b>Удалите сообщение с ключом из чата сами</b> — бот не смог.')
      + '\n\nПришлите другой ключ или нажмите «Назад».',
    en: `✗ The ${KEYS[name].title} key was not saved: ${esc(why)}\nThe old key stays.`
      + (deleted ? '\nThe message with the key was deleted from the chat.' : '\n<b>Delete the message with the key from the chat yourself</b> — the bot could not.')
      + '\n\nSend another key or tap “Back”.',
  }),
  noHome: true,
  kb: new InlineKeyboard().text(tr({ ru: 'Назад', en: 'Back' }), 'key:back'),
});
