// Экраны раздела «Рилсы»: анализ, замены, промпт и модели, генерация, готовое видео.
// Рилс — заготовка (видео и данные источника; описание и кто в кадре — анализ один раз, при первой замене: этап И,
// 2026-12-07), замен по нему — сколько угодно: у каждого
// готового видео записано, кого на кого заменили (решение владельца 2026-11-26).
import { InlineKeyboard } from 'grammy';
import { MODELS } from '../../kie/seedance.js';
import { titleOf } from '../../kie/models.js';
import { options, recommend } from './pricing.js';
import { esc, cred, short, withHome, addLast, when, PROMPT_PREVIEW, STATE_RU, mmss, costLine } from '../../bot/ui.js';
import { here } from '../../core/place.js';
import { botLink } from '../../core/botname.js';
import { tr } from '../../core/i18n.js';
import { moneyLine, LONG_QUEUE_MS } from '../../bot/notify.js';
import { fileName } from '../../bot/media.js';
import { addHd, hdHint } from '../hd/views.js';

export const charById = (s, id) => s.analysis.characters.find((c) => c.id === id);

/** О чём рилс — одной строкой. */
export const what = (s) => s.analysis?.summary_short || s.reel?.source?.caption || s.reel?.source?.author || tr({ ru: 'видео', en: 'video' });

/**
 * Чей экран — строкой в начале экранов замены и генерации: когда в чате идут несколько рилсов сразу,
 * видно, к какому рилсу сообщение (владелец 2026-11-27: сообщения разных рилсов путались).
 */
export const reelTag = (s) => `🎞 <i>${esc(short([s.reel?.source?.author, what(s)].filter(Boolean).join(' — '), 70))}</i>`;

// Полный текст — прямо в сообщении (сворачиваемой цитатой), если влезает в лимит Telegram; иначе — кнопкой.
const FULL_FITS = 2600;

// ── рилс: подготовка и анализ ─────────────────────────────────────────────

export const STEPS = {
  get download() { return tr({ ru: '⬇️ Скачиваю рилс…', en: '⬇️ Downloading the reel…' }); },
  get check() { return tr({ ru: '🔎 Проверяю длину…', en: '🔎 Checking the length…' }); },
  get transcode() { return tr({ ru: '🎞 Готовлю видео для Seedance…', en: '🎞 Preparing the video for Seedance…' }); },
  get upload() { return tr({ ru: '☁️ Загружаю в хранилище…', en: '☁️ Uploading to storage…' }); },
  get analyze() { return tr({ ru: '👀 Смотрю видео — около минуты…', en: '👀 Watching the video — about a minute…' }); },
};

/** Статус при переходе на запасную модель. kind: video — анализ, prompt — промпт. */
export const fallback = (from, to, kind) => (kind === 'video'
  ? tr({ ru: `👀 ${titleOf(from)} не смог посмотреть видео — смотрю через ${titleOf(to)}…`, en: `👀 ${titleOf(from)} couldn't watch the video — trying ${titleOf(to)}…` })
  : tr({ ru: `✍️ ${titleOf(from)} не ответил — пишу промпт через ${titleOf(to)}…`, en: `✍️ ${titleOf(from)} didn't respond — writing the prompt with ${titleOf(to)}…` }));

/** Ни одна модель не посмотрела видео: что случилось и кнопка повтора (видео уже лежит в R2, качать заново не нужно). */
export function analyzeFailed(s, err) {
  const tried = (err.failed || []).map((x) => `• ${esc(titleOf(x.model))}: ${esc(String(x.error).slice(0, 120))}`).join('\n');
  return {
    text: tr({ ru: '✗ <b>Ни одна модель не смогла посмотреть видео</b>\n', en: '✗ <b>None of the models could watch the video</b>\n' })
      + (tried ? `${tried}\n\n` : `${esc(err.message)}\n\n`)
      + tr({
        ru: 'Похоже на сбой у kie.ai или лимиты и перегрузку Google. Повторите через несколько минут '
          + 'или проверьте, какие лесенки включены в Настройках.',
        en: 'Looks like a kie.ai outage or Google limits and overload. Try again in a few minutes '
          + 'or check which ladders are on in Settings.',
      }),
    // «Настройки» (модели анализа) — у владельца; админу группы кнопка ответит «только у владельца» (src/bot/app.js).
    kb: new InlineKeyboard().text(tr({ ru: 'Повторить анализ', en: 'Retry analysis' }), `reanalyze:${s.id}`).text(tr({ ru: 'Настройки', en: 'Settings' }), 'm:settings'),
  };
}

/**
 * Замена недоступна (этап Е): у хозяина группы нет ключа kie.ai ('nokey') или на ключе нет кредитов ('empty').
 * Скачивать рилсы и посты можно и так. Кнопка — в личный чат с ботом, сразу на экран ключа.
 */
