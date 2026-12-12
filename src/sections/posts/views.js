// Экраны постов Instagram (владелец 2026-12-04): ссылка на пост с каруселью или фото — все кадры альбомом во «Входящие фото».
import { InlineKeyboard } from 'grammy';
import { esc } from '../../bot/ui.js';
import { tr } from '../../core/i18n.js';

export const STEPS = {
  get probe() { return tr({ ru: '🔎 Смотрю, что по ссылке…', en: '🔎 Checking what is at the link…' }); },
  download: (what) => tr({ ru: `⬇️ Скачиваю пост: ${what}…`, en: `⬇️ Downloading the post: ${what}…` }),
  get publish() { return tr({ ru: '📤 Выкладываю во «Входящие фото»…', en: '📤 Posting to “Inbox Photos”…' }); },
};

/** «6 фото и 1 видео». */
export function counts(items) {
  const photos = items.filter((x) => x.type === 'photo').length;
  const videos = items.length - photos;
  return tr({
    ru: [photos && `${photos} фото`, videos && `${videos} видео`].filter(Boolean).join(' и ') || 'ничего',
    en: [photos && `${photos} photo${photos === 1 ? '' : 's'}`, videos && `${videos} video${videos === 1 ? '' : 's'}`].filter(Boolean).join(' and ') || 'nothing',
  });
}

/** Пост выложен. link — ссылка на первый кадр во «Входящих фото» (нет группы — альбом пришёл прямо в чат). */
export function saved(s, link = null, skipped = 0) {
  const kb = link ? new InlineKeyboard().url(tr({ ru: 'Открыть во «Входящих фото»', en: 'Open in “Inbox Photos”' }), link) : undefined;
  return {
    text: `✅ <b>${tr({ ru: 'Пост сохранён', en: 'Post saved' })}</b> · ${counts(s.post.items.filter((x) => x.file))}${s.post.author ? ` · @${esc(s.post.author)}` : ''}\n`
      + (skipped ? tr({ ru: `<i>Не поместилось в Telegram (больше 50 МБ): ${skipped}.</i>\n`, en: `<i>Didn't fit into Telegram (over 50 MB): ${skipped}.</i>\n` }) : '')
      + (link ? tr({
        ru: '<i>Кнопки — под каждым кадром: под фото «Взять одежду» и «Фотостудия», под видео — «Во «Входящие видео»».</i>',
        en: '<i>Buttons are under each frame: “Take the outfit” and “Photo Studio” under a photo, “To “Inbox Videos”” under a video.</i>',
      }) : tr({
        ru: '<i>Нужен кадр — перешлите его сюда же: про фото спрошу, что сделать, видео сохраню как рилс.</i>',
        en: '<i>Need a frame? Forward it right here: for a photo I will ask what to do, a video I will save as a reel.</i>',
      })),
    kb,
  };
}

/** Короткая заметка после скачивания в группе (как у рилса, 2026-12-07): пост уже в теме, через 10 секунд исчезает. */
export const savedNote = (s, link) => ({
  text: `✅ <b>${tr({ ru: 'Пост сохранён', en: 'Post saved' })}</b> · ${counts(s.post.items.filter((x) => x.file))} — ${tr({ ru: 'он в теме «Входящие фото».', en: 'it is in the “Inbox Photos” topic.' })}`,
  kb: new InlineKeyboard().url(tr({ ru: 'Во Входящие фото', en: 'To Inbox Photos' }), link),
});

/** Этот пост уже скачан. */
export const samePost = (link) => ({
  text: tr({ ru: '📱 Этот пост уже во «Входящих фото».', en: '📱 This post is already in “Inbox Photos”.' }),
  kb: link ? new InlineKeyboard().url(tr({ ru: 'Открыть во «Входящих фото»', en: 'Open in “Inbox Photos”' }), link) : undefined,
});
