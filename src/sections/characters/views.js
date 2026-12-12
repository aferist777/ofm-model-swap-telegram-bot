// Экраны раздела «Персонажи»: пульт → «Персонажи» (персонажи и их образы), выбор персонажа для рилса, раздевалки,
// фотостудии, «Видеостудия» (образ — по промпту или в рилс), новый персонаж (по одному или нескольким фото), черновики.
import { InlineKeyboard } from 'grammy';
import { esc, withHome, plural, when, short } from '../../bot/ui.js';
import { what, withClose } from '../reels/views.js';
import { tr } from '../../core/i18n.js';

const looksN = (n) => tr({ ru: plural(n, 'образ', 'образа', 'образов'), en: `${n} look${n === 1 ? '' : 's'}` });

const charById = (s, id) => s.analysis.characters.find((c) => c.id === id);

// ── база персонажей: листание ─────────────────────────────────────────────

/** Выбор идёт в кадре (src/bot/frame.js, inFrame): фото и одежда — всегда, рилс — пока держит свой кадр. */
const framed = (s) => !!s?.frame && ((s.kind || 'reel') !== 'reel' || !s.frame.done);

const PICK_TITLE = {
  swap: (s) => tr({
    ru: `Кем заменить «${esc(charById(s, s.pendingCharacterId)?.label || '')}»?`,
    en: `Who should replace “${esc(charById(s, s.pendingCharacterId)?.label || '')}”?`,
  }),
  wardrobe: () => tr({ ru: '👗 <b>Кого переодеваем?</b>', en: '👗 <b>Who are we dressing?</b>' }),
  photo: () => tr({ ru: '🎨 <b>Фотостудия.</b> Кого снимаем?', en: '🎨 <b>Photo Studio.</b> Who are we shooting?' }),
  browse: () => tr({ ru: '👤 <b>Персонажи</b>', en: '👤 <b>Characters</b>' }),
};

// Без счётчика снимков и видео: галерей больше нет — готовое лежит в темах группы (2026-12-02).
function caption(s, purpose, it, k, m) {
  return `${PICK_TITLE[purpose](s)}\n\n<b>${esc(it.name)}</b> · ${esc(it.title)}`
    + (m > 1 ? tr({ ru: `\n<i>образ ${k + 1} из ${m}</i>`, en: `\n<i>look ${k + 1} of ${m}</i>` }) : '');
}

/**
 * Листание в два уровня (владелец 2026-12-04: «персонаж → образы»). items — characters.items(): образы идут подряд по
 * персонажам. Персонажи по порядку, у каждого — образы с их номерами в items: по этим номерам работают кнопки
 * карточки образа (второй уровень) — и новые, и прежние.
 */
export function charGroups(items) {
  const groups = [];
  items.forEach((it, idx) => {
    let g = groups.at(-1);
    if (g?.charId !== it.charId) groups.push(g = { charId: it.charId, name: it.name, looks: [] });
    g.looks.push({ vid: it.vid, title: it.title, idx });
  });
  return groups;
}

// ── пульт → «Персонажи» (владелец 2026-12-04, образы — 2026-12-05) ───────
// Листаются ПЕРСОНАЖИ (картинка — портреты первого образа): «◀ | Удалить | n/N | ▶», «Образы | Черновики (N)»,
// «Добавить персонажа | Закрыть». «Образы» — его образы в том же сообщении, оттуда — фотостудия, видеостудия, правка.

/** Карточка персонажа в пульте. groups — charGroups(items), ci — номер персонажа, nDrafts — несохранённых. */
export function charsCard(groups, ci, nDrafts = 0) {
  const g = groups[ci];
  const n = groups.length;
  const kb = new InlineKeyboard();
  const del = tr({ ru: 'Удалить', en: 'Delete' });
  if (n > 1) kb.text('◀', `pc:b:${(ci - 1 + n) % n}`).text(del, `cdq:b:${ci}`).text(`${ci + 1} / ${n}`, 'noop').text('▶', `pc:b:${(ci + 1) % n}`).row();
  else kb.text(del, `cdq:b:${ci}`).row();
  kb.text(tr({ ru: 'Образы', en: 'Looks' }), `lv:b:${g.looks[0].idx}`);
  if (nDrafts) kb.text(tr({ ru: `Черновики (${nDrafts})`, en: `Drafts (${nDrafts})` }), 'drf:b:0');
  kb.row().text(tr({ ru: 'Добавить персонажа', en: 'Add a character' }), 'm:addchar');
  return {
    caption: tr({ ru: '👤 <b>Персонажи</b>', en: '👤 <b>Characters</b>' }) + `\n\n<b>${esc(g.name)}</b> · ${looksN(g.looks.length)}\n`
      + tr({
        ru: '<i>«Образы» — его образы: фотостудия, видеостудия, изменить образ или нарисовать новый.</i>',
        en: '<i>“Looks” shows this character’s looks: Photo Studio, Video Studio, edit a look or draw a new one.</i>',
      }),
    kb: withHome(kb, true),
  };
}