export function needKey(mode, what = 'swap') {
  const link = botLink('key');
  // what = 'photo' — кнопки под фото во «Входящих фото» (этап К): тот же ключ нужен «Фотостудии» и «Взять одежду».
  if (what === 'photo') {
    return {
      text: (mode === 'empty'
        ? tr({
          ru: '🔑 <b>На ключе kie.ai закончились кредиты</b>\nДля фото с персонажем пополните его или пришлите другой ключ в личный чат с ботом.',
          en: '🔑 <b>The kie.ai key has run out of credits</b>\nFor photos with a character, top it up or send another key in a private chat with the bot.',
        })
        : tr({
          ru: '🔑 <b>Для фото с персонажем нужен ключ kie.ai</b>\nХозяин группы добавляет его в личном чате с ботом.',
          en: '🔑 <b>A kie.ai key is needed for photos with a character</b>\nThe group owner adds it in a private chat with the bot.',
        }))
        + tr({ ru: '\n\n<i>Скачивать и сохранять посты и фото можно и без ключа.</i>', en: '\n\n<i>Posts and photos can be downloaded and saved without a key.</i>' }),
      kb: link ? new InlineKeyboard().url(mode === 'empty' ? tr({ ru: 'Ключ kie.ai', en: 'kie.ai key' }) : tr({ ru: 'Добавить ключ kie.ai', en: 'Add a kie.ai key' }), link) : undefined,
      noHome: true,
    };
  }
  return {
    text: (mode === 'empty'
      ? tr({
        ru: '🔑 <b>На ключе kie.ai закончились кредиты</b>\nДля замены пополните его или пришлите другой ключ в личный чат с ботом.',
        en: '🔑 <b>The kie.ai key has run out of credits</b>\nTo swap, top it up or send another key in a private chat with the bot.',
      })
      : tr({
        ru: '🔑 <b>Для замены нужен ключ kie.ai</b>\nХозяин группы добавляет его в личном чате с ботом.',
        en: '🔑 <b>A kie.ai key is needed for a swap</b>\nThe group owner adds it in a private chat with the bot.',
      }))
      + tr({ ru: '\n\n<i>Скачивать и сохранять рилсы можно и без ключа.</i>', en: '\n\n<i>Reels can be downloaded and saved without a key.</i>' }),
    kb: link ? new InlineKeyboard().url(mode === 'empty' ? tr({ ru: 'Ключ kie.ai', en: 'kie.ai key' }) : tr({ ru: 'Добавить ключ kie.ai', en: 'Add a kie.ai key' }), link) : undefined,
    noHome: true,
  };
}

// Описание и персонажи рилса — общее для «Рилс сохранён» и «Новой замены». Подробное — в сворачиваемой цитате.
// Рилс ещё не разобран (сразу после скачивания) — только подпись автора, если она есть.
function about(s) {
  const a = s.analysis;
  if (!a) return { inline: true, text: s.reel?.source?.caption ? esc(short(s.reel.source.caption, 400)) : '' };
  const full = a.description_full || '';
  const inline = Boolean(full) && full.length <= FULL_FITS;
  return {
    inline,
    text: `${esc(a.summary_short)}\n` + (inline ? `<blockquote expandable>${esc(full)}</blockquote>\n` : '\n')
      + `👥 <b>${tr({ ru: 'Персонажи', en: 'Characters' })}</b>\n${a.characters.map((c) => `${c.id}. ${esc(c.label)}`).join('\n')}`,
  };
}
const watchedBy = (s) => (s.analysisModel ? `\n\n<i>${tr({ ru: 'Смотрел видео', en: 'Watched by' })}: ${esc(titleOf(s.analysisModel))}</i>` : '');

/**
 * Рилс по ссылке или файлу скачан и сохранён (решение владельца 2026-11-27: замену сразу не предлагать; этап И —
 * без разбора: описания от модели здесь ещё нет). «Мои рилсы» убраны (2026-12-02): рилс лежит в теме «Рилсы» группы —
 * link ведёт туда, «Новая замена» — под ним.
 */
