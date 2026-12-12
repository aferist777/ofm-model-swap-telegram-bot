// «1080p» под готовым видео — экраны. Кнопка — у замены в рилсе и у анимации (результат, «Готовые», «Видео (N)»).
// tag — строка «чей это рилс / образ» от раздела видео (reels/anim), чтобы эти экраны не зависели от них.
import { InlineKeyboard } from 'grammy';
import { estimateUpscale } from '../../kie/seedance.js';
import { esc, cred, costLine } from '../../bot/ui.js';
import { moneyLine } from '../../bot/notify.js';
import { tr } from '../../core/i18n.js';
import { available } from '../../bot/media.js';

export const HD = '1080P';

/** Длина готового видео, с: у анимации — своя, у замены — как у рилса (reelSeconds — когда сессии под рукой нет). */
export const seconds = (r, reelSeconds = 0) => Number(r.duration || reelSeconds || 0);
export const price = (r, reelSeconds) => estimateUpscale(seconds(r, reelSeconds), HD);

// 1080p — только час после генерации (владелец 2026-12-06: «1080p доступно только в течение часа. не сделал —
// проебался»): через час видео удаляется с диска бота (src/core/cleanup.js), а kie.ai апскейлит только по ссылке.
export const HD_WINDOW_MS = 60 * 60 * 1000;

/** Можно ли нажать 1080p: уже сделан — пока файл есть у бота или в Telegram; не делали — час после генерации. */
export const hdOpen = (r, now = Date.now()) => (r?.hd
  ? available(r.hd.file)
  : !!r?.at && now - Date.parse(r.at) < HD_WINDOW_MS);

/** Строка под готовым видео. */
export const hdHint = () => tr({ ru: '<i>1080p можно заказать в течение часа после генерации.</i>', en: '<i>1080p can be ordered within an hour after generation.</i>' });

/** Кнопка: ещё не делали — с ценой; уже есть — прислать готовый файл (бесплатно). */
export const hdButton = (sid, r, reelSeconds) =>
  [r.hd ? tr({ ru: '1080p — файл', en: '1080p — file' }) : `1080p · ${cred(price(r, reelSeconds))}`, `hd:${sid}:${r.n}`];

/** Кнопка 1080p в клавиатуру — только пока можно (hdOpen). */
export const addHd = (kb, sid, r, reelSeconds) => (hdOpen(r) ? kb.text(...hdButton(sid, r, reelSeconds)) : kb);

/** Убрать кнопку 1080p из клавиатуры сообщения (markup — reply_markup из Telegram) или null, если её там нет. */
export function withoutHd(markup) {
  const rows = markup?.inline_keyboard;
  if (!rows?.some((row) => row.some((b) => /^hd:/.test(b.callback_data || '')))) return null;
  return { inline_keyboard: rows.map((row) => row.filter((b) => !/^hd:/.test(b.callback_data || ''))).filter((row) => row.length) };
}

export const working = (r, reelSeconds, tag) =>
  `⏳ <b>1080p</b> · KIE Upscale · ≈ ${cred(price(r, reelSeconds))}\n${tag}\n`
  + tr({
    ru: '<i>Обычно до минуты — файл придёт ответом сюда. Если сервис занят, бот повторит сам.</i>',
    en: '<i>Usually up to a minute — the file will arrive here as a reply. If the service is busy, the bot will retry by itself.</i>',
  });

/** 1080p в самом рилсе (готовое на месте рилса, владелец 2026-12-08): head — шапка рилса, шаг в подписи, потом «Готовые видео». */
export const frameWorking = (r, reelSeconds, head) => `${head ? `${head}\n` : ''}⏳ <b>1080p</b> · KIE Upscale · ≈ ${cred(price(r, reelSeconds))}\n`
  + tr({
    ru: '<i>Обычно до минуты — потом сразу в «Готовые видео» вместе с рилсом.</i>',
    en: '<i>Usually up to a minute — then straight to “Ready Videos” together with the reel.</i>',
  });

export const busy = (tag, n, ms) =>
  `⏳ <b>1080p</b> · KIE Upscale\n${tag}\n` + tr({
    ru: `Сервис апскейла занят — повторю через ${Math.round(ms / 1000)} с (попытка ${n + 1}). Деньги не списаны.`,
    en: `The upscale service is busy — I will retry in ${Math.round(ms / 1000)} s (attempt ${n + 1}). No money was charged.`,
  });

export const done = (st) => tr({ ru: `✅ 1080p готов за ${st.seconds} с — файл ниже.`, en: `✅ 1080p is ready in ${st.seconds} s — the file is below.` });

/** Подпись 1080p: цена апскейла и — если известна цена самого видео (videoUsd) — сколько вместе. */
export const caption = (hd, title, tag, videoUsd = null) =>
  `📐 <b>1080p</b> · ${esc(title)}\n${tag}\n${costLine(hd.usd, hd.seconds, tr({ ru: 'Стоимость 1080p', en: '1080p cost' })) || `⏱ ${hd.seconds} ${tr({ ru: 'с', en: 's' })}`}`
  + (Number.isFinite(videoUsd) && Number.isFinite(hd.usd) ? `\n${costLine(videoUsd + hd.usd, null, tr({ ru: 'Всего с видео', en: 'Total with the video' }))}` : '');

export const failed = (sid, r, why, paid) => ({
  text: `${tr({ ru: '✗ <b>1080p не получился</b>', en: '✗ <b>1080p failed</b>' })}\n${esc(why)}\n\n${moneyLine(paid)}`,
  kb: new InlineKeyboard().text(tr({ ru: '1080p ещё раз', en: '1080p again' }), `hd:${sid}:${r.n}`),
});
