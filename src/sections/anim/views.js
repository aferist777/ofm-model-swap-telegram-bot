// Экраны раздела «Анимация образа».
import { InlineKeyboard } from 'grammy';
import { ANIM_TITLE, ANIM_MODELS, ANIM_DURATIONS, ANIM_SECONDS, ANIM_RESOLUTIONS, estimateAnim } from '../../kie/seedance.js';
import { animTemplate as animTemplateText, ANIM_EXAMPLE, promptSeconds } from '../../prompts/anim.js';
import { tr } from '../../core/i18n.js';
import { esc, cred, short, withHome, STATE_RU, mmss, costLine } from '../../bot/ui.js';
import { moneyLine, LONG_QUEUE_MS } from '../../bot/notify.js';
import { fileName } from '../../bot/media.js';
import { addHd, hdHint } from '../hd/views.js';

// ── анимация образа: Seedance 2.5 / 2.5 Flash, промпт пишет пользователь ──
// Пульт → «Персонажи» → «Образы» → «Видеостудия» (владелец 2026-12-05): промпт текстом → сразу карточка запуска
// (модель — прошлая для этого образа или Flash; длина — из промпта). Тема «Персонажи» → «Анимировать
// по промпту»: лист образа с выбором модели → промпт по шаблону → карточка запуска. Лист — референс персонажа
// (@Image1), не первый кадр; блок REFERENCE бот дописывает к промпту сам (src/prompts/anim.js).
// Карточка запуска (владелец 2026-12-05 вечер): `длина | качество | модель` по кругу / зелёная «Запустить · $» /
// `Другой промпт | Назад`. Кадр всегда 9:16 (кнопки кадра и «Промпт целиком» убраны), «Закрыть» под ней нет.

const lookName = (s) => `${esc(s.charName)} · ${esc(s.variantTitle)}`;
const animParams = (a) => tr({
  ru: `${a.duration} с · ${a.aspect || '9:16'} · ${a.resolution} · со звуком`,
  en: `${a.duration} s · ${a.aspect || '9:16'} · ${a.resolution} · with sound`,
});

/** Шаг 1 — подпись к листу образа (или текст): выбор модели. */
export function animModel(s) {
  const a = s.anim;
  const mark = (k) => (a.model === k ? '✓ ' : '');
  const kb = new InlineKeyboard()
    .text(`${mark('flash')}Seedance 2.5 Flash · ≈ ${cred(estimateAnim('flash', a.duration, a.resolution))}`, `amod:${s.id}:flash`).row()
    .text(`${mark('pro')}Seedance 2.5 · ≈ ${cred(estimateAnim('pro', a.duration, a.resolution))}`, `amod:${s.id}:pro`);
  return {
    text: tr({
      ru: `🎬 <b>Видеостудия</b>\n${lookName(s)}\n\n`
        + 'Лист образа задаёт внешность и одежду, ваш промпт — что происходит и что слышно.\n\n'
        + '⚖️ <b>Seedance 2.5 Flash</b> — дешевле, почти как 2.5.\n'
        + '💎 <b>Seedance 2.5</b> — лучшее качество.\n\n'
        + `<i>Цены — за ${a.duration} с, ${a.resolution}, со звуком. Длину и качество можно поменять перед запуском.</i>`,
      en: `🎬 <b>Video Studio</b>\n${lookName(s)}\n\n`
        + 'The look sheet sets the appearance and outfit; your prompt sets what happens and what you hear.\n\n'
        + '⚖️ <b>Seedance 2.5 Flash</b> — cheaper, almost like 2.5.\n'
        + '💎 <b>Seedance 2.5</b> — best quality.\n\n'
        + `<i>Prices are for ${a.duration} s, ${a.resolution}, with sound. You can change the length and quality before running.</i>`,
    }),
    kb,
  };
}