/**
 * Личный чат (владелец 2026-12-04): персонаж — только посмотреть. ◀ n/N ▶ — листать; «Открыть в «Персонажах»» —
 * ссылка на его сообщение в теме группы (link; нет — кнопки нет). Действия — в группе.
 */
export function charsView(groups, ci, link = null) {
  const g = groups[ci];
  const n = groups.length;
  const kb = new InlineKeyboard();
  if (n > 1) kb.text('◀', `pc:b:${(ci - 1 + n) % n}`).text(`${ci + 1} / ${n}`, 'noop').text('▶', `pc:b:${(ci + 1) % n}`).row();
  if (link) kb.url(tr({ ru: 'Открыть в «Персонажах»', en: 'Open in “Characters”' }), link).row();
  return {
    caption: tr({ ru: '👤 <b>Персонажи</b>', en: '👤 <b>Characters</b>' }) + `\n\n<b>${esc(g.name)}</b> · ${looksN(g.looks.length)}\n`
      + tr({
        ru: '<i>Здесь — только посмотреть. Образы, фотостудия, видеостудия и удаление — в группе: пульт General → «Персонажи».</i>',
        en: '<i>View only here. Looks, Photo Studio, Video Studio and deleting are in the group: General control panel → “Characters”.</i>',
      }),
    kb: withHome(kb, true),
  };
}

/** Личный чат: персонажей нет. */
export const charsViewEmpty = () => ({
  noHome: false,
  text: tr({
    ru: '👤 <b>Персонажи</b>\n\nПерсонажей пока нет. Их создают в группе: пришлите фото в General → «Создать персонажа».',
    en: '👤 <b>Characters</b>\n\nNo characters yet. They are created in the group: send a photo in General → “Create a character”.',
  }),
});

