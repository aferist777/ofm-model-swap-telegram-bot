// Анимация образа в Seedance (решение владельца 2026-11-26): «Видеостудия» образа — промпт текстом.
// Лист образа — @Image1, референс персонажа (не первый кадр). Промпт пишет сам пользователь по шаблону
// (THE IDEA → NEGATIVE) — он уходит как есть, а блок REFERENCE (что за лист и что с него брать) бот дописывает спереди.
// Звук генерирует сам Seedance (generate_audio), поэтому в шаблоне есть AUDIO.

import { tr } from '../core/i18n.js';

/**
 * REFERENCE: что за картинки образа — тот же смысл, что в промпте замены в рилсах. layout: 3 — два листа v3
 * (@Image1 — портреты, @Image2 — в рост; 2026-12-02), 2 — три портрета на одном листе, иначе — старый лист.
 */
export function animReference({ layout, tattoos }) {
  if (layout >= 3) {
    return `REFERENCE:
@Image1 and @Image2 show ONE person — the guide to how this person must look in the video, not frames, not a scene and not layouts to reproduce. @Image1 is the portrait sheet: the same face from the front and in three-quarter view, large and sharp (the plain grey T-shirt on it is a placeholder, not clothing). @Image2 is the full-body sheet: the front view with the face deliberately blurred (the blur is not part of the person — in the video the face is always sharp) and the back view.
The main character of this video is this person — "the person from @Image1" below means them. Take only the appearance: the face from @Image1; the hair, body, skin${tattoos ? ', the tattoos' : ''} and the outfit from @Image2. The face is one face seen at different angles: keep the same features while the head turns (for a profile, extend the three-quarter view consistently); moles, scars and the hair parting stay on their own side and are never mirrored.
Do not take the plain studio background, the studio light, the standing pose, the panel layout or the repeated copies: in the video there is exactly one such person, inside the scene described below.`;
  }
  const sides = layout >= 2
    ? 'the left column is the same face from the front, in three-quarter view and in profile; the center is the full body from the front with the face deliberately blurred (the blur is not part of the person — in the video the face is always sharp); the right is the full body from behind'
    : 'a large close-up portrait of the face, the full body from the front with the face deliberately blurred (the blur is not part of the person — in the video the face is always sharp), and the full body from behind';
  return `REFERENCE:
@Image1 is a character reference sheet — the guide to how this person must look in the video, not a frame, not a scene and not a layout to reproduce. It shows ONE person from several sides: ${sides}.
The main character of this video is the person from @Image1. Take from @Image1 only the appearance: face, hair, body, skin${tattoos ? ', the tattoos' : ''} and the outfit. The face is one face seen at different angles: keep the same features while the head turns; moles, scars and the hair parting stay on their own side and are never mirrored.
Do not take the white background, the studio light, the standing pose, the panel layout or the repeated copies: in the video there is exactly one such person, inside the scene described below.`;
}

/** Итоговый промпт: REFERENCE от бота + промпт пользователя как есть. */
export const animPrompt = ({ userPrompt, layout, tattoos }) => `${animReference({ layout, tattoos })}\n\n${String(userPrompt).trim()}`;

// Шаблон для пользователя — разделы как в промпте Seedance при разборе рилса и в примерах владельца.
// Пояснения в скобках по-русски: их заменяют своим текстом (лучше по-английски).
export const ANIM_TEMPLATE = `THE IDEA:
(1–2 фразы: о чём ролик и в чём фишка)

FORMAT:
5 seconds, vertical 9:16, one continuous shot, no cuts. (стиль: снято на телефон / экшн-камера / камера наблюдения / кино; скорость: real-time или slow motion)

VIEWPOINT:
(где камера: высота, угол, расстояние; стоит или едет за персонажем)
Frame layout:
- Top 20%: …
- Left 30%: …
- Right 30%: …
- Bottom: …
The person from @Image1 is in the center, facing …, visible from head to knees.

LOCATION:
(место, фон, предметы, свет, время суток)

ACTION:
0:00–0:01 – The person from @Image1 …
0:01–0:02 – …
0:02–0:03 – …
(и так до конца: движения, жесты, взгляд, эмоции)

HANDS: / HEAD DIRECTION: / BELIEVABILITY:
(по желанию — защитить сложный момент: что в руках, куда повёрнута голова, сколько чего в кадре)

AUDIO:
(что слышно: шаги, мотор, улица, музыка — или no music)

NEGATIVE:
no cuts, no zoom, no text, no extra people, no change of face or outfit, natural hands and fingers, no overacting.`;

// То же для английского языка: пояснения в скобках — по-английски (сам шаблон и ANIM_TEMPLATE выше не менять — их читают проверки).
const ANIM_TEMPLATE_EN = `THE IDEA:
(1–2 sentences: what the clip is about and what the hook is)

FORMAT:
5 seconds, vertical 9:16, one continuous shot, no cuts. (style: shot on a phone / action cam / security camera / cinematic; speed: real-time or slow motion)

VIEWPOINT:
(where the camera is: height, angle, distance; fixed or following the character)
Frame layout:
- Top 20%: …
- Left 30%: …
- Right 30%: …
- Bottom: …
The person from @Image1 is in the center, facing …, visible from head to knees.

LOCATION:
(place, background, objects, light, time of day)

ACTION:
0:00–0:01 – The person from @Image1 …
0:01–0:02 – …
0:02–0:03 – …
(and so on to the end: movements, gestures, gaze, emotions)

HANDS: / HEAD DIRECTION: / BELIEVABILITY:
(optional — protect a tricky moment: what is in the hands, where the head is turned, how many of what are in the frame)

AUDIO:
(what you hear: steps, engine, street, music — or no music)

NEGATIVE:
no cuts, no zoom, no text, no extra people, no change of face or outfit, natural hands and fingers, no overacting.`;

