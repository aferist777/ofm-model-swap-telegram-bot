// «1080p» — апскейл готового видео KIE Upscale (решение владельца 2026-11-28; 26.11 апскейл не делали — сервис лежал,
// 28.11 проверили: 6 с → 1080×1920 за 26 с, $0.045, звук сохраняет). Topaz не берём — снова падал по таймауту.
// Работает и для замены в рилсе (сессия 'reel'), и для анимации ('anim'): готовое видео — s.results[n].
// Задача — в сессии (s.hdJob: n, statusId, taskId), не в s.job: генерация и 1080p друг другу не мешают.
// Готовый файл лежит рядом с видео (<имя>-1080p.mp4), в результате — r.hd. Повторное нажатие присылает тот же файл
// бесплатно (с диска или по file_id из Telegram). 1080p — только час после генерации (hd/views.js → hdOpen). Безопасно после перезапуска: задачу на kie.ai бот дождётся (resume).
// Готовое стоит на месте рилса во «Входящих видео» (владелец 2026-12-08; s.hdJob.frame): шаги — в подписи рилса, готовый
// 1080p сразу уходит в «Готовые видео» (с рилсом-референсом, без 480p), рилс снова свободен с «✅ Использовано»;
// не вышло — готовое 480p снова с кнопками, причина заметкой.
import * as store from '../../core/store.js';
import * as files from '../../core/files.js';
import * as frame from '../../bot/frame.js';
import * as group from '../../bot/group.js';
import * as sd from '../../kie/seedance.js';
import { download } from '../../core/draw.js';
import { sendFile, available, knownSize } from '../../bot/media.js';
import { withDecision, asked, inTask, finishTask } from '../../bot/tasks.js';
import { HTML, edit, TG_UPLOAD_LIMIT } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import { notifyFail } from '../../bot/notify.js';
import * as reelViews from '../reels/views.js';
import * as animViews from '../anim/views.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

const HD_WAIT_MS = 30 * 60 * 1000;

export const resultOf = (s, n) => (s?.results || []).find((x) => x.n === Number(n));
const keyOf = (r) => r.r2Key || r.key;
const withSuffix = (p) => String(p).replace(/\.mp4$/i, '-1080p.mp4');

/** Чей это рилс / образ — строкой (замена или анимация). */
export const tagOf = (s) => (s.kind === 'anim' ? animViews.lookTag(s) : reelViews.reelTag(s));
const titleOf = (s, r) => (s.kind === 'anim' ? `${tr({ ru: 'анимация', en: 'animation' })} · ${sd.ANIM_TITLE[r.model] || r.model}` : sd.MODELS[r.model]?.title || r.model);
const fileNameOf = (s, r) => (s.kind === 'anim' ? animViews.animFileName(s, r, true) : reelViews.resultFileName(s, r, true));

/**
 * Прислать готовый 1080p файлом ответом на replyTo (больше 50 МБ — ссылкой «скачать» на сутки). Пока не сохранён —
 * с «Сохранить» (в «Готовые видео» группы, ответом на своё видео) и «Не нужно» (src/bot/tasks.js).
 */
export async function sendHd(api, s, r, replyTo) {
  const caption = views.caption(r.hd, titleOf(s, r), tagOf(s), r.usd);
  const ref = `h${r.n}`;
  const kb = r.hd.decision === 'saved' ? undefined : withDecision(undefined, s.id, ref);
  // Файл мог уже уйти с диска (уборка через час) — тогда он уходит по file_id из Telegram.
  const m = available(r.hd.file) && (knownSize(r.hd.file) || Infinity) <= TG_UPLOAD_LIMIT
    ? await sendFile(api, s.chatId, r.hd.file, { filename: fileNameOf(s, r), caption, replyTo, kb })
    : await api.sendMessage(s.chatId, `${caption}\n\n${tr({ ru: 'Файл больше 50 МБ', en: 'The file is over 50 MB' })} — ${await files.longLinkHtml(r.hd.r2Key)}`,
      { ...HTML, reply_markup: kb, ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}) });
  if (kb) asked(s.id, ref, m);
  return m;
}

/** Шапка рилса в его подписи, пока там идёт 1080p: кого на кого меняли. */
export const frameHeadOf = (s) => (s.kind === 'anim' ? animViews.lookTag(s) : reelViews.frameHead(s));