export function saved(s, link = null) {
  const ab = about(s);
  const kb = new InlineKeyboard();
  if (link) kb.url(tr({ ru: 'Открыть во «Входящих видео»', en: 'Open in “Inbox Videos”' }), link);
  if (s.analysis?.description_full && !ab.inline) kb.row().text(tr({ ru: 'Подробное описание', en: 'Full description' }), `desc:${s.id}`);
  return {
    text: `✅ <b>${tr({ ru: 'Рилс сохранён', en: 'Reel saved' })}</b> · ${s.reel.duration.toFixed(1)} ${tr({ ru: 'с', en: 's' })}${ab.text ? `\n${ab.text}` : ''}\n\n`
      + (link ? tr({
        ru: '<i>Замена — «Новая замена» под рилсом в теме «Входящие видео» или пульт → «Персонажи» → «Образы» → «Видеостудия».</i>',
        en: '<i>To swap: “New swap” under the reel in the “Inbox Videos” topic, or control panel → “Characters” → “Looks” → “Video Studio”.</i>',
      }) : tr({
        ru: '<i>Замена — пульт → «Персонажи» → «Образы» → «Видеостудия».</i>',
        en: '<i>To swap: control panel → “Characters” → “Looks” → “Video Studio”.</i>',
      }))
      + watchedBy(s),
    kb,
  };
}

/**
 * Короткая заметка после скачивания в группе (владелец 2026-12-06: «рилс сохранён — результат тут», кнопки «в Inbox Videos
 * к посту» и «закрыть», через 10 секунд исчезает): рилс уже лежит в теме, описание и «Новая замена» — под ним.
 * «Закрыть» добавляется само (кнопка места).
 */
export const savedNote = (link) => ({
  text: tr({ ru: '✅ <b>Рилс сохранён</b> — он в теме «Входящие видео».', en: '✅ <b>Reel saved</b> — it is in the “Inbox Videos” topic.' }),
  kb: new InlineKeyboard().url(tr({ ru: 'Во Входящие видео', en: 'To Inbox Videos' }), link),
});

/**
 * Видео прислали файлом (своё или переслали кадр из «Входящих фото») — владелец 2026-12-04: сначала разбор, как у рилса
 * (описание и кто в кадре), потом предложение положить во «Входящие видео». Без ответа через час — в «Корзину».
 */
export function videoOffer(s) {
  const ab = about(s);
  const kb = new InlineKeyboard().text(tr({ ru: 'Во «Входящие видео»', en: 'To “Inbox Videos”' }), `vkeep:${s.id}`).text(tr({ ru: 'Не нужно', en: 'No thanks' }), `vdrop:${s.id}`);
  if (s.analysis.description_full && !ab.inline) kb.row().text(tr({ ru: 'Подробное описание', en: 'Full description' }), `desc:${s.id}`);
  return {
    text: `🎬 <b>${tr({ ru: 'Видео', en: 'Video' })}</b> · ${s.reel.duration.toFixed(1)} ${tr({ ru: 'с', en: 's' })}\n${ab.text}\n\n`
      + tr({
        ru: '<b>Положить во «Входящие видео»?</b> Там по нему можно делать замену персонажа и анимацию образа.',
        en: '<b>Put it in “Inbox Videos”?</b> There you can swap a character in it and animate a look.',
      })
      + watchedBy(s),
    kb,
  };
}

/** «Новая замена»: что на видео + кнопки персонажей (нажать — выбрать, кем заменить). */
export function analysis(s) {
  const a = s.analysis;
  const ab = about(s);
  const full = a.description_full || '';
  const inline = ab.inline;
  const kb = new InlineKeyboard();
  for (const c of a.characters) kb.text(short(c.label, 40), `pick:${s.id}:${c.id}`).row();
  if (full && !inline) kb.text(tr({ ru: 'Подробное описание', en: 'Full description' }), `desc:${s.id}`);
  if (s.swaps.length) kb.text(tr({ ru: 'К заменам', en: 'To swaps' }), `select:${s.id}`);
  return {
    text: `🔁 <b>${tr({ ru: 'Новая замена', en: 'New swap' })}</b> · ${s.reel.duration.toFixed(1)} ${tr({ ru: 'с', en: 's' })}\n${reelTag(s)}\n\n${ab.text}\n\n`
      + (a.characters.length > 1
        ? tr({ ru: 'Кого заменить? Нажмите человека в кадре — можно нескольких, по очереди.', en: 'Who to replace? Tap a person in the frame — several are fine, one at a time.' })
        : tr({ ru: 'Заменить этого человека? Нажмите его.', en: 'Replace this person? Tap them.' }))
      + watchedBy(s),
    kb,
  };
}

// ── рилс: замены, промпт, модели ─────────────────────────────────────────

/**
 * «Закрыть» экранов замены (владелец 2026-12-05): в группе — rclose: экран убирается, присланное (видео, ссылка,
 * пересланный рилс) и переписка задачи — в «Корзину»; в личном чате — обычное «В меню».
 */
export const withClose = (kb, sid) => (here()?.track ? addLast(kb, tr({ ru: 'Закрыть', en: 'Close' }), `rclose:${sid}`) : withHome(kb, true));

/** Активная замена — к ней относятся ◀ ▶ и галочка одежды (по умолчанию — последняя выбранная). */
export const activeSwap = (s) => (s.swaps || []).find((w) => w.characterId === s.activeSwap) || s.swaps?.at(-1) || null;

