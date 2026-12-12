// Кнопки задачи, которая идёт в самом кадре «Входящих фото» (этап Л, владелец 2026-12-07; состояния кадра —
// src/bot/frame.js). Сессия — фотостудии (photo) или переодевания (wardrobe) с полем frame.
//   fx — «Отмена» на шаге выбора и под неудачей: кадр возвращается в свободный вид, задача закрыта, ничего не списано;
//   fq — «Назад» под неудачей фотостудии: снова вопрос про одежду.
// Листание персонажей и образов, «Выбрать», «Подтвердить», «Назад» к ним — кнопки раздела «Персонажи» (pc, pk, ps).
import * as store from '../../core/store.js';
import * as frame from '../../bot/frame.js';
import * as photoViews from '../photo/views.js';
import * as wardrobeViews from '../wardrobe/views.js';
import { tr } from '../../core/i18n.js';

/** Генерацию по кадру оборвал перезапуск бота: что сказать в кадре. */
const interrupted = (s) => `${s.kind === 'wardrobe' ? wardrobeViews.frameHead(s) : photoViews.frameHead(s)}\n`
  + tr({
    ru: '⚠️ Бот перезапускался — генерация оборвалась. Нажмите «Ещё раз».\n<i>Списаны ли кредиты за оборванную — видно в истории задач на kie.ai.</i>',
    en: '⚠️ The bot was restarted — the generation was interrupted. Tap “Redo”.\n<i>Whether credits were charged for the interrupted one is visible in the task history on kie.ai.</i>',
  });

export default {
  name: 'frames',
  kinds: ['photo', 'wardrobe', 'reel'], // рилс во «Входящих видео» — тоже кадр (2026-12-08): «Отмена» — fx

  actions: {
    async fx(c) {
      if (!c.s.frame) return c.ok();
      if (!await frame.cancel(c.ctx.api, c.sid)) return c.ok();
      return c.ok(tr({ ru: 'Отменено', en: 'Cancelled' }));
    },
    async fq(c) {
      const s = store.load(c.sid);
      if (s.kind !== 'photo' || !frame.choosing(s)) return c.ok();
      await c.ok();
      const upd = store.update(c.sid, (x) => { x.step = 'choose_mode'; });
      return frame.show(c.ctx.api, c.sid, 'mode', photoViews.frameMode(upd, upd.frame.idx || 0));
    },
  },

  resume: (api) => frame.resume(api, interrupted).catch((e) => console.error('[frames] после перезапуска:', e)),
};
