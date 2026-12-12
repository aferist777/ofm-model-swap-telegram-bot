// Экраны раздела «Раздевалка».
import { InlineKeyboard } from 'grammy';
import { esc, cred, short, withHome } from '../../bot/ui.js';
import { tr } from '../../core/i18n.js';

// ── раздевалка ────────────────────────────────────────────────────────────

/**
 * Что изменить — подписью к картинке образа (на месте карточки) или текстом («Другое изменение» под готовым).
 * s.fresh — «Новый образ» (владелец 2026-12-05): одежда надевается на боди, «Другой персонаж» не нужен.
 */
export const askOutfit = (s, cv) => (s.fresh ? {
  text: tr({ ru: '✨ <b>Новый образ</b>', en: '✨ <b>New look</b>' }) + ` · ${esc(cv.character.name)}\n\n`
    + tr({
      ru: 'Надену новую одежду на боди. Пришлите:\n'
        + '✍️ <b>описание</b> — «чёрное вечернее платье и туфли на каблуке»;\n'
        + '🖼 <b>фото одежды с подписью</b>, что с них взять (можно альбомом);\n'
        + '📷 <b>фото без подписи</b> — одену как на фото.\n\n'
        + '<i>Лицо и фигура не меняются. Около минуты, ≈ 20 кредитов. Потом «Сохранить» — образ появится в «Образах».</i>',
      en: 'I’ll put a new outfit on the base look. Send:\n'
        + '✍️ <b>a description</b> — “black evening dress and high heels”;\n'
        + '🖼 <b>photos of the clothes with a caption</b> saying what to take (an album is fine);\n'
        + '📷 <b>a photo without a caption</b> — I’ll dress the character as in the photo.\n\n'
        + '<i>The face and figure stay the same. About a minute, ≈ 20 credits. Then “Save” — the look will appear in “Looks”.</i>',
    }),
  kb: new InlineKeyboard(),
} : {
  text: `✏️ <b>${esc(cv.character.name)}</b> · ${esc(cv.variant.title)}\n\n`
    + tr({
      ru: 'Что изменить в этом образе? Пришлите:\n'
        + '✍️ <b>текст</b> — «надень чёрную кожаную куртку», «сними шлем», «добавь круглые очки»;\n'
        + '🖼 <b>фото с подписью</b>, что с них взять — «куртку с первого, сумку со второго» (можно альбомом);\n'
        + '📷 <b>фото без подписи</b> — переодену целиком.\n\n'
        + '<i>Лицо и фигура не меняются, тату — только если попросите. Сохраняется новым образом, этот останется.</i>',
      en: 'What should I change in this look? Send:\n'
        + '✍️ <b>text</b> — “put on a black leather jacket”, “take off the helmet”, “add round glasses”;\n'
        + '🖼 <b>photos with a caption</b> saying what to take — “the jacket from the first, the bag from the second” (an album is fine);\n'
        + '📷 <b>a photo without a caption</b> — I’ll change the whole outfit.\n\n'
        + '<i>The face and figure stay the same; tattoos only if you ask. It is saved as a new look, this one stays.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Другой персонаж', en: 'Another character' }), `wpick:${s.id}`),
});

export const wardrobeWorking = (step) => ({
  plan: tr({ ru: '🧠 Разбираю, что поменять…', en: '🧠 Working out what to change…' }),
  draw: tr({
    ru: '🎨 Переодеваю: рисую портреты и фигуру в рост (Seedream 5.5, ~1 мин, ≈ 20 кредитов)…',
    en: '🎨 Changing clothes: drawing the portraits and the full-body sheet (Seedream 5.5, ~1 min, ≈ 20 credits)…',
  }),
  both: tr({
    ru: '🎨 Переодеваю: рисую портреты и фигуру в рост (Seedream 5.5, ~1 мин, ≈ 20 кредитов)…',
    en: '🎨 Changing clothes: drawing the portraits and the full-body sheet (Seedream 5.5, ~1 min, ≈ 20 credits)…',
  }),
  add: tr({
    ru: '🎨 Добавляю к образу: правлю оба листа (Seedream 5.5, ~1 мин, ≈ 16 кредитов)…',
    en: '🎨 Adding to the look: editing both sheets (Seedream 5.5, ~1 min, ≈ 16 credits)…',
  }),
}[step]);

// ── «Взять одежду» в кадре «Входящих фото» (этап Л, владелец 2026-12-07) ──

/** Заголовок задачи в подписи кадра: «👗 Взять одежду · Лилия». */
export const frameHead = (s) => `👗 <b>${tr({ ru: 'Взять одежду', en: 'Take the outfit' })}</b> · ${esc(s.charName || '')}`;
/** Заголовок неудачи в кадре. */
export const frameFailHead = (s) => tr({ ru: `✗ <b>Не получилось переодеть</b> · ${esc(s.charName || '')}`, en: `✗ <b>Couldn't change the outfit</b> · ${esc(s.charName || '')}` });

