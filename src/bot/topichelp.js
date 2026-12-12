// Подсказки тем группы (просьба владельца 2026-12-03): при развёртывании (/start@бот в General) бот пишет в каждую
// свою тему, что там делать, и закрепляет. /help в теме — та же подсказка. Поменяли текст здесь — следующий /start
// поправит закреплённые подсказки на месте (src/bot/group.js → deploy).
// Русский и английский — по языку бота (src/core/i18n.js). Заголовок — значок и название темы, как в TOPICS
// (src/bot/group.js): flow-check проверяет, что подсказка называет свою тему. Только текст: никаких запросов.
// Всё входящее — в General (владелец 2026-12-04): темы — только готовое; присланное в тему бот переносит в General сам.
import { lang } from '../core/i18n.js';

const FOOTER = {
  ru: '\n\n<i>Ссылки, фото и видео — в General: присланное сюда перенесу туда сам. /help — эта подсказка, /start — пульт.</i>',
  en: '\n\n<i>Links, photos and videos go to General: anything sent here I move there myself. /help — this hint, /start — control panel.</i>',
};

const TEXTS = {
  ru: {
    // Коротко и по шагам (владелец 2026-12-08: «сообщения от бота сделать покороче с инструкциями»).
    reels: '🎬 <b>Входящие видео</b>\n\n'
      + 'Здесь рилсы по ссылкам и присланные видео.\n\n'
      + 'Замена — прямо в рилсе:\n'
      + '1. «Новая замена» под рилсом.\n'
      + '2. Кого заменить → персонаж → образ.\n'
      + '3. Модель с ценой — запуск сразу, около 5 минут.\n\n'
      + 'Готовое встанет на место рилса:\n'
      + '• «Сохранить» — в «Готовые видео» вместе с рилсом;\n'
      + '• «1080p» — сразу в «Готовые видео» в 1080p;\n'
      + '• «Отменить» — в «Корзину»; «Ещё раз» — новый вариант.\n'
      + 'Потом рилс снова на месте, с пометкой «✅ Использовано».',
    posts: '📱 <b>Входящие фото</b>\n\n'
      + 'Здесь посты Instagram и присланные фото, каждый кадр отдельно («2 из 5» — кадры одного поста).\n\n'
      + 'Под фото:\n'
      + '• «Взять одежду» — ваш персонаж в этой одежде, новым образом;\n'
      + '• «Фотостудия» — ваш персонаж на месте человека с фото.\n\n'
      + 'Выбор — прямо в фото, готовое — ответом: «Сохранить», «Отменить», «Ещё раз». Сохранённое помечается «✅ Использовано». '
      + 'Под видео из поста — «Во «Входящие видео»».',
    video: '📺 <b>Готовые видео</b>\n\n'
      + 'Сюда кнопкой «Сохранить» попадают готовые видео — замены в рилсах и видео из «Видеостудии», файлом .mp4 '
      + 'с хэштегом персонажа. Замена — парой: рилс-референс, под ним готовое с кнопкой «К рилсу во «Входящих видео»». '
      + 'Хэштег показывает всё по персонажу.',
    photo: '🎨 <b>Готовые фото</b>\n\n'
      + 'Сюда кнопкой «Сохранить» попадают готовые фото: референс и результат альбомом, оригинал — файлом ответом. '
      + 'Новое фото: «Фотостудия» под фото во «Входящих фото» или пульт → «Персонажи» → «Образы» → «Фотостудия».\n\n'
      + 'Поправить фото — пришлите его сюда (лучше файлом) с подписью, что изменить: «убери очки», «свет теплее». '
      + 'Или ответьте текстом на готовое фото. Правку разобрали («Сохранить» или «Отменить») — её переписка убирается. Около минуты, ≈ 8 кредитов.',
    chars: '🎭 <b>Персонажи</b>\n\n'
      + 'У каждого персонажа здесь своё сообщение: листы образа (портреты сверху, фигура снизу) — по ним бот держит лицо '
      + 'и тело одинаковыми во всех генерациях. ◀ ▶ листают образы персонажа, первый — его первый образ.\n\n'
      + 'Под сообщением — для показанного образа: «Фотостудия», «Переодеть», «Анимировать по рилсу», «Анимировать по '
      + 'промпту». Переодели — «Сохранить» (новым образом) или «Отменить».\n\n'
      + 'Новый персонаж: пульт → «Персонажи» → «Добавить персонажа» или фото в General → «Создать персонажа». Готовое — '
      + '«Сохранить» (появится здесь) или «Отменить». Удалить персонажа или образ — пульт → «Персонажи».',
    trash: '📁 <b>Корзина</b>\n\n'
      + 'Сюда уезжает ненужное: готовое после «Отменить» и переписка законченных задач. Передумали — «Сохранить» под готовым.\n\n'
      + 'Сама сюда уезжает брошенная задача — через сутки; вопрос про фото или видео без ответа, черновик персонажа '
      + 'и статус скачанного поста — через час.',
  },
  en: {
    reels: '🎬 <b>Inbox Videos</b>\n\n'
      + 'Reels from links and videos you sent are here.\n\n'
      + 'A swap happens right in the reel:\n'
      + '1. “New swap” under the reel.\n'
      + '2. Who to replace → character → look.\n'
      + '3. A model with its price — it starts right away, about 5 minutes.\n\n'
      + 'The result takes the reel’s place:\n'
      + '• “Save” — to “Ready Videos” together with the reel;\n'
      + '• “1080p” — straight to “Ready Videos” in 1080p;\n'
      + '• “Cancel” — to “Trash”; “Redo” — a new version.\n'
      + 'Then the reel is back, marked “✅ Used”.',
    posts: '📱 <b>Inbox Photos</b>\n\n'
      + 'Instagram posts and photos you sent are here, each frame separately (“2 of 5” — frames of one post).\n\n'
      + 'Under a photo:\n'
      + '• “Take the outfit” — your character in these clothes, as a new look;\n'
      + '• “Photo Studio” — your character in place of the person in the photo.\n\n'
      + 'You choose right in the photo, the result comes as a reply: “Save”, “Cancel”, “Redo”. Saved ones get “✅ Used”. '
      + 'Under a video from a post — “To “Inbox Videos””.',
    video: '📺 <b>Ready Videos</b>\n\n'
      + 'Finished videos land here with the “Save” button — reel swaps and videos from “Video Studio”, as .mp4 files '
      + 'with the character hashtag. A swap comes as a pair: the reference reel, then the result with a “To the reel in “Inbox Videos”” button. '
      + 'The hashtag shows everything for the character.',
    photo: '🎨 <b>Ready Photos</b>\n\n'
      + 'Finished photos land here with the “Save” button: the reference and the result as an album, the original as a file in reply. '
      + 'New photo: “Photo Studio” under a photo in “Inbox Photos”, or control panel → “Characters” → “Looks” → “Photo Studio”.\n\n'
      + 'To fix a photo, send it here (better as a file) with a caption saying what to change: “remove the glasses”, “warmer light”. '
      + 'Or reply to a finished photo with text. Once the edit is decided (“Save” or “Cancel”), its chat is cleared. About a minute, ≈ 8 credits.',
    chars: '🎭 <b>Characters</b>\n\n'
      + 'Each character has its own message here: the look sheets (portraits on top, the figure below) — with them the bot '
      + 'keeps the face and body the same in every generation. ◀ ▶ flip through the character\'s looks, the first is the first look.\n\n'
      + 'Under the message — for the look shown: “Photo Studio”, “Change outfit”, “Animate from a reel”, “Animate from a '
      + 'prompt”. After a change of outfit — “Save” (as a new look) or “Cancel”.\n\n'
      + 'New character: control panel → “Characters” → “Add a character”, or a photo to General → “Create a character”. '
      + 'Then “Save” (it appears here) or “Cancel”. To delete a character or a look — control panel → “Characters”.',
    trash: '📁 <b>Trash</b>\n\n'
      + 'What you don’t need ends up here: results after “Cancel” and the chat of finished tasks. Changed your mind — “Save” under a result.\n\n'
      + 'Moved here automatically: an abandoned task after a day; an unanswered question about a photo or video, a character draft '
      + 'and a downloaded post’s status after an hour.',
  },
};

/** Подсказка темы key (HTML) на языке бота или null, если такой темы у бота нет. */
export const topicHelp = (key) => {
  const l = TEXTS[lang()] ? lang() : 'ru';
  return TEXTS[l][key] ? TEXTS[l][key] + FOOTER[l] : null;
};

export const HELP_KEYS = Object.keys(TEXTS.ru);
