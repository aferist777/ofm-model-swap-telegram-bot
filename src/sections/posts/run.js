// Ссылки (владелец 2026-12-04): бот сам понимает, что прислали. Рилс (/reel/, TikTok, Shorts…) — как раньше: скачать,
// выложить во «Входящие видео». Пост Instagram (/p/) с каруселью или фото — все кадры по порядку, каждый своим
// сообщением во «Входящие фото» (этап К, 2026-12-07; до этого — альбомом): подпись — автор, «2 из 5», ссылка, под фото и
// видео — кнопки (src/bot/group.js, publishPost); нейросеть кадры не описывает. В личном чате — альбомом. /p/, где
// одно видео, — это рилс (Instagram отдаёт рилсы и по такой ссылке): та же сессия становится рилсом.
// Повторная ссылка на тот же пост — «уже во «Входящие фото»». Переписка в General уходит в «Корзину» через час (src/bot/tasks.js).
import fs from 'node:fs';
import path from 'node:path';
import * as store from '../../core/store.js';
import { sessionDir } from '../../core/paths.js';
import * as ytdlp from '../../prepare/ytdlp.js';
import * as apify from '../../prepare/apify.js';
import { hasSound, replaceSilent } from '../../prepare/sound.js';
import { reply, later, edit, textInPlace } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import { vanish } from '../../bot/status.js';
import { dropFromTrail } from '../../bot/tasks.js';
import * as group from '../../bot/group.js';
import { startReel } from '../reels/handlers.js';
import * as reelRun from '../reels/run.js';
import * as reelViews from '../reels/views.js';
import { waitingLook } from '../characters/lookreel.js';
import { tr } from '../../core/i18n.js';
import * as views from './views.js';

// instagram.com/p/<код>/ и instagram.com/<автор>/p/<код>/
const IG_POST = /instagram\.com\/(?:[\w.]+\/)?p\/([\w-]+)/i;
/** Код поста Instagram из ссылки или null (рилсы — /reel/, /reels/, /tv/ — сюда не попадают). */
export const postCode = (url) => String(url || '').match(IG_POST)?.[1] || null;

/**
 * Ссылка прислана (текстом или пересланным сообщением): пост Instagram — сюда, остальное — рилс. «Видеостудия» образа
 * ждёт рилс — любая ссылка для него. Сессия создаётся сразу: сообщение со ссылкой и статус — в её переписку.
 */
export async function startLink(ctx, url) {
  const code = postCode(url);
  const msgId = ctx.message?.message_id; // сообщение со ссылкой: удалить после скачивания или неудачи (владелец 2026-12-04)
  if (!code || waitingLook(ctx.chat.id)) return startReel(ctx, { url, msgId });
  const done = group.postedOf(ctx.chat.id, `post:${code}`);
  // Пост лёг не целиком (кадр не дошёл) — не «уже есть»: скачиваем заново, выкладка дошлёт остальные кадры.
  if (done && !done.partial) return reply(ctx, views.samePost(group.linkTo(ctx.chat.id, done)));
  const s = store.create(ctx.chat.id, 'post', { srcUrl: url, step: 'downloading', ...(Number.isInteger(msgId) ? { srcMsgId: msgId } : {}) }, { current: false });
  const statusId = await textInPlace(ctx.api, ctx.chat.id, null, { text: views.STEPS.probe, noHome: true });
  later(() => runPost(ctx.api, s.id, statusId));
  return undefined;
}

/** Пост: сначала Apify (src/prepare/apify.js, владелец 2026-12-05), не вышло — yt-dlp. */
async function postOf(url) {
  if (apify.usable(url) && await apify.allowed()) {
    try { return await apify.post(url); } catch (e) { console.warn(`[apify] ${e.message} — пост через yt-dlp`); }
  }
  return ytdlp.post(url);
}