/** «Удалить» в General — подтверждение в той же карточке. Удаление насовсем, с файлами (владелец 2026-12-04). */
export const charDeleteAsk = (g, ci) => ({
  caption: tr({ ru: '👤 <b>Персонажи</b>', en: '👤 <b>Characters</b>' })
    + tr({ ru: `\n\n<b>Удалить «${esc(g.name)}» насовсем?</b>\n`, en: `\n\n<b>Delete “${esc(g.name)}” for good?</b>\n` })
    + tr({
      ru: `Его ${plural(g.looks.length, 'образ', 'образа', 'образов')} и все файлы будут стёрты. `,
      en: `Their ${looksN(g.looks.length)} and all files will be erased. `,
    })
    + tr({
      ru: 'Вернуть нельзя.\n<i>Готовые видео и фото с ним в темах останутся.</i>',
      en: 'This can’t be undone.\n<i>Finished videos and photos with them stay in the topics.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Да, удалить', en: 'Yes, delete' }), `cdy:${g.charId}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `pc:b:${ci}`),
});

/** General → «Персонажи», когда в базе никого. */
export function charsEmpty(nDrafts = 0) {
  const kb = new InlineKeyboard();
  if (nDrafts) kb.text(tr({ ru: `Черновики (${nDrafts})`, en: `Drafts (${nDrafts})` }), 'drf:b:0').row();
  kb.text(tr({ ru: 'Добавить персонажа', en: 'Add a character' }), 'm:addchar');
  return {
    noHome: true,
    text: tr({ ru: '👤 <b>Персонажи</b>\n\nВ базе пока нет персонажей.', en: '👤 <b>Characters</b>\n\nNo characters in the database yet.' })
      + (nDrafts ? tr({ ru: ` Несохранённых — ${nDrafts}, они в «Черновиках».`, en: ` ${nDrafts} unsaved — they are in “Drafts”.` }) : ''),
    kb: withHome(kb, true),
  };
}

/**
 * Новый персонаж нарисован — черновик (владелец 2026-12-04): «Сохранить» — в базу (пульт → «Персонажи»), «Отменить» —
 * удалить. inGroup — в группе без ответа через час переписка уходит в «Корзину», персонаж — в «Черновики».
 */
// Тексты черновика — коротко, что нажать (владелец 2026-12-08: «сообщения от бота сделать покороче с инструкциями»);
// после портретов и после фигуры можно написать, что изменить (там же).
const mixedNote = (c) => (c.mixedFrom > 1 ? tr({ ru: `<i>Из ${c.mixedFrom} фото.</i>\n`, en: `<i>From ${c.mixedFrom} photos.</i>\n` }) : '');

export const draftResult = (c, inGroup = true) => ({
  caption: tr({ ru: `📝 <b>${esc(c.name)}</b> · фигура\n`, en: `📝 <b>${esc(c.name)}</b> · figure\n` })
    + mixedNote(c)
    + tr({
      ru: 'Всё так — «Сохранить».\nНужно поправить — напишите, что изменить (≈ 10 кредитов).',
      en: 'All good — “Save”.\nNeeds a fix — write what to change (≈ 10 credits).',
    })
    + (inGroup ? tr({
      ru: '\n<i>Без ответа через час — в «Корзину», персонаж — в «Черновики».</i>',
      en: '\n<i>No answer within an hour — to “Trash”, the character to “Drafts”.</i>',
    }) : ''),
  kb: new InlineKeyboard().text(tr({ ru: 'Сохранить', en: 'Save' }), `dsv:${c.id}`).text(tr({ ru: 'Отменить', en: 'Cancel' }), `ddl:${c.id}`),
});

/**
 * Шаг 1 нового персонажа (владелец 2026-12-04): портреты в боди — проверить лицо. «Подтвердить» — фигура в боди,
 * «Ещё раз» — портреты заново, «Отменить» — удалить.
 */
export const portraitsResult = (c) => ({
  caption: tr({ ru: `📝 <b>${esc(c.name)}</b> · портреты\n`, en: `📝 <b>${esc(c.name)}</b> · portraits\n` })
    + mixedNote(c)
    + tr({
      ru: 'Лицо нравится — «Подтвердить», дорисую фигуру.\n'
        + 'Нет — напишите, что изменить, или «Ещё раз».\n'
        + '<i>Каждый шаг ≈ 10 кредитов.</i>',
      en: 'Like the face — “Confirm”, I will draw the figure.\n'
        + 'If not — write what to change, or “Redo”.\n'
        + '<i>Each step ≈ 10 credits.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Подтвердить', en: 'Confirm' }), `ncok:${c.id}`).text(tr({ ru: 'Ещё раз', en: 'Redo' }), `ncre:${c.id}`).row()
    .text(tr({ ru: 'Отменить', en: 'Cancel' }), `ddl:${c.id}`),
});

/** «Черновики»: несохранённые персонажи по одному. d — черновик, i — номер, n — сколько. */
export function draftCard(d, i, n) {
  const kb = new InlineKeyboard();
  if (n > 1) kb.text('◀', `drf:b:${(i - 1 + n) % n}`).text(`${i + 1} / ${n}`, 'noop').text('▶', `drf:b:${(i + 1) % n}`).row();
  kb.text(tr({ ru: 'Сохранить', en: 'Save' }), `dsv:${d.id}:l`).text(tr({ ru: 'Удалить', en: 'Delete' }), `ddl:${d.id}:l`).row()
    .text(tr({ ru: 'Назад', en: 'Back' }), 'pc:b:0');
  return {
    caption: tr({ ru: '📝 <b>Черновики</b> — несохранённые персонажи', en: '📝 <b>Drafts</b> — unsaved characters' })
      + `\n\n<b>${esc(d.name)}</b> · ${esc(d.variants[0]?.title || '')}\n`
      + tr({
        ru: `<i>нарисован ${when(d.createdAt)} · «Сохранить» — к персонажам, «Удалить» — насовсем</i>`,
        en: `<i>drawn ${when(d.createdAt)} · “Save” — to your characters, “Delete” — for good</i>`,
      }),
    kb: withHome(kb, true),
  };
}

/**
 * Выбор персонажа для замены в рилсе, раздевалки, фотостудии — первый уровень: портрет персонажа (картинку подставляет
 * picker.js), ◀ n/N ▶ по персонажам и его образы кнопками — образ открывает свою карточку с «Выбрать».
 */
export function charCard(s, purpose, groups, ci) {
  const g = groups[ci];
  const n = groups.length;
  const kb = new InlineKeyboard();
  if (n > 1) kb.text('◀', `pc:${s.id}:${(ci - 1 + n) % n}`).text(`${ci + 1} / ${n}`, 'noop').text('▶', `pc:${s.id}:${(ci + 1) % n}`).row();
  // Владелец 2026-12-04: сначала персонаж по портретам (стрелками), потом — его образы. Замена в рилсе: «Выбрать» →
  // образы этого персонажа (◀ ▶, «Подтвердить», «Назад»). Раздевалка и фотостудия: образ не выбираем — «Выбрать» сразу
  // берёт первый образ персонажа (до базового образа в боди, этап Г).
  const first = g.looks[0]?.idx ?? 0;
  // Кадр «Входящих фото» (этап Л, владелец 2026-12-07): выбор идёт в самом сообщении кадра. «Фотостудия» — «Выбрать»,
  // потом образ; «Взять одежду» — «Выбрать» сразу переодевает (образ не выбирают). «Отмена» возвращает кадр; «Закрыть»
  // здесь нет — оно убрало бы сам кадр.
  // Рилс во «Входящих видео» (2026-12-08) — так же, в самом рилсе: «Выбрать», потом образ; «Назад» — к выбору человека
  // в кадре (если их несколько).
  if (framed(s)) {
    kb.text(tr({ ru: 'Выбрать', en: 'Select' }), `${purpose === 'wardrobe' ? 'ps' : 'pk'}:${s.id}:${first}`).row();
    if (purpose === 'swap' && (s.swaps?.length || (s.analysis?.characters?.length || 0) > 1)) kb.text(tr({ ru: 'Назад', en: 'Back' }), `rwho:${s.id}`);
    kb.text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`);
    const note = purpose !== 'wardrobe'
      ? tr({ ru: `${plural(g.looks.length, 'образ', 'образа', 'образов')} — «Выбрать», потом образ`, en: `${looksN(g.looks.length)} — “Select”, then pick a look` })
      : tr({ ru: '«Выбрать» — сразу переодену в одежду с фото: около минуты, ≈ 20 кредитов', en: '“Select” dresses the character in the outfit from the photo right away: about a minute, ≈ 20 credits' });
    return { caption: `${PICK_TITLE[purpose](s)}\n\n<b>${esc(g.name)}</b>\n<i>${note}</i>`, kb };
  }
  if (purpose === 'swap') {
    kb.text(tr({ ru: 'Выбрать', en: 'Select' }), `pk:${s.id}:${first}`).row();
    kb.text(tr({ ru: 'Новое фото', en: 'New photo' }), `newphoto:${s.id}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `unpick:${s.id}`);
  } else {
    kb.text(tr({ ru: 'Выбрать', en: 'Select' }), `ps:${s.id}:${first}`);
  }
  const hint = purpose === 'swap'
    ? tr({ ru: `${plural(g.looks.length, 'образ', 'образа', 'образов')} — «Выбрать», потом образ`, en: `${looksN(g.looks.length)} — “Select”, then pick a look` })
    : tr({ ru: '◀ ▶ — другой персонаж', en: '◀ ▶ — another character' });
  return {
    caption: `${PICK_TITLE[purpose](s)}\n\n<b>${esc(g.name)}</b>\n<i>${hint}</i>`,
    kb: withHome(kb, true),
  };
}

/**
 * Пульт → «Персонажи» → «Образы» (раскладка владельца 2026-12-05) — образы персонажа в том же сообщении:
 *   ◀ | Удалить | n/N | ▶      (у боди «Удалить» нет: это основной образ)
 *   Фотостудия | Видеостудия
 *   Изменить | Новый образ
 *   Назад | Закрыть
 * items — characters.items(), idx — показанный образ, baseVid — боди этого персонажа (characters.baseLook).
 */
export function lookCard(items, idx, baseVid) {
  const it = items[idx];
  const groups = charGroups(items);
  const ci = groups.findIndex((g) => g.charId === it.charId);
  const looks = groups[ci].looks;
  const k = looks.findIndex((l) => l.idx === idx);
  const m = looks.length;
  const isBase = it.vid === baseVid;
  const kb = new InlineKeyboard();
  const del = tr({ ru: 'Удалить', en: 'Delete' });
  if (m > 1) {
    kb.text('◀', `lv:b:${looks[(k - 1 + m) % m].idx}`);
    if (!isBase) kb.text(del, `ldq:b:${idx}`);
    kb.text(`${k + 1} / ${m}`, 'noop').text('▶', `lv:b:${looks[(k + 1) % m].idx}`).row();
  } else if (!isBase) kb.text(del, `ldq:b:${idx}`).row();
  kb.text(tr({ ru: 'Фотостудия', en: 'Photo Studio' }), `pn:b:${idx}`).text(tr({ ru: 'Видеостудия', en: 'Video Studio' }), `vs:b:${idx}`).row();
  kb.text(tr({ ru: 'Изменить', en: 'Edit' }), `pw:b:${idx}`).text(tr({ ru: 'Новый образ', en: 'New look' }), `nl:b:${idx}`).row();
  kb.text(tr({ ru: 'Назад', en: 'Back' }), `pc:b:${ci}`);
  return {
    caption: `👤 <b>${esc(it.name)}</b> · ${esc(it.title)}${m > 1 ? tr({ ru: `\n<i>образ ${k + 1} из ${m}</i>`, en: `\n<i>look ${k + 1} of ${m}</i>` }) : ''}`
      + (isBase ? tr({
        ru: '\n<i>Боди — основной образ: из него рисуются новые, удалить его нельзя.</i>',
        en: '\n<i>The base look is the main one: new looks are drawn from it, so it can’t be deleted.</i>',
      }) : '')
      + tr({
        ru: '\n\n<b>Фотостудия</b> — фото по вашему референсу.\n<b>Видеостудия</b> — видео по промпту или по рилсу.\n'
          + '<b>Изменить</b> — поменять одежду этого образа.\n<b>Новый образ</b> — новая одежда на боди.',
        en: '\n\n<b>Photo Studio</b> — a photo from your reference.\n<b>Video Studio</b> — a video from a prompt or a reel.\n'
          + '<b>Edit</b> — change the outfit of this look.\n<b>New look</b> — a new outfit on the base look.',
      }),
    kb: withHome(kb, true),
  };
}

/** «Удалить» образ — вопрос в той же карточке. Насовсем, с файлами (владелец 2026-12-05). */
export const lookDeleteAsk = (it, idx) => ({
  caption: `👤 <b>${esc(it.name)}</b> · ${esc(it.title)}\n\n`
    + tr({
      ru: '<b>Удалить этот образ насовсем?</b>\nЕго листы будут стёрты, вернуть нельзя. Остальные образы останутся.\n'
        + '<i>Готовые видео и фото с ним останутся в темах.</i>',
      en: '<b>Delete this look for good?</b>\nIts sheets will be erased and can’t be restored. The other looks stay.\n'
        + '<i>Finished videos and photos with it stay in the topics.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Да, удалить', en: 'Yes, delete' }), `ldy:${it.charId}:${it.vid}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `lv:b:${idx}`),
});

