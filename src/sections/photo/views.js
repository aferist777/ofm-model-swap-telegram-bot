// Экраны раздела «📸 Фотосессия».
import { InlineKeyboard } from 'grammy';
import { esc, cred, withHome } from '../../bot/ui.js';
import { tr } from '../../core/i18n.js';

// ── фотосессия ────────────────────────────────────────────────────────────

export const askRef = (s, cv) => ({
  text: `📸 <b>${esc(cv.character.name)}</b> · ${esc(cv.variant.title)}\n\n`
    + tr({
      ru: 'Пришлите фото-референс: бот нарисует по нему новое фото с вашим персонажем — поза, место, свет и стиль снимка как на референсе.',
      en: 'Send a reference photo: the bot will draw a new photo of your character from it — the pose, place, light and style of the shot as in the reference.',
    }),
});

export const chooseMode = (s) => ({
  text: tr({ ru: '📸 Как одеть персонажа на этом фото?', en: '📸 How should the character be dressed in this photo?' }),
  kb: new InlineKeyboard()
    .text(tr({ ru: 'Одежда как на референсе', en: 'Outfit as in the reference' }), `pmode:${s.id}:ref`).row()
    .text(tr({ ru: 'Одежда моего персонажа', en: 'My character’s outfit' }), `pmode:${s.id}:mine`),
});

// ── фотостудия в кадре «Входящих фото» (этап Л, владелец 2026-12-07) ──

/** Заголовок задачи в подписи кадра: «🎨 Фотостудия · Лилия · в кожаной куртке». */
export const frameHead = (s) => `🎨 <b>${tr({ ru: 'Фотостудия', en: 'Photo Studio' })}</b> · ${esc(s.charName || '')}${s.lookTitle ? ` · ${esc(s.lookTitle)}` : ''}`;

/**
 * Вопрос про одежду — подписью к самому референсу: персонаж и образ названы словами. idx — номер выбранного образа
 * (characters.items()): «Назад» возвращает к образам, «Отмена» — кадр в свободный вид.
 */
export const frameMode = (s, idx) => ({
  text: `${frameHead(s)}\n\n`
    + tr({ ru: 'Как одеть персонажа на этом фото?', en: 'How should the character be dressed in this photo?' })
    + tr({ ru: '\n<i>Около минуты, ≈ 10 кредитов.</i>', en: '\n<i>About a minute, ≈ 10 credits.</i>' }),
  kb: new InlineKeyboard()
    .text(tr({ ru: 'Одежда персонажа', en: 'Character’s outfit' }), `pmode:${s.id}:mine`)
    .text(tr({ ru: 'Одежда референса', en: 'Reference outfit' }), `pmode:${s.id}:ref`).row()
    .text(tr({ ru: 'Назад', en: 'Back' }), `pk:${s.id}:${idx}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`),
});

export const photoWorking = () => tr({ ru: '🎨 Рисую фото по референсу (Seedream 5.5, 2K, ~1 мин, ≈ 10 кредитов)…', en: '🎨 Drawing the photo from the reference (Seedream 5.5, 2K, ~1 min, ≈ 10 credits)…' });

/** Что это за фото: одежда или правка («правка фото №2: «убери очки»»). */
export const photoNote = (img) => (img.edit
  ? tr({
    ru: `правка фото №${img.edit.of}: «${esc(img.edit.text.length > 120 ? `${img.edit.text.slice(0, 120)}…` : img.edit.text)}»`,
    en: `edit of photo #${img.edit.of}: “${esc(img.edit.text.length > 120 ? `${img.edit.text.slice(0, 120)}…` : img.edit.text)}”`,
  })
  : tr({
    ru: `одежда: ${img.mode === 'ref' ? 'как на референсе' : 'персонажа'}`,
    en: `outfit: ${img.mode === 'ref' ? 'as in the reference' : 'the character’s'}`,
  }));

export function photoResult(s, img) {
  const model = img.model === 'seedream' ? 'Seedream 5.5' : 'Nano Banana 2 · 2K';
  return {
    caption: `📸 <b>${esc(s.charName)}</b> · ${tr({ ru: `фото №${img.n}`, en: `photo #${img.n}` })} · ${photoNote(img)}\n${model} · ${img.seconds} ${tr({ ru: 'с', en: 's' })} · ${cred(img.usd)}`
      + '',
    // Своё фото, присланное на правку (uploaded, владелец 2026-12-04): персонажа нет — только «Редактировать» дальше.
    kb: withHome(s.uploaded
      ? new InlineKeyboard().text(tr({ ru: 'Редактировать', en: 'Edit' }), `pedit:${s.id}:${img.n}`)
      : new InlineKeyboard()
        .text(tr({ ru: 'Редактировать', en: 'Edit' }), `pedit:${s.id}:${img.n}`).text(tr({ ru: 'Ещё вариант', en: 'Another version' }), `pagain:${s.id}`).row()
        .text(tr({ ru: 'Другая одежда', en: 'Other outfit' }), `pswap:${s.id}`).text(tr({ ru: 'Другой референс', en: 'Other reference' }), `pnext:${s.id}`)),
  };
}

// ── правка фото ──────────────────────────────────────────────────────────

/** «Редактировать»: что изменить — одним сообщением; агент сделает из него промпт для Seedream. */
export const askEdit = (s, n) => ({
  text: tr({ ru: `✏️ <b>Правка фото №${n}</b>`, en: `✏️ <b>Editing photo #${n}</b>` }) + ` · ${esc(s.charName || '')}\n\n`
    + tr({
      ru: 'Напишите одним сообщением, что изменить — коротко: «убери очки», «распусти волосы», «свет теплее», '
        + '«майка чёрная», «добавь в руку кружку».\n\n<i>Остальное останется как на фото. Seedream 5.5, около минуты, ≈ 8 кредитов.</i>',
      en: 'Write in one message what to change — briefly: “remove the glasses”, “let the hair down”, “warmer light”, '
        + '“black tank top”, “add a mug in the hand”.\n\n<i>Everything else stays as in the photo. Seedream 5.5, about a minute, ≈ 8 credits.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Отмена', en: 'Cancel' }), `peditno:${s.id}`),
});

export const editWorking = (summary) => tr({ ru: '🎨 Правлю фото (Seedream 5.5, ~1 мин, ≈ 8 кредитов)…', en: '🎨 Editing the photo (Seedream 5.5, ~1 min, ≈ 8 credits)…' }) + (summary ? `\n<i>${esc(summary)}</i>` : '');

/** Неудача правки: написать другую правку того же фото. */
export const editFailKb = (s, n) => new InlineKeyboard().text(tr({ ru: 'Другая правка', en: 'Another edit' }), `pedit:${s.id}:${n}`);