/**
 * Экран замен — подписью к картинке образа активной замены (src/sections/reels/selection.js). looks — образы её
 * персонажа: ◀ n/N ▶ меняют образ, одежда остаётся как выбрана. Замен несколько — №1 №2: к какой относятся стрелки
 * и галочка. Без looks (кнопки под сообщением о неудаче) — без стрелок.
 */
export function selection(s, looks = []) {
  if (s.frame && !s.frame.done) return frameSelection(s, looks);
  const w = activeSwap(s);
  const multi = s.swaps.length > 1;
  const lines = s.swaps.map((x, i) => {
    const c = charById(s, x.characterId);
    const who = x.name ? `${esc(x.name)}${x.variantTitle ? ` · ${esc(x.variantTitle)}` : ''}` : tr({ ru: `фото №${i + 1}`, en: `photo #${i + 1}` });
    return `${multi ? `${x === w ? '▸ ' : ''}${i + 1}. ` : ''}${esc(short(c?.label || '?', 40))} → <b>${who}</b> · ${tr({ ru: 'одежда', en: 'outfit' })}: <b>${x.outfit === 'mine' ? tr({ ru: 'персонажа', en: "character's" }) : tr({ ru: 'из видео', en: 'from the video' })}</b>`;
  });
  const untouched = s.analysis.characters.filter((c) => !s.swaps.some((x) => x.characterId === c.id));
  const kb = new InlineKeyboard();
  const li = w ? looks.findIndex((l) => l.vid === w.vid) : -1;
  if (looks.length > 1 && li >= 0) {
    const n = looks.length;
    kb.text('◀', `rlk:${s.id}:${(li - 1 + n) % n}`).text(`${li + 1} / ${n}`, 'noop').text('▶', `rlk:${s.id}:${(li + 1) % n}`).row();
  }
  if (multi) {
    s.swaps.forEach((x, i) => kb.text(`${x === w ? '✓ ' : ''}${tr({ ru: '№', en: '#' })}${i + 1}`, `rsw:${s.id}:${x.characterId}`));
    kb.row();
  }
  if (w) kb.text(`${w.outfit === 'mine' ? '☑' : '☐'} ${tr({ ru: 'Одежда персонажа', en: "Character's outfit" })}`, `outfit:${s.id}:${w.characterId}`).row();
  for (const c of untouched) kb.text(`${tr({ ru: 'Заменить', en: 'Replace' })}: ${short(c.label, 32)}`, `pick:${s.id}:${c.id}`).row();
  kb.text(tr({ ru: 'Написать промпт', en: 'Write the prompt' }), `done:${s.id}`);
  return {
    text: `🔁 <b>${tr({ ru: 'Замена', en: 'Swap' })}</b>\n${reelTag(s)}\n${lines.join('\n')}`
      + (untouched.length ? `\n\n${tr({ ru: 'Без изменений', en: 'Unchanged' })}: ${esc(short(untouched.map((c) => c.label).join(', '), 200))}` : '')
      + `\n\n<i>${looks.length > 1 ? tr({ ru: '◀ ▶ — другой образ персонажа. ', en: '◀ ▶ — another look of the character. ' }) : ''}${multi ? tr({ ru: '№1, №2 — какую замену менять. ', en: '#1, #2 — which swap to change. ' }) : ''}`
      + tr({
        ru: '☑ Одежда персонажа — как на листе образа, ☐ — из видео.</i>',
        en: "☑ Character's outfit — as on the look sheet, ☐ — from the video.</i>",
      }),
    kb: withClose(kb, s.id),
    noHome: true,
  };
}

// ── замена в самом рилсе во «Входящих видео» (владелец 2026-12-08; кадр — src/bot/frame.js) ──────────────

/** Модель коротко, без значка: «Баланс», «Качество». */
const modelName = (key) => String(MODELS[key]?.title || key).split(' · ')[0].replace(/^[^\p{L}]+/u, '');
/** Заголовок кадра рилса: кого на кого меняем. */
export function frameHead(s) {
  const who = (s.swaps || []).map((w) => w.name).filter(Boolean);
  return `🔁 <b>${tr({ ru: 'Замена', en: 'Swap' })}</b>${who.length ? ` · ${esc(short(who.join(', '), 60))}` : ''}`;
}