/**
 * 1080p готов, готовое стоит на месте рилса: в «Готовые видео» (с рилсом-референсом), 480p больше не ждёт решения,
 * рилс снова свободен. Не вышло — готовое 480p снова с кнопками («1080p» ещё раз — без новой оплаты).
 */
export async function saveHdInFrame(api, sid, n) {
  const s0 = store.load(sid);
  const r0 = resultOf(s0, n);
  if (!r0?.hd || !frame.holds(s0)) return;
  await frame.working(api, sid, `${frameHeadOf(s0)}\n${tr({ ru: '💾 Сохраняю 1080p в «Готовые видео»…', en: '💾 Saving 1080p to “Ready Videos”…' })}`);
  let rec = null;
  try { rec = await group.publishHd(api, s0, r0); } catch (e) { console.error('[hd] не выложен:', e); }
  if (!rec) {
    return frame.resultBack(api, sid, tr({
      ru: '✗ <b>1080p готов, но не сохранился</b> — нажмите «1080p» ещё раз: без новой оплаты.',
      en: '✗ <b>1080p is ready but was not saved</b> — tap “1080p” again: no new charge.',
    }));
  }
  store.update(sid, (x) => {
    const y = resultOf(x, n);
    if (!y?.hd) return;
    y.hd.decision = 'saved';
    if (!y.decision) y.decision = 'upscaled'; // 480p не сохраняли — вместо него 1080p
  });
  return finishTask(api, sid); // разобрано — рилс свободен, с «✅ Использовано» (frame.settle)
}

