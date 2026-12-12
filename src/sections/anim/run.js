// Раздел «Анимация образа» — долгий шаг: видео Seedance 2.5 / 2.5 Flash (вместо Grok, решение владельца 2026-11-26).
// Сессия kind 'anim' — с карточки образа. Лист образа — референс персонажа (@Image1), не первый кадр; промпт
// пользователя уходит как есть, спереди бот добавляет блок REFERENCE. Звук — от Seedance. Без видео на входе.
// Настройки запуска копируются в s.job.anim — правки на карточке во время генерации её не меняют.
// Файлы — tmp/anims/<сессия>/, копии в R2 — anims/<сессия>/.
import fs from 'node:fs';
import path from 'node:path';
import * as store from '../../core/store.js';
import * as files from '../../core/files.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { download } from '../../core/draw.js';
import { wait, animate as animateLook } from '../../kie/seedance.js';
import { animPrompt } from '../../prompts/anim.js';
import { sendFile } from '../../bot/media.js';
import { withDecision, asked, inTask, dropFromTrail } from '../../bot/tasks.js';
import { HTML, edit, TG_UPLOAD_LIMIT } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import { notifyFail, noticeLongWait, WAIT_LIMIT_MS } from '../../bot/notify.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

// Листы задачи в R2 (запасной путь) живут, пока бот ждёт задачу, — потом удаляются в любом случае.
const R2_HOLD_MS = WAIT_LIMIT_MS + 30 * 60_000;

/**
 * Убрать из чата сообщения пользователя с промптом этой анимации (s.promptMsgs, владелец 2026-12-05): видео пришло или
 * на карточке нажали «Назад». Промпт остаётся в подписи готового видео.
 */
export async function dropPromptMsgs(api, sid) {
  const s = store.load(sid);
  const ids = s?.promptMsgs || [];
  if (!ids.length) return;
  await api.deleteMessages(s.chatId, ids).catch(() => {});
  dropFromTrail(sid, ids);
  store.update(sid, (x) => { x.promptMsgs = []; });
}

/** Полный промпт, который уйдёт в Seedance: REFERENCE + промпт пользователя. */
export function animFullPrompt(s, a = s.anim) {
  const cv = chars.variant(s.charId, s.vid);
  if (!cv || cv.variant.deleted) throw new Error(tr({ ru: 'образ удалён из базы', en: 'the look was deleted from the database' }));
  return animPrompt({ userPrompt: a.prompt, layout: { v3: 3, v2: 2, v1: 1 }[chars.lookKind(cv.variant)], tattoos: chars.lookTattoos(cv) });
}

/**
 * Видео Seedance по образу: создаёт задачу (если ещё нет), ждёт, присылает. Безопасно вызывать после перезапуска.
 * Оповещения — как у замены в рилсе (bot/notify.js): неудача новым сообщением со звуком и строкой про деньги,
 * долгая задача — сообщение через 30 минут, через 6 часов бот перестаёт ждать; видео готово, но до бота не дошло —
 * «Забрать видео ещё раз» (та же задача, без новой оплаты).
 */