/** Кого заменить — подписью к самому рилсу: люди в кадре кнопками. */
export function frameWho(s) {
  const kb = new InlineKeyboard();
  for (const c of s.analysis.characters) kb.text(short(c.label, 40), `pick:${s.id}:${c.id}`).row();
  kb.text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`);
  return {
    text: `🔁 <b>${tr({ ru: 'Новая замена', en: 'New swap' })}</b>\n${tr({ ru: 'Кого заменить? Нажмите человека.', en: 'Who to replace? Tap a person.' })}`,
    kb,
  };
}

/**
 * Экран замены в кадре рилса: картинка образа, кто → кем, галочка одежды, ◀ ▶ образы и модели с ценами. Модель нажата —
 * промпт пишется сам и сразу генерация (промпт не показываем — владелец 2026-12-08).
 */
function frameSelection(s, looks) {
  const w = activeSwap(s);
  const multi = s.swaps.length > 1;
  const lines = s.swaps.map((x, i) => {
    const c = charById(s, x.characterId);
    const who = `${esc(x.name || tr({ ru: 'фото', en: 'photo' }))}${x.variantTitle ? ` · ${esc(x.variantTitle)}` : ''}`;
    return `${multi ? `${x === w ? '▸ ' : ''}${i + 1}. ` : ''}${esc(short(c?.label || '?', 40))} → <b>${who}</b>`;
  });
  const untouched = s.analysis.characters.filter((c) => !s.swaps.some((x) => x.characterId === c.id));
  const kb = new InlineKeyboard();
  const li = w ? looks.findIndex((l) => l.vid === w.vid) : -1;
  if (looks.length > 1 && li >= 0) {
    const n = looks.length;
    kb.text('◀', `rlk:${s.id}:${(li - 1 + n) % n}`).text(`${li + 1} / ${n}`, 'noop').text('▶', `rlk:${s.id}:${(li + 1) % n}`).row();
  }
  if (multi) {
    s.swaps.forEach((x, i) => kb.text(`${x === w ? '✓ ' : ''}${tr({ ru: '№', en: '#' })}${i + 1}`, `rsw:${s.id}:${x.characterId}`));
    kb.row();
  }
  // «Другой персонаж» — снова портреты для этого человека в кадре (замена встанет на место прежней, одежда — как была).
  if (w) {
    kb.text(`${w.outfit === 'mine' ? '☑' : '☐'} ${tr({ ru: 'Одежда персонажа', en: "Character's outfit" })}`, `outfit:${s.id}:${w.characterId}`)
      .text(tr({ ru: 'Другой персонаж', en: 'Another character' }), `pick:${s.id}:${w.characterId}`).row();
  }
  for (const c of untouched) kb.text(`${tr({ ru: 'Заменить', en: 'Replace' })}: ${short(c.label, 32)}`, `pick:${s.id}:${c.id}`).row();
  const opts = options(s.reel.duration).filter((o) => o.available);
  for (const o of opts) kb.text(`${modelName(o.key)} · ${cred(o.usd)}`, `rgo:${s.id}:${o.key}`);
  kb.row().text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`);
  const rec = recommend(s.analysis, s.swaps.length);
  return {
    text: `🔁 <b>${tr({ ru: 'Замена', en: 'Swap' })}</b>\n${lines.join('\n')}`
      + (untouched.length ? `\n${tr({ ru: 'Без изменений', en: 'Unchanged' })}: ${esc(short(untouched.map((c) => c.label).join(', '), 150))}` : '')
      + `\n\n${tr({ ru: 'Нажмите модель — запущу сразу, около 5 минут.', en: 'Tap a model — I start right away, about 5 minutes.' })}`
      + (opts.some((o) => o.key === rec.key) && opts.length > 1 ? `\n${tr({ ru: 'Совет', en: 'Tip' })}: <b>${modelName(rec.key)}</b> — ${rec.why}.` : '')
      + `\n<i>${looks.length > 1 ? tr({ ru: '◀ ▶ — другой образ. ', en: '◀ ▶ — another look. ' }) : ''}${multi ? tr({ ru: '№ — какую замену менять. ', en: '# — which swap to change. ' }) : ''}`
      + tr({ ru: '☑ — одежда персонажа, ☐ — из видео.</i>', en: "☑ — character's outfit, ☐ — from the video.</i>" }),
    kb,
  };
}

/** Шаг генерации в кадре рилса (без таймера: правок в группе мало). */
export const frameStatus = (s, state) => `${frameHead(s)} · ${esc(modelName(s.job?.model))}\n⏳ ${STATE_RU[state] || state || tr({ ru: 'создаю задачу', en: 'creating the task' })}\n`
  + tr({ ru: '<i>Обычно 2–6 минут — видео встанет сюда, на место рилса.</i>', en: '<i>Usually 2–6 minutes — the video will take the reel’s place.</i>' });

/** Неудача в кадре рилса: коротко — что не вышло и списаны ли деньги. */
export const frameFailed = (s, why, paid = 0) => `✗ <b>${tr({ ru: 'Замена не получилась', en: "The swap didn't work out" })}</b>\n${esc(short(String(why), 400))}\n${moneyLine(paid)}`;

