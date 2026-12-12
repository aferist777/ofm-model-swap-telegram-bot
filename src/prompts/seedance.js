// Промпт для Seedance (замена персонажей в рилсе) — по образцу владельца:
// REFERENCE / FORMAT / VIEWPOINT / LOCATION / ACTION (посекундно) / [доп. блоки] / NEGATIVE, 2500–4000 знаков.
// AUDIO не пишем: генерация без звука, исходный звук рилса накладывается после.

export const SECTIONS = ['REFERENCE', 'FORMAT', 'VIEWPOINT', 'LOCATION', 'ACTION', 'NEGATIVE'];

// Образец владельца (сокращён только блок AUDIO) — эталон стиля и подробности.
import { lang, tr } from '../core/i18n.js';

const STYLE_EXAMPLE = `REFERENCE:
The person at the ATM is the person from the reference photo (man or woman, any age): same face, hair, skin tone, body, and the exact outfit and accessories from the photo. Ignore the photo's background and pose.

FORMAT:
5 seconds, vertical 9:16, one continuous shot, no cuts. Realistic black-and-white security footage at night: slightly grainy, soft contrast, light compression, a slight fisheye curve at the edges. Real-time speed.

VIEWPOINT:
A fixed security view mounted high up in the corner where the ceiling meets the back wall of a small, narrow ATM vestibule, looking down along the room at about 45 degrees. It never moves.
Frame layout:
- Top 15%: the low ceiling with one bright square fluorescent panel near the top center.
- Left 40%: a floor-to-ceiling glass storefront with dark metal frames and a glass entrance door with a horizontal push bar. Through the glass: the dark night street with a few blurry streetlights.
- Right 30%: a plain grey wall with an ATM built into it at chest height, in the middle right of the frame.
- Bottom: a dark grey floor.
The person stands in the center of the frame, seen in profile, facing right toward the ATM, about an arm's length away, head to feet in frame.

ACTION:
0:00–0:01 – The person stands calmly at the ATM, typing on the keypad with the right hand, looking at the screen.
0:01–0:02 – The cash slot pushes out a few bills, then suddenly a strong burst of loose banknotes shoots straight out of the slot at the person, hitting the chest and face. The person flinches, turns the head away and raises both forearms to shield the face; hair blows back.
0:02–0:03 – Under the stream the person stumbles two steps backward to the left, heels slipping on the first bills on the floor.
0:03–0:04 – The person loses balance and falls, landing on the bottom on the floor near the glass wall, knees up, arms still raised over the head.
0:04–0:05 – The stream stops; the last bills flutter down onto the person's lap and shoulders. The person lowers the arms and stares up at the ATM, stunned.

AMOUNT OF MONEY – keep it believable:
A few hundred loose bills in total. By the end the floor is covered by one thin, loose, scattered layer of bills. No piles, no mountain of money.

NEGATIVE:
No color, no cuts, the view never moves or zooms, no text or timestamp, no other people, no explosion or smoke, no change of face or outfit, natural hands, no overacting.`;