/** Апскейл s.hdJob: создать задачу (если ещё нет), дождаться, сохранить, прислать файл. */
export async function runHd(api, sid) {
  let s = store.load(sid);
  const job = s?.hdJob;
  if (!job) return;
  const r = resultOf(s, job.n);
  const tag = tagOf(s);
  // В рилсе (job.frame) шаги — в его подписи, неудача — готовое 480p снова с кнопками и причина заметкой.
  const inFrame = !!job.frame;
  const show = (text) => (inFrame ? void frame.working(api, sid, text) : live(api, s.chatId, job.statusId, text, { startedAt: job.startedAt }));
  const say = (text) => (inFrame ? undefined : edit(api, s.chatId, job.statusId, text));
  const fail = (why, paid) => {
    store.update(sid, (x) => { x.hdJob = null; });
    const v = views.failed(sid, r || { n: job.n }, why, paid);
    if (inFrame) return frame.resultBack(api, sid, v.text);
    return notifyFail(api, s.chatId, job.statusId, v);
  };
  if (!r) return fail(tr({ ru: 'Готовое видео не найдено — возможно, рилс удалили.', en: 'The finished video was not found — the reel may have been deleted.' }), 0);
  // Живой статус «⏳ 1080p…»: текст шага и «печатает…», пока идёт апскейл (src/bot/live.js); «готов» — обычной правкой.
  show(inFrame ? views.frameWorking(r, s.reel?.duration, frameHeadOf(s)) : views.working(r, s.reel?.duration, tag));

  // Запасной путь (владелец 2026-12-06): апскейл не взял видео по ссылке kie.ai — та же задача ссылкой из R2;
  // s.hdJob.viaR2 — второй раз не повторяем; после задачи объект в R2 удаляется.
  const key = keyOf(r);
  const viaR2Now = () => !!store.load(sid)?.hdJob?.viaR2;
  const attempt = (viaR2) => sd.runWithRetry(async () => sd.upscale(viaR2 ? await files.r2Link(key, HD_WAIT_MS + 30 * 60_000) : await files.link(key), views.HD), {
    every: 5000,
    onTask: (taskId) => store.update(sid, (x) => { if (x.hdJob) Object.assign(x.hdJob, { taskId }, viaR2 && x.hdJob.startedAt ? {} : { startedAt: Date.now() }); }),
    onRetry: (n, ms) => show(views.busy(tag, n, ms)),
  });
  const viaR2Again = (why) => {
    console.warn(`[hd] ${sid}: ${why} — повторяю ссылкой R2`);
    store.update(sid, (x) => { if (x.hdJob) Object.assign(x.hdJob, { taskId: null, viaR2: true }); });
    return attempt(true);
  };
  const release = () => { if (viaR2Now()) files.releaseR2([key]); };
  let st;
  try {
    if (job.taskId) st = await sd.wait(job.taskId, { every: 5000, timeout: HD_WAIT_MS });
    else {
      try { st = await attempt(false); } catch (e) {
        if (!files.retryViaR2({ code: e.code, message: e.message })) throw e;
        st = await viaR2Again(`kie.ai не принял задачу (${e.message})`);
      }
    }
    if (st.state !== 'success' && files.retryViaR2({ viaR2: viaR2Now(), credits: st.credits, message: `${st.failMsg || ''} ${st.failCode || ''}` })) {
      st = await viaR2Again(`KIE Upscale: ${st.failMsg || st.failCode || 'отказ'}`);
    }
  } catch (e) {
    console.error('[hd]', e.message);
    release();
    // Задача не создалась — денег не списано; создалась, но не дождались — неизвестно.
    return fail(`KIE Upscale: ${e.message}`, store.load(sid)?.hdJob?.taskId ? null : 0);
  }
  release();
  if (st.state !== 'success') {
    return fail(`KIE Upscale: ${st.failMsg || tr({ ru: 'без объяснения причины', en: 'no reason given' })}${st.failCode ? tr({ ru: ` (код ${st.failCode})`, en: ` (code ${st.failCode})` }) : ''}`, st.usd);
  }

  try {
    const file = await download(st.urls[0], withSuffix(r.file));
    const r2Key = withSuffix(keyOf(r));
    files.keep(r2Key, file);
    const hd = { file, r2Key, taskId: store.load(sid)?.hdJob?.taskId || job.taskId, usd: st.usd, seconds: st.seconds, at: new Date().toISOString(), ...(viaR2Now() ? { viaR2: true } : {}) };
    s = store.update(sid, (x) => {
      const y = resultOf(x, job.n);
      if (y) y.hd = hd;
      x.hdJob = null;
      x.spent = { ...(x.spent || {}), upscale: (x.spent?.upscale || 0) + st.usd };
    });
  } catch (e) {
    console.error('[hd] не забран:', e);
    return fail(tr({ ru: `1080p готов на kie.ai, но до бота не дошёл: ${e.message}`, en: `1080p is ready on kie.ai, but it did not reach the bot: ${e.message}` }), st.usd);
  }

  if (inFrame) return saveHdInFrame(api, sid, job.n);
  try {
    await say(views.done(st));
    const done = resultOf(s, job.n);
    await sendHd(api, s, done, job.statusId);
  } catch (e) {
    console.error('[hd] не отправлен:', e);
    await notifyFail(api, s.chatId, job.statusId, views.failed(sid, r, tr({ ru: `1080p сохранён, но Telegram его не принял: ${e.description || e.message}. Нажмите «1080p» ещё раз — файл придёт без новой оплаты.`, en: `1080p is saved, but Telegram did not accept it: ${e.description || e.message}. Press “1080p” again — the file will arrive without a new charge.` }), st.usd));
  }
}

/** После перезапуска: дождаться начатых 1080p; не успевшие начаться — снять (денег за них не списано). */
export function resume(api) {
  for (const s of store.all()) {
    if (!s.hdJob) continue;
    if (s.hdJob.taskId) { console.log(`[resume] 1080p ${s.id} (${s.hdJob.taskId})`); void inTask(s, () => runHd(api, s.id)); continue; }
    const { statusId, frame: inFrame } = s.hdJob;
    store.update(s.id, (x) => { x.hdJob = null; });
    if (inFrame) {
      void inTask(s, () => frame.resultBack(api, s.id, tr({ ru: 'Бот перезапускался — 1080p не успел начаться, деньги не списаны. Нажмите «1080p» ещё раз.', en: 'The bot was restarting — 1080p did not get to start, no money was charged. Press “1080p” again.' }))).catch(() => {});
      continue;
    }
    if (statusId) void edit(api, s.chatId, statusId, tr({ ru: 'Бот перезапускался — 1080p не успел начаться, деньги не списаны. Нажмите «1080p» ещё раз.', en: 'The bot was restarting — 1080p did not get to start, no money was charged. Press “1080p” again.' }));
  }
}