/** Шаг 2 — просьба написать промпт: совет и шаблон в сворачиваемой цитате. */
export function askAnimPrompt(s) {
  const a = s.anim;
  // Промпт уже был («Другой промпт», «Ещё анимация») — «Назад» к карточке запуска с ним; «Закрыть» тут не нужно.
  const kb = new InlineKeyboard().text(tr({ ru: 'Пример промпта', en: 'Prompt example' }), `aex:${s.id}`);
  if (a.prompt) kb.text(tr({ ru: 'Назад', en: 'Back' }), `asame:${s.id}`);
  return {
    text: `✍️ <b>${ANIM_TITLE[a.model]}</b> · ${lookName(s)}\n\n`
      + tr({
        ru: 'Напишите промпт одним сообщением: где персонаж, что он делает по секундам, откуда снимает камера, свет, звук. '
          + 'Чем подробнее, тем точнее видео; лучше по-английски.\n\n'
          + `Длину возьму из FORMAT («10 seconds») или по последней секунде описания («0:09–0:10» — 10 с): от ${ANIM_SECONDS.min} до ${ANIM_SECONDS.max} с. `
          + 'Блок REFERENCE добавлю сам — начинайте с THE IDEA.\n\n'
          + `📋 <b>Шаблон</b> — раскройте и скопируйте:\n<blockquote expandable>${esc(animTemplateText())}</blockquote>`
          + (a.prompt ? `\n\nПрошлый промпт:\n<blockquote expandable>${esc(short(a.prompt, 700))}</blockquote>` : ''),
        en: 'Write the prompt in one message: where the character is, what they do second by second, where the camera shoots from, light, sound. '
          + 'The more detail, the more accurate the video; English works better.\n\n'
          + `I take the length from FORMAT ("10 seconds") or from the last second of the description ("0:09–0:10" — 10 s): from ${ANIM_SECONDS.min} to ${ANIM_SECONDS.max} s. `
          + 'I add the REFERENCE block myself — start with THE IDEA.\n\n'
          + `📋 <b>Template</b> — expand and copy:\n<blockquote expandable>${esc(animTemplateText())}</blockquote>`
          + (a.prompt ? `\n\nPrevious prompt:\n<blockquote expandable>${esc(short(a.prompt, 700))}</blockquote>` : ''),
      }),
    kb,
    noHome: !!a.prompt,
  };
}

/** «Шаблон промпта» в «Видеостудии» — отдельным сообщением: как писать, шаблон в сворачиваемой цитате, пример. */
export const animTemplate = (sid) => ({
  text: tr({
    ru: '📋 <b>Шаблон промпта</b> — раскройте, скопируйте, заполните и пришлите одним сообщением. '
      + 'Подробно, по секундам, лучше по-английски. '
      + `Длина — из FORMAT или по последней секунде описания, от ${ANIM_SECONDS.min} до ${ANIM_SECONDS.max} с. REFERENCE добавлю сам.\n`
      + `<blockquote expandable>${esc(animTemplateText())}</blockquote>`,
    en: '📋 <b>Prompt template</b> — expand, copy, fill in and send in one message. '
      + 'In detail, second by second, preferably in English. '
      + `Length — from FORMAT or from the last second of the description, from ${ANIM_SECONDS.min} to ${ANIM_SECONDS.max} s. I add REFERENCE myself.\n`
      + `<blockquote expandable>${esc(animTemplateText())}</blockquote>`,
  }),
  kb: new InlineKeyboard().text(tr({ ru: 'Пример промпта', en: 'Prompt example' }), `vex:${sid}`),
});

/** Пример готового промпта (кнопка «Пример промпта»; в сообщение с шаблоном вместе с ним не влезает). */
export const animExample = () => ({
  text: tr({
    ru: '📄 <b>Пример готового промпта</b> — образец с банкоматом. REFERENCE бот добавит сам.\n',
    en: '📄 <b>Example of a finished prompt</b> — a sample with an ATM. The bot adds REFERENCE itself.\n',
  })
    + `<blockquote expandable>${esc(ANIM_EXAMPLE)}</blockquote>`,
});

// Промпт на карточке — сворачиваемой цитатой, до этой длины (сообщение Telegram — до 4096 знаков).
const PROMPT_FITS = 2800;
// Следующее значение по кругу: кнопки длины, качества и модели переключают их одним нажатием.
const nextOf = (list, cur) => list[(list.indexOf(cur) + 1) % list.length];
const MODEL_BUTTON = { flash: 'Flash', pro: 'Pro' };