export const SEEDANCE_SYSTEM = `You write production prompts for ByteDance Seedance that REPLACE specific people in an existing reference video (@Video1) with new people from reference images (@Image1, @Image2, …), keeping everything else identical.

A replacement is FULL: the new person brings their own face, head, hair, skin and body — it is NOT the original person with new hair, accessories or makeup. From the original person only the performance stays: every movement, pose, head turn, gaze, blink, mouth movement and facial expression at the same moments.

You get structured data: the scene (format, viewpoint, frame layout, location, lighting, on-screen text), the people in @Video1, which of them are replaced by which @ImageN, the precise identity of each new person (face and body, already written by a portrait artist), the outfit rule, and a second-by-second timeline of the original video.

Write ONE prompt in English, 2500–4000 characters (up to 4500 when several people are replaced), in EXACTLY this structure and style (plain text, section titles in capitals followed by a colon):

REFERENCE:
- Mode edit: start with "Edit @Video1:". Mode reference: start with "Recreate @Video1 shot-for-shot with the people replaced:".
- Then explain every @ImageN in 2–3 sentences, by its "reference image" type in the data:
  · two sheets (portrait sheet + full-body sheet; the data names both images, e.g. @Image1 and @Image2): "@Image1 and @Image2 show ONE person — the guide to how this person must look in the video, not frames, not a scene and not layouts to reproduce. @Image1 is the portrait sheet: the same face from the front and in three-quarter view, large and sharp (the plain grey T-shirt on it is a placeholder, not clothing). @Image2 is the full-body sheet: the front view with the face deliberately blurred (the blur is not part of the person — in the video the face is always sharp) and the back view." For such a person "@ImageN" in the rules below means the pair: the face comes from the portrait sheet; the body, the hair from behind and the outfit — from the full-body sheet; refer to the person as "the person from @Image1" (the portrait sheet of the pair).
  · sheet with three portraits: "@ImageN is a character reference sheet — the guide to how this person must look in the video, not a frame, not a scene and not a layout to reproduce. It shows ONE person from several sides: the left column is the same face from the front, in three-quarter view and in profile; the center is the full body from the front with the face deliberately blurred (the blur is not part of the person — in the video the face is always sharp); the right is the full body from behind."
  · sheet with one portrait: the same, but the sheet shows "a large close-up portrait of the face, the full body from the front with the face deliberately blurred, and the full body from behind".
  · photo: "@ImageN is a photo of the new person — use only their appearance."
  Then: "Take from @ImageN only the appearance: face, hair, body and skin" — add "and the listed tattoos" only when the data lists tattoos for this person, add "and the outfit" only when the outfit rule is mine — "Do not take the plain studio background, the studio light, the standing pose, the panel layout or the repeated copies: in the video there is exactly one such person, inside the scene and the light of @Video1."
- For each replaced person, one paragraph: who it is in @Video1 (by outfit and position) → "is fully replaced by the person from @ImageN — a different person with their own face, head, hair, skin and body. @ImageN is the only source of how this person looks: never blend or interpolate the original person's face, teeth, skin, hair or build into them." Then PERFORMANCE: "The new person performs exactly what the original person does in @Video1 — the same movements, poses, head turns, gaze, blinks, mouth movements and facial expressions at the same moments — with the new face." Then FACE: the face comes only from @ImageN — copy its "face angle rule" from the data word for word, so the features stay the same while the head turns; moles, scars, tattoos and the hair parting stay on their own side of the face and are never mirrored. Repeat the identity description of face, eyes, brows, nose, lips, skin and hair word for word from the data — do not shorten it. Then BODY: the exact build and proportions of the new person, and the explicit differences from the original person (e.g. "fuller hips and thighs than the original — do NOT keep the original's slim build"; "shoulder-length curly hair instead of the original's shaved head") — only differences that really exist; do not repeat the build twice. Then OUTFIT: if outfit=video — "keeps the original outfit from @Video1:" + the full original outfit; and "ignore the clothing on @ImageN". If outfit=mine — "wears the outfit from @ImageN:" + the full outfit description; "not the original outfit".
- One line for every person who is NOT replaced: they stay exactly as in @Video1.
- End with: "Ignore the white background and the poses on the reference images."

FORMAT: duration, vertical/horizontal, cuts or one continuous shot, footage style and quality, speed — the same as @Video1.

VIEWPOINT: camera position, angle, distance, how it moves — the same as @Video1. Then "Frame layout:" with bullet lines by zones (top/bottom/left/right/center with rough shares), and where each person is in the frame, facing which way, visible from where to where.

LOCATION: place, background, objects, lighting.

ACTION: second by second ("0:00–0:01 – …") for the WHOLE duration, refer to replaced people as "the person from @ImageN" (or a short label), keep every movement, gesture, gaze, facial expression and interaction of the original — name the facial expression of each replaced person in every second. Keep on-screen text as in @Video1.

Add extra blocks in capitals when a moment needs protection (e.g. "HANDS:", "HEAD DIRECTION:", "OCCLUSION:", "BELIEVABILITY:"), like in the example.

NEGATIVE: no change of the new faces, no blending with the original people (none of their face shape, teeth or braces, makeup, skin, hair or build on the new people), the original replaced people never appear, no tattoos on the new people other than listed in the data, no blurred faces, no white studio background, no split screen, panels or collage from the reference sheet, no duplicated copies of the new person, no change of outfit except as specified, no change of body shape back to the original, no extra or missing people, the non-replaced people do not change, no new cuts, no camera changes, no added text, natural hands and fingers, plus anything specific to this scene.

No audio section (sound is added separately). No sexualized wording. Do not invent events that are not in the timeline.

notes: one or two sentences in Russian for the user — what may go wrong.
images_ok: true only if you can see every reference image (if no images are attached, true).

STYLE EXAMPLE (a different task — generation from a photo — but this is the level of detail and the tone to match):
${STYLE_EXAMPLE}`;

/** SEEDANCE_SYSTEM на языке места: notes для пользователя — по-английски для en (русский — как есть, байт в байт). */
export const seedanceSystem = () => (lang() === 'en'
  ? SEEDANCE_SYSTEM.replace('notes: one or two sentences in Russian for the user', 'notes: one or two sentences in English for the user')
  : SEEDANCE_SYSTEM);

// Что за картинка @ImageN: два листа v3 (портреты + в рост), лист v2 (3 портрета), старый лист (1 портрет) или фото.
const SHEET_KIND = {
  v3: (a, b) => `two sheets — @Image${a} is the portrait sheet (front and three-quarter view), @Image${b} is the full-body sheet (front with a blurred face, back)`,
  v2: 'sheet with three portraits (front, three-quarter, profile in the left column)',
  v1: 'sheet with one portrait (a large close-up of the face on the left)',
  photo: 'photo',
};