/** Промпт (целиком, если влезает), цены моделей, рекомендация. */
export function menu(s) {
  const rec = recommend(s.analysis, s.swaps.length);
  const opts = options(s.reel.duration);
  const kb = new InlineKeyboard();
  const lines = opts.map((o) => {
    if (!o.available) return `<s>${o.title}</s> — ${tr({ ru: 'недоступно', en: 'unavailable' })}: ${o.reason}`;
    kb.text(`${o.title.split(' · ')[1].replace('Seedance ', '')} · ${cred(o.usd)}`, `model:${s.id}:${o.key}`).row();
    return `${o.title} — <b>${cred(o.usd)}</b>${o.key === rec.key ? ' ⭐' : ''}`;
  });
  const p = s.prompt;
  const full = p.text.length <= FULL_FITS;
  kb.text(tr({ ru: 'Изменить промпт', en: 'Edit prompt' }), `edit:${s.id}`).text(tr({ ru: 'Переписать', en: 'Rewrite' }), `rewrite:${s.id}`).row();
  if (!full) kb.text(tr({ ru: 'Промпт целиком', en: 'Full prompt' }), `fullprompt:${s.id}`);
  kb.text(tr({ ru: 'К заменам', en: 'To swaps' }), `select:${s.id}`);
  withClose(kb, s.id);
  const shown = full ? p.text : `${p.text.slice(0, PROMPT_PREVIEW)}…`;
  return {
    text: `✍️ <b>${tr({ ru: 'Промпт для Seedance', en: 'Prompt for Seedance' })}</b> · ${p.mode === 'edit' ? tr({ ru: 'режим edit', en: 'edit mode' }) : tr({ ru: 'режим reference', en: 'reference mode' })} · ${tr({ ru: `${p.text.length} знаков`, en: `${p.text.length} characters` })}`
      + `${p.edited ? tr({ ru: ' · изменён вами', en: ' · edited by you' }) : p.model ? ` · ${esc(titleOf(p.model))}` : ''}\n${reelTag(s)}\n`
      + `<blockquote expandable>${esc(shown)}</blockquote>\n`
      + (p.notes ? `⚠️ ${esc(p.notes)}\n\n` : '\n')
      + `💰 <b>${tr({ ru: 'Модели', en: 'Models' })}</b> · 480p · ${tr({ ru: 'видео', en: 'video' })} ${s.reel.duration.toFixed(1)} ${tr({ ru: 'с', en: 's' })}\n${lines.join('\n')}\n\n`
      + `⭐ ${tr({ ru: 'Рекомендую', en: 'I recommend' })} <b>${MODELS[rec.key].title.split(' · ')[1]}</b>: ${rec.why}.`,
    kb,
  };
}

/** Подтверждение запуска с ценой и балансом. */
export function confirm(s, key, balanceUsd) {
  const o = options(s.reel.duration).find((x) => x.key === key);
  const enough = balanceUsd == null || balanceUsd >= o.usd;
  const kb = new InlineKeyboard();
  if (enough) kb.text(tr({ ru: 'Запустить', en: 'Run' }), `go:${s.id}:${key}`);
  kb.text(tr({ ru: 'Назад', en: 'Back' }), `menu:${s.id}`);
  withClose(kb, s.id);
  return {
    text: tr({ ru: `🚀 Запустить <b>${o.title}</b>?`, en: `🚀 Run <b>${o.title}</b>?` }) + `\n${reelTag(s)}\n\n`
      + tr({
        ru: `Цена ≈ <b>${cred(o.usd)}</b> — оплачивается вход + результат, ${o.billable.toFixed(0)} с.\n`,
        en: `Price ≈ <b>${cred(o.usd)}</b> — you pay for the input + the result, ${o.billable.toFixed(0)} s.\n`,
      })
      + (balanceUsd == null
        ? tr({ ru: 'Баланс kie.ai узнать не удалось.', en: "Couldn't get the kie.ai balance." })
        : tr({ ru: `Баланс kie.ai: ${cred(balanceUsd)}.`, en: `kie.ai balance: ${cred(balanceUsd)}.` }))
      + (enough ? '' : tr({ ru: '\n\n❗ Баланса не хватает — пополните kie.ai.', en: '\n\n❗ Not enough balance — top up kie.ai.' })),
    kb,
  };
}

/**
 * Не скачалось или не подготовилось (владелец 2026-12-04): ОДНО сообщение — почему и что делать. what — 'рилс' |
 * 'пост'; url — ссылка (кнопка «Открыть в Instagram»: сообщение со ссылкой бот удаляет). Без ссылки — видео файлом.
 * noKey — у хозяина места нет ключа kie.ai с балансом (этап Е): качали только через yt-dlp — вместо «скоро заработает»
 * подсказка, что ключ открывает скачивание и таких ссылок, и кнопка в личный чат с ботом.
 */