/**
 * Кнопки карточки запуска: `длина | качество | модель` (по кругу) / зелёная «Запустить · $» (если баланса хватает) /
 * `Другой промпт | Назад`. back: false — без «Назад» (под сообщением о неудаче: его не заменяем карточкой образа).
 */
export function animConfirmKb(s, enough = true, { back = true } = {}) {
  const a = s.anim;
  const durations = [...new Set([...ANIM_DURATIONS, a.duration])].sort((x, y) => x - y);
  const kb = new InlineKeyboard()
    .text(tr({ ru: `${a.duration} сек`, en: `${a.duration} s` }), `adur:${s.id}:${nextOf(durations, a.duration)}`)
    .text(a.resolution, `ares:${s.id}:${nextOf(ANIM_RESOLUTIONS, a.resolution)}`)
    .text(MODEL_BUTTON[a.model] || a.model, `amod:${s.id}:${nextOf(ANIM_MODELS, a.model)}`).row();
  if (enough) kb.text(tr({ ru: `Запустить · ${cred(estimateAnim(a.model, a.duration, a.resolution))}`, en: `Run · ${cred(estimateAnim(a.model, a.duration, a.resolution))}` }), `ago:${s.id}`).style('success').row();
  kb.text(tr({ ru: 'Другой промпт', en: 'Another prompt' }), `aprompt:${s.id}`);
  if (back) kb.text(tr({ ru: 'Назад', en: 'Back' }), `aback:${s.id}`);
  return kb;
}

/** Шаг 3 — карточка запуска: промпт, длина, качество, модель (кнопки по кругу), цена. */
export function animConfirm(s, balanceUsd) {
  const a = s.anim;
  const price = estimateAnim(a.model, a.duration, a.resolution);
  const enough = balanceUsd == null || balanceUsd >= price;
  const ps = promptSeconds(a.prompt);
  // Длина вне 4–30 с: Seedance так не сделает — отдельной строкой, совет «чтобы совпадало» тут не к месту.
  const limit = ps > ANIM_SECONDS.max ? tr({
    ru: `в промпте ${ps} с, а Seedance делает не больше ${ANIM_SECONDS.max} с — действие лучше уложить в ${ANIM_SECONDS.max} с`,
    en: `the prompt says ${ps} s, but Seedance makes at most ${ANIM_SECONDS.max} s — better fit the action into ${ANIM_SECONDS.max} s`,
  })
    : ps && ps < ANIM_SECONDS.min ? tr({
      ru: `в промпте ${ps} с, а Seedance делает не меньше ${ANIM_SECONDS.min} с`,
      en: `the prompt says ${ps} s, but Seedance makes at least ${ANIM_SECONDS.min} s`,
    }) : '';
  const warn = !limit && ps && ps !== a.duration ? tr({ ru: `в промпте ${ps} с, а выбрано ${a.duration} с`, en: `the prompt says ${ps} s, but ${a.duration} s is selected` }) : '';
  return {
    text: `🎬 <b>${ANIM_TITLE[a.model]}</b> · ${lookName(s)}\n${animParams(a)}\n`
      + tr({
        ru: '<i>Кнопки длины, качества и модели переключают значение по кругу, цена пересчитается. Кадр 9:16.</i>\n',
        en: '<i>The length, quality and model buttons cycle through values; the price is recalculated. Frame 9:16.</i>\n',
      })
      + `<blockquote expandable>${esc(short(a.prompt, PROMPT_FITS))}</blockquote>\n`
      + tr({
        ru: '<i>Спереди добавлю REFERENCE: @Image1 — лист образа, взять с него внешность и одежду.</i>\n',
        en: '<i>I add REFERENCE in front: @Image1 is the look sheet — take the appearance and outfit from it.</i>\n',
      })
      + (limit ? `\n⚠️ ${limit}.\n` : '')
      + (warn ? tr({ ru: `\n⚠️ ${warn} — лучше, чтобы совпадало.\n`, en: `\n⚠️ ${warn} — better to make them match.\n` }) : '')
      + tr({ ru: `\nЦена ≈ <b>${cred(price)}</b>.`, en: `\nPrice ≈ <b>${cred(price)}</b>.` })
      + (balanceUsd == null ? '' : tr({ ru: ` Баланс kie.ai: ${cred(balanceUsd)}.`, en: ` kie.ai balance: ${cred(balanceUsd)}.` }))
      + (enough ? '' : tr({ ru: '\n\n❗ Баланса не хватает — пополните kie.ai.', en: '\n\n❗ Not enough balance — top up kie.ai.' })),
    kb: animConfirmKb(s, enough),
    noHome: true, // вместо «Закрыть» — «Назад» (владелец 2026-12-05: «Закрыть» обрывал весь цикл)
  };
}