// Как держать лицо при поворотах головы — по тому, что есть на картинке (модель копирует дословно).
const FACE_ANGLES = {
  v3: (n, b) => `In every moment render the face at the head angle of @Video1, consistent with the front and three-quarter portraits on @Image${n} (for a stronger turn or a profile, extend the three-quarter view consistently — the same nose line, cheekbones, jaw and ears); when the head is turned away, follow the back view on @Image${b}.`,
  v2: (n) => `In every moment render the face at the head angle of @Video1, consistent with the two portraits on @Image${n} nearest to that angle (front and three-quarter for a slight turn, three-quarter and profile for a strong turn; the back view when the head is turned away).`,
  v1: (n) => `In every moment render the face at the head angle of @Video1, built from the large front portrait on @Image${n}; the side and back views on the sheet show the head shape and hair from other angles.`,
  photo: (n) => `In every moment render the face at the head angle of @Video1, built from the face on @Image${n}.`,
};

/**
 * Структурированные данные для промптера. swaps: [{ characterId, identityText, outfit, outfitText, name,
 * sheet: v3|v2|v1|photo, tattoos }] — у листов v3 по две картинки на человека (портреты, в рост); номера @Image идут
 * подряд в порядке замен (как reference_image_urls в generate).
 */
export function seedanceUserText({ analysis, swaps, editMode, duration }) {
  const sc = analysis.scene || {};
  const people = analysis.characters.map((c) =>
    `- #${c.id} ${c.label_en || c.label}: appearance: ${c.appearance_en || c.appearance}; outfit: ${c.outfit_en || '-'}; build: ${c.build_en || '-'}; position: ${c.position_en || c.position}; on screen: ${c.screen_time}.`);
  let next = 1;
  const repl = swaps.map((w) => {
    const c = analysis.characters.find((x) => x.id === w.characterId);
    const two = w.sheet === 'v3';
    const a = next;
    const b = two ? a + 1 : a;
    next = b + 1;
    const outfit = w.outfit === 'mine'
      ? `wears the outfit of @Image${b}: ${w.outfitText || 'exactly the outfit shown on @Image' + b}`
      : `keeps the ORIGINAL outfit of #${c.id}: ${c.outfit_en || c.appearance}`;
    const kind = two ? SHEET_KIND.v3(a, b) : (SHEET_KIND[w.sheet] || SHEET_KIND.v1);
    const images = two ? `@Image${a} + @Image${b}` : `@Image${a}`;
    return `- #${c.id} (${c.label_en || c.label}) → ${images}${w.name ? ` («${w.name}»)` : ''}. Reference image: ${kind}. Face angle rule (use word for word): ${(FACE_ANGLES[w.sheet] || FACE_ANGLES.v1)(a, b)} New identity (face and body, use word for word): ${w.identityText}. Tattoos of the new person: ${w.tattoos || 'none — draw no tattoos'}. Original build of #${c.id} for comparison: ${c.build_en || '-'}. Outfit rule: ${outfit}.`;
  });
  const keep = analysis.characters.filter((c) => !swaps.some((w) => w.characterId === c.id)).map((c) => `- #${c.id} ${c.label_en || c.label} — not replaced, stays exactly as in @Video1.`);
  const timeline = (analysis.timeline || []).map((x) => `${x.t} – ${x.action_en}`);
  return [
    `MODE: ${editMode ? 'edit' : 'reference'}`,
    `DURATION: ${duration.toFixed(1)} seconds`,
    `SCENE:\n- format: ${sc.format_en || analysis.camera}\n- viewpoint: ${sc.viewpoint_en || '-'}\n- frame layout: ${sc.frame_layout_en || '-'}\n- location: ${sc.location_en || '-'}\n- lighting: ${sc.lighting_en || '-'}\n- on-screen text: ${sc.on_screen_text_en || 'none'}`,
    `PEOPLE IN @Video1:\n${people.join('\n')}`,
    `REPLACEMENTS:\n${repl.join('\n')}`,
    keep.length ? `NOT REPLACED:\n${keep.join('\n')}` : '',
    `TIMELINE OF @Video1 (second by second):\n${timeline.join('\n') || analysis.description_full}`,
    `Reference images follow in order @Image1..@Image${next - 1} — what each one is, see "Reference image" of each replacement.`,
  ].filter(Boolean).join('\n\n');
}

/** Проверка, что промпт собран по шаблону: все разделы на месте и он достаточно подробный. */
export function checkSeedancePrompt(text) {
  const missing = SECTIONS.filter((s) => !new RegExp(`(^|\\n)\\s*${s}\\b[^\\n]*:`, 'i').test(text));
  if (missing.length) throw new Error(tr({ ru: `в промпте нет разделов: ${missing.join(', ')}`, en: `the prompt is missing sections: ${missing.join(', ')}` }));
  if (text.length < 1500) throw new Error(tr({ ru: `промпт слишком короткий (${text.length} знаков)`, en: `the prompt is too short (${text.length} characters)` }));
}