export async function runAnimation(api, sid) {
  let s = store.load(sid);
  const a = s.job.anim;
  // Сообщение статуса запоминаем сразу: после сохранения результата s.job уже null.
  const { chatId } = s;
  const { messageId } = s.job;
  const say = (t, kb) => edit(api, chatId, messageId, t, kb);
  const fail = (why, opts) => notifyFail(api, chatId, messageId, views.animFailed(store.load(sid) || s, why, opts));
  const stop = (extra = {}) => store.update(sid, (x) => { x.job = null; x.step = 'confirm_video'; Object.assign(x, extra); });
  // Запасной путь (владелец 2026-12-06): Seedance не взял листы по ссылке kie.ai — та же задача ссылками из R2
  // (как у замены в рилсе, src/sections/reels/run.js). s.job.r2Keys — что удалить из R2 после задачи.
  const release = () => files.releaseR2(store.load(sid)?.job?.r2Keys || []);
  const start = async (viaR2) => {
    const cur = store.load(sid);
    const cv = chars.variant(cur.charId, cur.vid);
    if (!cv || cv.variant.deleted) throw new Error(tr({ ru: 'образ удалён из базы', en: 'the look was deleted from the database' }));
    const prompt = cur.job.prompt || animFullPrompt(cur, a);
    const keys = chars.lookImageKeys(cv.variant);
    if (viaR2) store.update(sid, (x) => { x.job.viaR2 = true; x.job.r2Keys = keys; });
    const imageUrls = viaR2 ? await files.r2Links(keys, R2_HOLD_MS) : await files.links(keys);
    const taskId = await animateLook(a.model, { prompt, imageUrls, duration: a.duration, resolution: a.resolution, aspect: a.aspect, audio: true });
    s = store.update(sid, (x) => {
      x.job.taskId = taskId; x.job.prompt = prompt;
      if (!viaR2 || !x.job.startedAt) x.job.startedAt = Date.now(); // повтор через R2 — таймер идёт от первой задачи
    });
  };
  const notAccepted = (e) => {
    console.error('[anim] задача не создана:', e.message);
    release();
    stop();
    return fail(tr({ ru: `kie.ai не принял задачу: ${e.message}`, en: `kie.ai did not accept the task: ${e.message}` }), { paid: 0 });
  };
  // Живой статус: текст шага и «печатает…» от отправки задачи; опрос kie.ai только меняет строку состояния (src/bot/live.js).
  const status = (st) => live(api, chatId, messageId, views.animStatus(s, a, s.job.startedAt, st, { time: false }), { startedAt: s.job.startedAt });
  const waitTask = async () => {
    status('waiting');
    return wait(s.job.taskId, {
      every: 10000, timeout: WAIT_LIMIT_MS,
      onPoll: (st) => { status(st); void noticeLongWait(api, sid, tr({ ru: 'Анимация образа', en: 'Look animation' })); },
    });
  };
  const viaR2Again = async (why) => {
    console.warn(`[anim] ${sid}: ${why} — повторяю ссылками R2`);
    store.update(sid, (x) => { x.job.taskId = null; });
    await start(true);
  };

  if (!s.job.taskId) {
    try {
      await start(false);
    } catch (e) {
      if (/образ удалён|look was deleted/.test(e.message) || !files.retryViaR2({ viaR2: s.job.viaR2, code: e.code, message: e.message })) return notAccepted(e);
      try { await viaR2Again(`kie.ai не принял задачу (${e.message})`); } catch (e2) { return notAccepted(e2); }
    }
  }

  let res;
  try {
    res = await waitTask();
    if (res.state !== 'success' && files.retryViaR2({ viaR2: s.job.viaR2, credits: res.credits, message: `${res.failMsg || ''} ${res.failCode || ''}` })) {
      try { await viaR2Again(`Seedance: ${res.failMsg || res.failCode || 'отказ'}`); } catch (e2) { return notAccepted(e2); }
      res = await waitTask();
    }
  } catch (e) {
    console.error('[anim] не дождались:', e.message);
    release();
    stop();
    return fail(tr({ ru: `kie.ai не отдал видео за ${Math.round(WAIT_LIMIT_MS / 3600000)} ч — бот перестал ждать.`, en: `kie.ai did not return the video within ${Math.round(WAIT_LIMIT_MS / 3600000)} h — the bot stopped waiting.` }), { paid: null });
  }
  release();
  if (res.state !== 'success') {
    stop();
    return fail(`Seedance: ${res.failMsg || tr({ ru: 'без объяснения причины', en: 'no reason given' })}${res.failCode ? tr({ ru: ` (код ${res.failCode})`, en: ` (code ${res.failCode})` }) : ''}`, { paid: res.usd });
  }

  let r;
  try {
    const n = (s.results?.length || 0) + 1;
    const file = await download(res.urls[0], path.join(sessionDir('anim', sid), `video-${n}.mp4`));
    const key = `anims/${sid}/video-${n}.mp4`;
    files.keep(key, file); // ссылка kie.ai — только для 1080p
    r = {
      n, engine: 'seedance', mode: 'reference', model: a.model, prompt: a.prompt, fullPrompt: s.job.prompt,
      duration: a.duration, resolution: a.resolution, aspect: a.aspect, audio: true,
      taskId: s.job.taskId, usd: res.usd, seconds: res.seconds, file, key, at: new Date().toISOString(), ...(s.job.viaR2 ? { viaR2: true } : {}),
    };
    s = store.update(sid, (x) => { (x.results ||= []).push(r); x.job = null; x.unfetched = null; x.step = 'done'; });
  } catch (e) {
    console.error('[anim] результат не забран:', e);
    const job = store.load(sid)?.job;
    stop({ unfetched: job ? { ...job, longNotified: true } : null });
    return fail(tr({ ru: `Видео готово, но до бота не дошло: ${e.message}`, en: `The video is ready, but it did not reach the bot: ${e.message}` }), { paid: res.usd, retry: true });
  }

  // Файлом, не видео (решение владельца 2026-11-28), ответом на статус.
  try {
    await say(tr({ ru: `✅ Готово за ${res.seconds} с — файл ниже.`, en: `✅ Done in ${res.seconds} s — the file is below.` }));
    const v = views.animResult(s, r);
    // «Сохранить» — в «Готовые видео» группы, «Не нужно» — в «Корзину» (src/bot/tasks.js).
    const kb = withDecision(v.kb, s.id, `v${r.n}`);
    const sent = fs.statSync(r.file).size <= TG_UPLOAD_LIMIT
      ? await sendFile(api, chatId, r.file, { filename: views.animFileName(s, r), caption: v.caption, kb, replyTo: messageId })
      : await api.sendMessage(chatId, `${v.caption}\n\n${tr({ ru: 'Файл больше 50 МБ', en: 'The file is over 50 MB' })} — ${await files.longLinkHtml(r.key)}`,
        { ...HTML, reply_markup: kb, reply_parameters: { message_id: messageId, allow_sending_without_reply: true } });
    asked(s.id, `v${r.n}`, sent);
    await dropPromptMsgs(api, sid); // цикл закончен — промпт пользователя из чата убрать
  } catch (e) {
    console.error('[anim] не отправлено:', e);
    const link = await files.longLink(r.key).catch(() => null);
    return fail(tr({ ru: `Видео готово, но Telegram его не принял: ${e.description || e.message}`, en: `The video is ready, but Telegram did not accept it: ${e.description || e.message}` }), { paid: res.usd, link });
  }
}

/** После перезапуска: довести анимации, которые шли; без задачи на kie.ai — вернуть к подтверждению. */
export function resume(api) {
  for (const s of store.all()) {
    if (s.kind !== 'anim' || !s.job) continue;
    if (s.job.taskId && s.job.anim) { console.log(`[resume] anim ${s.id} (${s.job.taskId})`); void inTask(s, () => runAnimation(api, s.id)); }
    else store.update(s.id, (x) => { x.job = null; x.step = 'confirm_video'; });
  }
}