/** Скачать пост и выложить. Один ролик — дальше как рилс (та же сессия). */
export async function runPost(api, sid, statusId) {
  const s0 = store.load(sid);
  const say = (text, kb) => edit(api, s0.chatId, statusId, text, kb);
  // Шаги — живым статусом (текст шага и «печатает…», src/bot/live.js); итог — say (останавливает статус).
  const step = (text) => live(api, s0.chatId, statusId, text);
  try {
    step(views.STEPS.probe);
    const p = await postOf(s0.srcUrl);
    if (p.items.length === 1 && p.items[0].type === 'video') {
      const same = reelRun.findSameReel(s0.chatId, s0.srcUrl);
      if (same) {
        store.update(sid, (x) => { x.step = 'same'; });
        const v = reelViews.sameReel(same, group.linkTo(same.chatId, group.postedOf(same.chatId, `reel:${same.reel?.id}`)));
        return say(v.text, v.kb);
      }
      store.update(sid, (x) => { x.kind = 'reel'; x.step = 'preparing'; });
      step(reelViews.STEPS.download);
      return reelRun.prepareAndSave(api, sid, { url: s0.srcUrl }, statusId);
    }
    const dir = sessionDir('post', sid);
    fs.mkdirSync(dir, { recursive: true });
    step(views.STEPS.download(views.counts(p.items)));
    const items = [];
    for (const it of p.items) {
      if (it.type === 'photo') {
        const res = await fetch(it.url, { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(tr({ ru: `фото №${it.n} не скачалось (HTTP ${res.status})`, en: `photo #${it.n} didn't download (HTTP ${res.status})` }));
        const file = path.join(dir, `item-${it.n}.jpg`);
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        items.push({ n: it.n, type: 'photo', file });
      } else {
        const out = path.join(dir, `item-${it.n}.mp4`);
        let viaApify = !!it.url;
        const file = it.url
          ? await apify.save(it.url, out).catch((e) => { viaApify = false; console.warn(`[apify] ${e.message} — видео №${it.n} через yt-dlp`); return ytdlp.downloadItem(s0.srcUrl, it.n, out, ''); })
          : await ytdlp.downloadItem(s0.srcUrl, it.n, out, '');
        // Видео из Apify без звука (2026-12-06, src/prepare/sound.js) — тот же кадр через yt-dlp; звука нет и там — оно немое.
        if (viaApify && (await hasSound(file)) === false) {
          const sound = await replaceSilent(file, [{ name: 'yt-dlp', get: (alt) => ytdlp.downloadItem(s0.srcUrl, it.n, alt, '') }]);
          console.log(`[apify] видео №${it.n} без звука — ${sound ? `звук вернул ${sound}` : 'у yt-dlp тоже'}`);
        }
        items.push({ n: it.n, type: 'video', file });
      }
    }
    let s = store.update(sid, (x) => { x.post = { id: p.id, url: p.url, author: p.author, name: p.name, caption: p.caption, items }; x.step = 'publishing'; });
    step(views.STEPS.publish);
    const skipped = items.filter((x) => !group.fitsPost(x)).length;
    let link = null;
    if (group.isBound(s.chatId)) {
      const rec = await group.publishPost(api, s, { strict: true });
      link = group.linkTo(s.chatId, rec);
    } else {
      await group.sendPostAlbum(api, s.chatId, null, s); // личный чат: альбом прямо сюда
    }
    s = store.update(sid, (x) => { x.step = 'done'; });
    await reelRun.dropLink(api, s); // пост во «Входящие фото» — сообщение со ссылкой убрать
    // Всё выложено во «Входящие фото» — короткая заметка со ссылкой туда, через 10 секунд исчезает (как у рилса). Что-то не
    // поместилось — прежний экран: в нём сказано, сколько кадров пропущено, его надо успеть прочитать.
    if (link && !skipped) {
      const note = views.savedNote(s, link);
      await say(note.text, note.kb);
      vanish(api, s.chatId, statusId, () => dropFromTrail(sid, [statusId]));
      return undefined;
    }
    const v = views.saved(s, link, skipped);
    return say(v.text, v.kb);
  } catch (e) {
    console.error('[post]', e);
    store.update(sid, (x) => { x.step = 'error'; x.error = e.message; });
    return reelRun.failDownload(api, sid, statusId, e, 'пост'); // одно сообщение: почему и что делать
  }
}
