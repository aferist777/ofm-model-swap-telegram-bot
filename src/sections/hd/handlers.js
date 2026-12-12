// Раздел «1080p»: кнопка hd:<сессия>:<номер видео> под готовой заменой в рилсе и под анимацией
// (под результатом). Сам апскейл — run.js.
import * as store from '../../core/store.js';
import * as frame from '../../bot/frame.js';
import { HTML, later, balanceUsd } from '../../bot/helpers.js';
import { cred } from '../../bot/ui.js';
import * as run from './run.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

export default {
  kinds: ['reel', 'anim'],
  actions: {
    async hd(c) {
      const r = run.resultOf(c.s, c.arg);
      if (!r) return c.alert(tr({ ru: 'Это видео не найдено — возможно, рилс удалили.', en: 'This video was not found — the reel may have been deleted.' }));
      // Час прошёл (владелец 2026-12-06): видео у бота уже нет — кнопку убрать, объяснить.
      if (!views.hdOpen(r)) {
        const kb = views.withoutHd(c.msg?.reply_markup);
        if (kb && c.msg) await c.ctx.api.editMessageReplyMarkup(c.chatId, c.msg.message_id, { reply_markup: kb }).catch(() => {});
        return c.alert(r.hd
          ? tr({ ru: 'Файла 1080p у бота уже нет — он был ссылкой на сутки.', en: 'The 1080p file is no longer with the bot — it was a 1-day link.' })
          : tr({ ru: '1080p можно заказать только в течение часа после генерации — время вышло.', en: '1080p can only be ordered within an hour after generation — the time is up.' }));
      }
      // Готовое стоит на месте рилса (владелец 2026-12-08): 1080p делается здесь же и сразу уходит в «Готовые видео» —
      // без 480p и без нового сообщения.
      if (frame.holds(c.s) && c.msg?.message_id === c.s.frame.msgId) {
        if (frame.busy(c.s)) return c.ok();
        if (r.hd) {
          await c.ok(tr({ ru: 'Сохраняю 1080p', en: 'Saving 1080p' }));
          return later(() => run.saveHdInFrame(c.ctx.api, c.sid, r.n));
        }
        const price = views.price(r, c.s.reel?.duration);
        const balance = await balanceUsd();
        if (balance != null && balance < price) return c.alert(tr({ ru: `На kie.ai ${cred(balance)}, а 1080p стоит ≈ ${cred(price)} — пополните баланс.`, en: `kie.ai has ${cred(balance)}, but 1080p costs ≈ ${cred(price)} — top up your balance.` }));
        const now = store.load(c.sid);
        if (!frame.holds(now) || frame.busy(now)) return c.ok();
        await c.ok(tr({ ru: 'Делаю 1080p', en: 'Making 1080p' }));
        store.update(c.sid, (x) => { x.hdJob = { n: r.n, frame: true, createdAt: Date.now() }; });
        void frame.working(c.ctx.api, c.sid, views.frameWorking(r, c.s.reel?.duration, run.frameHeadOf(c.s)));
        return later(() => run.runHd(c.ctx.api, c.sid));
      }
      // Уже делали — тот же файл, без новой оплаты.
      if (r.hd) {
        await c.ok(tr({ ru: 'Присылаю 1080p', en: 'Sending 1080p' }));
        return run.sendHd(c.ctx.api, c.s, r, c.msg?.message_id);
      }
      if (c.s.hdJob) return c.alert(tr({ ru: '1080p здесь уже делается — файл придёт ответом.', en: '1080p is already in progress here — the file will arrive as a reply.' }));
      const price = views.price(r, c.s.reel?.duration);
      const balance = await balanceUsd();
      if (balance != null && balance < price) return c.alert(tr({ ru: `На kie.ai ${cred(balance)}, а 1080p стоит ≈ ${cred(price)} — пополните баланс.`, en: `kie.ai has ${cred(balance)}, but 1080p costs ≈ ${cred(price)} — top up your balance.` }));
      await c.ok(tr({ ru: 'Делаю 1080p', en: 'Making 1080p' }));
      const m = await c.ctx.api.sendMessage(c.chatId, views.working(r, c.s.reel?.duration, run.tagOf(c.s)), {
        ...HTML, ...(c.msg ? { reply_parameters: { message_id: c.msg.message_id, allow_sending_without_reply: true } } : {}),
      });
      store.update(c.sid, (x) => { x.hdJob = { n: r.n, statusId: m.message_id, createdAt: Date.now() }; });
      return later(() => run.runHd(c.ctx.api, c.sid));
    },
  },
  resume: run.resume,
};