export function downloadFailed(e, what = 'рилс', url = null, { noKey = false } = {}) {
  const why = String(e?.why || e?.message || e || '').replace(/^(Не удалось скачать|Download failed):\s*/, '').replace(/\s*(Пришлите видео файлом|Send the video as a file)\.?$/, '').replace(/[.\s]+$/, '');
  const kb = new InlineKeyboard();
  if (url) kb.url(tr({ ru: 'Открыть в Instagram', en: 'Open in Instagram' }), url);
  if (!url) {
    return {
      text: tr({
        ru: `✗ <b>Видео не подготовилось</b>\nПричина: ${esc(why)}.\n\nПришлите его ещё раз.`,
        en: `✗ <b>The video couldn't be prepared</b>\nReason: ${esc(why)}.\n\nPlease send it again.`,
      }),
      kb: withHome(kb),
    };
  }
  const reason = e?.adult
    ? tr({
      ru: 'Instagram отдаёт его только тем, кто вошёл в аккаунт — скорее всего, сам Instagram пометил этот аккаунт как 18+.',
      en: 'Instagram only serves it to logged-in users — most likely Instagram marked this account as 18+.',
    })
    : tr({ ru: `Причина: ${esc(why)}.`, en: `Reason: ${esc(why)}.` });
  const todo = what === 'пост'
    ? tr({
      ru: 'Скачайте видео или фото из поста у себя и пришлите сюда файлом: видео положу во «Входящие видео», фото — во «Входящие фото».',
      en: 'Download the video or photo from the post yourself and send it here as a file: I will put a video in “Inbox Videos” and a photo in “Inbox Photos”.',
    })
    : tr({
      ru: 'Скачайте рилс у себя и пришлите сюда видеофайлом — дальше всё как обычно.',
      en: 'Download the reel yourself and send it here as a video file — then everything goes as usual.',
    });
  const keyLink = noKey && !e?.permanent ? botLink('key') : '';
  if (keyLink) kb.row().url(tr({ ru: 'Добавить ключ kie.ai', en: 'Add a kie.ai key' }), keyLink);
  const soon = e?.permanent ? '' : noKey ? tr({
    ru: '\n\n<i>С ключом kie.ai бот скачивает и такие ссылки — хозяин группы добавляет ключ в личном чате с ботом.</i>',
    en: '\n\n<i>With a kie.ai key the bot downloads such links too — the group owner adds the key in a private chat with the bot.</i>',
  }) : tr({
    ru: '\n\n<i>Скоро такие ссылки будут скачиваться нормально — работаем над этим.</i>',
    en: '\n\n<i>Soon such links will download fine — we are working on it.</i>',
  });
  const noun = what === 'пост' ? tr({ ru: 'пост', en: 'post' }) : tr({ ru: what, en: 'reel' });
  return { text: tr({ ru: `✗ <b>Не получилось скачать ${noun}</b>`, en: `✗ <b>Couldn't download the ${noun}</b>` }) + `\n${reason}\n\n<b>${todo}</b>${soon}`, kb: withHome(kb) };
}

/** Статус генерации. time: false — без времени в тексте (его показывает живой статус, src/bot/live.js). */
export function status(s, state, { time = true } = {}) {
  const m = MODELS[s.job.model];
  const t = Date.now() - (s.job.startedAt || Date.now());
  const queued = (state === 'waiting' || state === 'queuing') && t > LONG_QUEUE_MS;
  return `⏳ <b>${m.title}</b>\n${reelTag(s)}\n${STATE_RU[state] || state || tr({ ru: 'создаю задачу', en: 'creating the task' })}${time ? ` · ${mmss(t)}` : ''}\n\n`
    + (queued ? tr({ ru: '<i>kie.ai дольше обычного отвечает «в очереди» — так бывает при нагрузке, бот ждёт сам. ', en: '<i>kie.ai is saying “in queue” longer than usual — it happens under load, the bot keeps waiting by itself. ' })
      : tr({ ru: '<i>Обычно 2–6 минут. Можно присылать новый рилс — эта генерация дойдёт сама. ', en: '<i>Usually 2–6 minutes. You can send a new reel — this generation will finish on its own. ' }))
    + tr({ ru: 'Если что-то пойдёт не так — пришлю отдельное сообщение.</i>', en: "If something goes wrong, I'll send a separate message.</i>" });
}

/** Кто на кого заменён — строками (для подписи готового видео). swaps — снимок замен этого видео. */
export const swapLines = (swaps) => (swaps || [])
  .map((w) => `${esc(w.label || '?')} → ${esc(w.name || tr({ ru: 'фото', en: 'photo' }))}${w.variantTitle ? ` · ${esc(w.variantTitle)}` : ''}${w.outfit === 'mine' ? tr({ ru: ' (одежда персонажа)', en: " (character's outfit)" }) : ''}`)
  .join('\n');