/**
 * Выбор образа для замены в рилсе (второй уровень выбора): items — characters.items(), idx — показанный образ.
 * ◀ n/N ▶ — только по образам этого персонажа; «Подтвердить» — этот образ; «Назад» — к его портрету.
 */
export function picker(s, purpose, items, idx) {
  const it = items[idx];
  const groups = charGroups(items);
  const ci = groups.findIndex((g) => g.charId === it.charId);
  const looks = groups[ci].looks;
  const k = looks.findIndex((l) => l.idx === idx);
  const m = looks.length;
  const kb = new InlineKeyboard();
  if (m > 1) {
    kb.text('◀', `pk:${s.id}:${looks[(k - 1 + m) % m].idx}`).text(`${k + 1} / ${m}`, 'noop')
      .text('▶', `pk:${s.id}:${looks[(k + 1) % m].idx}`).row();
  }
  // Кадр «Входящих фото» (этап Л): «Назад» — к персонажам, «Отмена» — вернуть кадр; «Закрыть» нет (убрало бы кадр).
  if (framed(s)) {
    kb.text(tr({ ru: 'Подтвердить', en: 'Confirm' }), `ps:${s.id}:${idx}`).row()
      .text(tr({ ru: 'Назад', en: 'Back' }), `pc:${s.id}:${ci}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `fx:${s.id}`);
    return { caption: caption(s, purpose, it, k, m), kb };
  }
  kb.text(tr({ ru: 'Подтвердить', en: 'Confirm' }), `ps:${s.id}:${idx}`).text(tr({ ru: 'Назад', en: 'Back' }), `pc:${s.id}:${ci}`);
  if (purpose === 'swap') kb.row().text(tr({ ru: 'Новое фото', en: 'New photo' }), `newphoto:${s.id}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `unpick:${s.id}`);
  return { caption: caption(s, purpose, it, k, m), kb: withHome(kb, true) };
}

// ── «Видеостудия» (владелец 2026-12-05; вместо «Анимировать по рилсу / по промпту») ──

/**
 * Вопрос подписью к картинке образа: промпт — анимация образа (Seedance со звуком); ссылка на рилс, видеофайл или
 * пересланный рилс из «Входящие видео» — образ встанет на место человека в рилсе. s — сессия ожидания (lookreel).
 */
export const videoStudioAsk = (s, it) => ({
  text: tr({ ru: '🎬 <b>Видеостудия</b>', en: '🎬 <b>Video Studio</b>' })
    + ` · ${esc(it.character.name)} · ${esc(it.variant.title)}\n\n`
    + tr({
      ru: 'Пришлите одно из:\n'
        + '✍️ <b>промпт</b> — что происходит в видео, подробно, лучше по-английски: образ оживёт, со звуком;\n'
        + '🔗 <b>ссылку на рилс</b> или <b>видеофайл</b> — образ встанет на место человека;\n'
        + '↪️ или <b>перешлите</b> рилс из «Входящих видео».\n\n'
        + '<i>Модель, длину и цену покажу перед запуском.</i>',
      en: 'Send one of these:\n'
        + '✍️ a <b>prompt</b> — what happens in the video, in detail, preferably in English: the look comes alive, with sound;\n'
        + '🔗 a <b>reel link</b> or a <b>video file</b> — the look takes the person’s place;\n'
        + '↪️ or <b>forward</b> a reel from “Inbox Videos”.\n\n'
        + '<i>I will show the model, length and price before starting.</i>',
    }),
  kb: new InlineKeyboard().text(tr({ ru: 'Шаблон промпта', en: 'Prompt template' }), `vtpl:${s.id}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `vno:${s.id}`),
});

/** В рилсе несколько человек — кого заменить образом (текстом, на месте статуса или новым сообщением). */
export function reelWho(it, reel) {
  const kb = new InlineKeyboard();
  for (const c of reel.analysis.characters) kb.text(short(c.label, 40), `rw:${reel.id}:${c.id}`).row();
  return {
    text: tr({ ru: '🎬 <b>Видеостудия</b>', en: '🎬 <b>Video Studio</b>' }) + ` · ${esc(it.character.name)} · ${esc(it.variant.title)}\n`
      + `${esc(short(what(reel), 200))}\n\n`
      + tr({ ru: '<b>Кого в рилсе заменить этим образом?</b>', en: '<b>Who in the reel should this look replace?</b>' }),
    kb: withClose(kb, reel.id), // «Закрыть» — присланное в «Корзину» (владелец 2026-12-05)
    noHome: true,
  };
}

export const emptyBase = (s, purpose) => ({
  text: `${PICK_TITLE[purpose](s)}\n\n` + tr({ ru: 'В базе пока нет персонажей. Добавьте персонажа по фото.', en: 'No characters in the database yet. Add a character from a photo.' }),
  kb: withHome(purpose === 'swap'
    ? new InlineKeyboard().text(tr({ ru: 'Новое фото', en: 'New photo' }), `newphoto:${s.id}`).text(tr({ ru: 'Отмена', en: 'Cancel' }), `unpick:${s.id}`)
    : new InlineKeyboard().text(tr({ ru: 'Добавить персонажа', en: 'Add a character' }), 'm:addchar')),
});

/** Фото нового персонажа. В рилсе («Новое фото») — одно фото; в «Добавить персонажа» — одно или несколько. */
export function askNewPhoto(s) {
  if (s.kind === 'reel') {
    return {
      text: tr({
        ru: '📷 Пришлите фото нового персонажа — лучше файлом, где хорошо видно лицо и фигуру.\n\n'
          + '<i>Нарисую два листа: портреты и фигуру спереди и сзади. Около 1–2 минут, ≈ 20 кредитов.</i>',
        en: '📷 Send a photo of the new character — preferably as a file, with the face and figure clearly visible.\n\n'
          + '<i>I will draw two sheets: portraits and the figure, front and back. About 1–2 minutes, ≈ 20 credits.</i>',
      }),
      kb: new InlineKeyboard().text(tr({ ru: 'Отмена', en: 'Cancel' }), `unpick:${s.id}`),
    };
  }
  return {
    text: tr({
      ru: '📷 <b>Новый персонаж.</b> Пришлите фото — одно или альбом до 10, лучше файлами.\n\n'
        + 'Несколько фото — смешаю людей в одного. В подписи можно сказать, что откуда взять: '
        + '<i>лицо с 1-го, волосы со 2-го</i>.\n\n'
        + '<i>Сначала портреты, потом фигура; после каждого шага можно написать, что изменить. ≈ 20 кредитов.</i>',
      en: '📷 <b>New character.</b> Send a photo — one or an album of up to 10, preferably as files.\n\n'
        + 'Several photos — I will blend the people into one. The caption can say what to take from where: '
        + '<i>face from the 1st, hair from the 2nd</i>.\n\n'
        + '<i>Portraits first, then the figure; after each step you can write what to change. ≈ 20 credits.</i>',
    }),
  };
}

// Геттеры: язык выбирается в момент показа (tr), а не при загрузке модуля.
export const CREATE_STEPS = {
  get describe() { return tr({ ru: '👀 Изучаю фото…', en: '👀 Studying the photo…' }); },
  get plan() { return tr({ ru: '🧠 Разбираю фото и подпись…', en: '🧠 Reading the photos and caption…' }); },
  get draw() { return tr({ ru: '🎨 Рисую листы персонажа (~1,5 мин)…', en: '🎨 Drawing the character sheets (~1.5 min)…' }); },
  get mix() { return tr({ ru: '🎨 Рисую листы персонажа (~1,5 мин)…', en: '🎨 Drawing the character sheets (~1.5 min)…' }); },
  get save() { return tr({ ru: '💾 Сохраняю…', en: '💾 Saving…' }); },
  get portraits() { return tr({ ru: '🎨 Рисую портреты (~1 мин)…', en: '🎨 Drawing the portraits (~1 min)…' }); },
  get body() { return tr({ ru: '🎨 Рисую фигуру (~1 мин)…', en: '🎨 Drawing the figure (~1 min)…' }); },
  // Пожелание человека к портретам или фигуре (владелец 2026-12-08).
  get wishPortraits() { return tr({ ru: '✏️ Правлю портреты (~1 мин)…', en: '✏️ Fixing the portraits (~1 min)…' }); },
  get wishBody() { return tr({ ru: '✏️ Правлю фигуру (~1 мин)…', en: '✏️ Fixing the figure (~1 min)…' }); },
};

export const charSaved = (c) => tr({ ru: `✅ В базе: <b>${esc(c.name)}</b> · ${esc(c.variants[0].title)}\n`, en: `✅ Saved: <b>${esc(c.name)}</b> · ${esc(c.variants[0].title)}\n` })
  + (c.mixedFrom > 1 ? tr({
    ru: `<i>Собран из ${c.mixedFrom} фото${c.instruction ? ' по вашей подписи' : ''}. Сохранены два листа: портреты и фигура.</i>`,
    en: `<i>Made from ${c.mixedFrom} photos${c.instruction ? ' following your caption' : ''}. Two sheets saved: portraits and full-body figure.</i>`,
  }) : tr({ ru: '<i>Сохранены два листа: портреты и фигура.</i>', en: '<i>Two sheets saved: portraits and full-body figure.</i>' }));