/** Статус анимации. time: false — без времени в тексте (его показывает живой статус, src/bot/live.js). */
export function animStatus(s, a, startedAt, state, { time = true } = {}) {
  const t = Date.now() - (startedAt || Date.now());
  const queued = (state === 'waiting' || state === 'queuing') && t > LONG_QUEUE_MS;
  return `⏳ 🎬 <b>${ANIM_TITLE[a.model]}</b> · ${lookName(s)}\n${animParams(a)}\n`
    + `${STATE_RU[state] || state || tr({ ru: 'создаю задачу', en: 'creating the task' })}${time ? ` · ${mmss(t)}` : ''}\n\n`
    + (queued ? tr({
      ru: '<i>kie.ai дольше обычного отвечает «в очереди» — так бывает при нагрузке, бот ждёт сам. ',
      en: '<i>kie.ai has been answering "queued" longer than usual — it happens under load, the bot waits by itself. ',
    })
      : tr({ ru: '<i>Обычно 2–5 минут, видео придёт сюда. ', en: '<i>Usually 2–5 minutes, the video will arrive here. ' }))
    + tr({ ru: 'Если что-то пойдёт не так — пришлю отдельное сообщение.</i>', en: 'If something goes wrong, I will send a separate message.</i>' });
}

/**
 * Неудача анимации — новым сообщением (bot/notify.js). paid — сколько списано ($), null — неизвестно.
 * retry — видео готово, но до бота не дошло; link — видео у бота ({ url, days }), Telegram не принял только сообщение.
 */
export function animFailed(s, why, { paid = 0, retry = false, link = null } = {}) {
  let kb;
  if (retry) kb = new InlineKeyboard().text(tr({ ru: 'Забрать видео ещё раз', en: 'Fetch the video again' }), `arefetch:${s.id}`);
  else if (link) kb = new InlineKeyboard().url(tr({ ru: `Скачать видео (ссылка на ${link.days} дн.)`, en: `Download the video (link for ${link.days} d)` }), link.url);
  else kb = s.anim?.model && s.anim.prompt ? animConfirmKb(s, true, { back: false }) : new InlineKeyboard();
  return {
    text: `${link || retry ? tr({ ru: '⚠️ <b>Видео не дошло</b>', en: '⚠️ <b>The video did not arrive</b>' }) : tr({ ru: '✗ <b>Анимация не получилась</b>', en: '✗ <b>The animation failed</b>' })} ·${lookName(s)}\n${esc(why)}\n\n${moneyLine(paid)}`,
    kb,
  };
}

/** Готовое видео. */
export const animResult = (s, r) => ({
  caption: `✅ <b>${ANIM_TITLE[r.model]}</b> · ${lookName(s)}\n${animParams(r)}\n${costLine(r.usd, r.seconds) || `⏱ ${r.seconds} ${tr({ ru: 'с', en: 's' })}`}\n`
    + `<blockquote expandable>${esc(short(r.prompt, 700))}</blockquote>
${hdHint()}`, // промпт пользователя из чата удалён — он здесь
  kb: withHome(addHd(new InlineKeyboard().text(tr({ ru: 'Ещё анимация', en: 'Another animation' }), `aagain:${s.id}`), s.id, r)),
});

/** «Чей образ» — строкой для экранов 1080p. */
export const lookTag = (s) => `🧍 <i>${lookName(s)}</i>`;

/** Имя файла анимации: образ — «анимация» — модель — номер [— 1080p]. */
export const animFileName = (s, r, hd = false) =>
  fileName([s.charName, s.variantTitle, tr({ ru: 'анимация', en: 'animation' }), ANIM_TITLE[r.model] || r.model, `№${r.n}`, hd ? '1080p' : '']);