/**
 * Готовый лист раздевалки (владелец 2026-12-04): «Сохранить» — новым образом; «Ещё раз» — та же правка заново (одежда
 * села плохо); «Добавить» — деталь к этому листу (текст и/или фото). В группе «Сохранить» / «Отменить» ставит
 * tasks.withDecision (wardrobeDecision), здесь — для личного чата.
 */
export function wardrobeResult(s, r) {
  const kb = new InlineKeyboard();
  if (!r.saved) kb.text(tr({ ru: 'Сохранить', en: 'Save' }), `wsave:${s.id}:${r.n}`).row();
  kb.text(tr({ ru: 'Ещё раз', en: 'Redo' }), `wagain:${s.id}:${r.n}`).text(tr({ ru: 'Добавить', en: 'Add' }), `wadd:${s.id}:${r.n}`);
  withHome(kb);
  const saved = tr({ ru: '\n✅ <b>Сохранено</b> новым образом', en: '\n✅ <b>Saved</b> as a new look' });
  const added = r.add ? `➕ <i>${esc(short(r.add.summary || r.add.text || '', 300))}</i>\n` : '';
  return {
    caption: `👗 <b>${esc(s.charName)}</b> · ${esc(r.title || s.outfitTitle || tr({ ru: 'новая одежда', en: 'new outfit' }))}\n`
      + (r.add ? added : (s.plan?.summary_ru ? `<i>${esc(short(s.plan.summary_ru, 300))}</i>\n` : ''))
      + `${r.model === 'nanobanana' ? 'Nano Banana 2' : 'Seedream 5.5'} · ${r.seconds} ${tr({ ru: 'с', en: 's' })} · ${cred(r.usd)}`
      // Лист из кадра «Входящих фото» (этап Л): «Добавить» под ним нет — только «Сохранить», «Отменить», «Ещё раз».
      + (r.saved ? saved : s.frame ? '' : tr({
        ru: '\n<i>«Добавить» — деталь к этому образу: напишите словами или пришлите фото.</i>',
        en: '\n<i>“Add” — add a detail to this look: write it in words or send a photo.</i>',
      })),
    kb,
  };
}

/** Кнопки решения под готовым листом в группе (tasks.withDecision): «Сохранить» (новым образом) и «Отменить». */
export const wardrobeDecision = (sid, n) => [
  [{ text: tr({ ru: 'Сохранить', en: 'Save' }), callback_data: `keep:${sid}:w${n}` }, { text: tr({ ru: 'Отменить', en: 'Cancel' }), callback_data: `drop:${sid}:w${n}` }],
];

/** «Добавить» под листом: что добавить к образу. n — к какому листу. */
export const askAdd = (s, n) => ({
  text: tr({ ru: '➕ <b>Добавить к образу</b>', en: '➕ <b>Add to the look</b>' })
    + ` · ${esc(s.charName || '')} · ${tr({ ru: `лист №${n}`, en: `sheet #${n}` })}\n\n`
    + tr({
      ru: 'Напишите, что добавить, — например: «чёрная кепка», «золотые серьги-кольца», «сумка через плечо».\n'
        + 'Или пришлите фото детали <b>с подписью</b>, что с него взять; без подписи — спрошу.\n\n'
        + '<i>Остальное останется как на листе. Около минуты, ≈ 16 кредитов. Добавлять можно снова и снова.</i>',
      en: 'Write what to add — for example: “black cap”, “gold hoop earrings”, “crossbody bag”.\n'
        + 'Or send a photo of the item <b>with a caption</b> saying what to take; without a caption I’ll ask.\n\n'
        + '<i>Everything else stays as on the sheet. About a minute, ≈ 16 credits. You can keep adding.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Отмена', en: 'Cancel' }), `wnoadd:${s.id}`),
});

/** Фото детали прислали без подписи — что с него взять (наугад не добавляем). */
export const askAddWhat = (s, count) => ({
  text: tr({
    ru: `🤔 <b>Что добавить с ${count > 1 ? `этих фото (${count})` : 'этого фото'}?</b>\n`,
    en: `🤔 <b>What should I add from ${count > 1 ? `these photos (${count})` : 'this photo'}?</b>\n`,
  }) + tr({
    ru: 'Напишите одним сообщением — например: «кепку с фото», «серьги как на фото».',
    en: 'Write in one message — for example: “the cap from the photo”, “earrings like in the photo”.',
  }),
  kb: new InlineKeyboard().text(tr({ ru: 'Отмена', en: 'Cancel' }), `wnoadd:${s.id}`),
});