export function result(s, r) {
  const m = MODELS[r.model];
  const inFrame = !!s.frame && !s.frame.done;
  return {
    caption: `✅ <b>${m.title}</b> · 480p${inFrame ? '' : `\n${reelTag(s)}`}\n${costLine(r.usd, r.seconds) || `⏱ ${r.seconds} ${tr({ ru: 'с', en: 's' })}`}\n${swapLines(r.swaps)}`
      + `\n${hdHint()}`,
    // Без «Другая модель» и «Новая замена» (владелец 2026-12-04): новая замена — кнопкой под рилсом во «Входящие видео».
    // Старые кнопки menu:/fresh: в уже отправленных сообщениях работают как раньше.
    kb: withHome(addHd(new InlineKeyboard(), s.id, r, s.reel?.duration).text(tr({ ru: 'Новый рилс', en: 'New reel' }), `new:${s.id}`)),
  };
}

/** Имя файла готового видео: кого вставили — чей рилс — модель — номер [— 1080p]. */
export const resultFileName = (s, r, hd = false) => fileName([
  (r.swaps || []).map((w) => w.name || tr({ ru: 'фото', en: 'photo' })).join(', ') || tr({ ru: 'замена', en: 'swap' }),
  s.reel?.source?.author,
  (MODELS[r.model]?.title || r.model).split(' · ').pop(),
  `${tr({ ru: '№', en: '#' })}${r.n}`, hd ? '1080p' : '',
]);

/**
 * Неудача генерации — новым сообщением (bot/notify.js). paid — сколько списано ($), null — неизвестно.
 * retry — видео готово, но до бота не дошло: «Забрать видео ещё раз» без новой оплаты.
 * saved — видео в «Готовых», не дошло только сообщение с ним.
 */
export function failed(s, why, { paid = 0, retry = false, saved = false } = {}) {
  const kb = new InlineKeyboard();
  if (retry) kb.text(tr({ ru: 'Забрать видео ещё раз', en: 'Fetch the video again' }), `refetch:${s.id}`).row();
  if (s.prompt) kb.text(tr({ ru: 'К выбору модели', en: 'To model choice' }), `menu:${s.id}`);
  return {
    text: `${saved || retry ? tr({ ru: '⚠️ <b>Видео не дошло</b>', en: "⚠️ <b>The video didn't arrive</b>" }) : tr({ ru: '✗ <b>Замена в рилсе не получилась</b>', en: "✗ <b>The reel swap didn't work out</b>" })}\n${reelTag(s)}\n${esc(why)}\n\n${moneyLine(paid)}`,
    kb,
  };
}

// ── рилс уже есть ─────────────────────────────────────────────────────────────

/** Прислали ссылку на рилс, который уже есть: открыть его в «Рилсах» (link) или скачать заново. */
export const sameReel = (s, link = null) => ({
  text: tr({ ru: '📂 <b>Этот рилс уже есть</b>', en: '📂 <b>This reel is already saved</b>' }) + tr({ ru: ` — от ${when(s.createdAt)}, `, en: ` — from ${when(s.createdAt)}, ` })
    + `${s.results?.length ? tr({ ru: `готовых видео: ${s.results.length}`, en: `finished videos: ${s.results.length}` }) : tr({ ru: 'готовых видео пока нет', en: 'no finished videos yet' })}.\n${esc(short(what(s), 200))}\n\n`
    + (s.analysis
      ? tr({ ru: 'Описание и персонажи сохранены — скачивать и смотреть заново не нужно.', en: 'The description and characters are saved — no need to download and analyze it again.' })
      : tr({ ru: 'Он уже скачан — скачивать заново не нужно.', en: 'It is already downloaded — no need to download it again.' })),
  kb: (link ? new InlineKeyboard().url(tr({ ru: 'Открыть во «Входящих видео»', en: 'Open in “Inbox Videos”' }), link).row() : new InlineKeyboard()).text(tr({ ru: 'Скачать заново', en: 'Download again' }), `redl:${s.id}`),
});

/** «Изменить промпт»: просьба прислать свой текст (вместо экрана промпта), «Назад» — к экрану промпта. */
export const askOwnPrompt = (s) => ({
  text: `✏️ <b>${tr({ ru: 'Свой промпт', en: 'Your own prompt' })}</b>\n${reelTag(s)}\n\n`
    + tr({
      ru: 'Пришлите новый текст промпта одним сообщением (до 20 000 знаков). Ссылка или видео вместо этого — это новый рилс.',
      en: 'Send the new prompt text in one message (up to 20,000 characters). A link or a video instead of that is a new reel.',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Назад', en: 'Back' }), `menu:${s.id}`),
});