/** Шаблон для показа пользователю — на языке места (ANIM_TEMPLATE — русский, для проверок). */
export const animTemplate = () => tr({ ru: ANIM_TEMPLATE, en: ANIM_TEMPLATE_EN });

// Готовый пример (образец владельца с банкоматом, без REFERENCE — его добавит бот).
export const ANIM_EXAMPLE = `THE IDEA:
A normal night at the ATM turns into chaos: the machine suddenly shoots a stream of cash straight at the person.

FORMAT:
5 seconds, vertical 9:16, one continuous shot, no cuts. Realistic black-and-white security footage at night: slightly grainy, soft contrast, light compression, a slight fisheye curve at the edges. Real-time speed.

VIEWPOINT:
A fixed security view mounted high up in the corner where the ceiling meets the back wall of a small, narrow ATM vestibule, looking down along the room at about 45 degrees. It never moves.
Frame layout:
- Top 15%: the low ceiling with one bright square fluorescent panel near the top center.
- Left 40%: a floor-to-ceiling glass storefront with dark metal frames and a glass entrance door with a horizontal push bar. Through the glass: the dark night street with a few blurry streetlights.
- Right 30%: a plain grey wall with an ATM built into it at chest height, in the middle right of the frame.
- Bottom: a dark grey floor.
The person from @Image1 stands in the center of the frame, seen in profile, facing right toward the ATM, about an arm's length away, head to feet in frame.

ACTION:
0:00–0:01 – The person stands calmly at the ATM, typing on the keypad with the right hand, looking at the screen.
0:01–0:02 – The cash slot pushes out a few bills, then suddenly a strong burst of loose banknotes shoots straight out of the slot at the person, hitting the chest and face. The person flinches, turns the head away and raises both forearms to shield the face; hair blows back.
0:02–0:03 – Under the stream the person stumbles two steps backward to the left, heels slipping on the first bills on the floor.
0:03–0:04 – The person loses balance and falls, landing on the bottom on the floor near the glass wall, knees up, arms still raised over the head.
0:04–0:05 – The stream stops; the last bills flutter down onto the person's lap and shoulders. The person lowers the arms and stares up at the ATM, stunned.

AMOUNT OF MONEY – keep it believable:
A few hundred loose bills in total. By the end the floor is covered by one thin, loose, scattered layer of bills. No piles, no mountain of money.

AUDIO:
The quiet hum of the fluorescent lamp and the ATM beeps, then a loud whirring of the cash slot and the flutter of hundreds of bills, a thud when the person falls. No music.

NEGATIVE:
No color, no cuts, the view never moves or zooms, no text or timestamp, no other people, no explosion or smoke, no change of face or outfit, natural hands, no overacting.`;

// Длина из промпта (раздел FORMAT, иначе весь текст) — чтобы карточка запуска совпала с промптом.
const formatSection = (p) => String(p).match(/FORMAT\s*:?([\s\S]*?)(?:\n\s*[A-Z][A-Z /–-]{2,}:|$)/)?.[1];

// «10 seconds», «7.5 sec», «8-second», «12 с»; дробные — вверх (7.5 → 8), чтобы действие уместилось.
const SECONDS = /(\d{1,2}(?:[.,]\d+)?)\s*(?:-\s*)?(?:seconds?|secs?|sec|s|секунд[аы]?|сек|с)(?!\p{L})/giu;
const num = (x) => Number(String(x).replace(',', '.'));
// Посекундное описание: «0:09–0:10», «0:04–0:06.1» — берём самый поздний конец отрезка.
const SPAN = /(\d{1,2}):(\d{2}(?:[.,]\d+)?)\s*[–—-]\s*(\d{1,2}):(\d{2}(?:[.,]\d+)?)/g;

/**
 * Длина из промпта, целые секунды (решение владельца 2026-11-28), или null:
 * 1) число секунд в разделе FORMAT; 2) конец посекундного описания («0:09–0:10» → 10);
 * 3) без FORMAT — первое «N seconds» в тексте от 4 до 30. Пределы Seedance (4–30) — clampAnimSeconds в kie/seedance.js;
 * сырое число нужно карточке запуска, чтобы предупредить, если в промпте больше 30 или меньше 4.
 */
export function promptSeconds(p) {
  const text = String(p);
  const format = formatSection(text);
  const inFormat = format && [...format.matchAll(SECONDS)].map((m) => num(m[1])).find((n) => n > 0);
  if (inFormat) return Math.ceil(inFormat);
  const ends = [...text.matchAll(SPAN)].map((m) => Number(m[3]) * 60 + num(m[4]));
  if (ends.length) return Math.ceil(Math.max(...ends));
  if (format) return null;
  const any = [...text.matchAll(SECONDS)].map((m) => Math.ceil(num(m[1]))).find((n) => n >= 4 && n <= 30);
  return any || null;
}

