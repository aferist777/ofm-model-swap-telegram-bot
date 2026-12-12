// Фотосессия. С 2026-11-29 — photoDrawPrompt: Seedream 5.5 рисует НОВОЕ фото по подробному описанию референса
// (идея владельца: лицо, вставленное правкой, выбивалось из кадра). Старый способ — правка референса Nano Banana 2 —
// убран 2026-12-06.
// Листы v3 (2026-12-02): лицо — отдельная картинка с портретами (анфас и 3/4, на плечах серая футболка-заглушка),
// второй лист — фигура в одежде образа спереди (лицо замазано) и сзади.
import { PROMPT_LIMIT } from '../kie/images.js';

/** Тату: только заданные образу по просьбе владельца; ни с референса, ни «по памяти» не рисуем. */
function tattooRuleOf(tattoos) {
  return tattoos && !/^\s*(none|no|нет|-)?\s*\.?\s*$/i.test(tattoos)
    ? `Tattoos — only these, exactly in their places where that skin is visible: ${tattoos}. No other tattoos.`
    : 'No tattoos anywhere on the person.';
}

/**
 * Фотосессия «рисуем по описанию» (Seedream 5.5, 2K). Картинки: image 1 — лицо (у листов v3 — картинка с портретами,
 * у старых — левая треть листа), image 2 — лист образа (v3 — в рост), image 3 — референс ТОЛЬКО как пример кадра и стиля. Отдаёт варианты от полного к короткому: у Seedream
 * лимит промпта ≈ 4800 знаков, generateImageFit бесплатно берёт следующий, если длинный не прошёл. Полный обычно
 * длиннее (5,5–6,5 тыс.), так что уходит второй — со сжатым описанием (compact_photo_en); в тестах был он же.
 * Тест 2026-11-29 (4 референса, «русая с бантиками»): лицо вписывается в свет и качество кадра, поза и одежда — как
 * на референсе. Чего НЕ писать: перечень кнопок приложения в запретах — Seedream их рисует.
 * Явный взрослый возраст — всегда: с бантиками и веснушками модели рисуют персонажа моложе его описания.
 *
 * @param recipe    describePhotoRecipe(): setting_en, frame_layout_en, pose_en, expression_en, outfit_en, camera_en,
 *                  focus_en, lighting_en, color_en, quality_en, person_en, compact_photo_en
 * @param outfit    'ref' — одежда с референса, 'mine' — одежда образа (outfitText)
 * @param layout    макет листа образа (3 — два листа: портреты и в рост; 2 — три портрета; нет — один портрет)
 * @returns string[] варианты промпта
 */
export function photoDrawPrompt({ recipe: d, identityText, outfit, outfitText, layout, tattoos }) {
  const mine = outfit === 'mine';
  const face = layout >= 3
    ? 'Image 1 — the portrait sheet of the person: ONE face shown twice side by side (left — front, right — three-quarter view) — one head from two angles, not two people; the plain grey T-shirt on it is a placeholder, never part of the photo. Rebuild the face at the head angle of the photo (for a stronger turn, extend the three-quarter view consistently — same nose line, cheekbones, jaw, ears); moles, scars and the hair parting stay on their own side and are never mirrored.'
    : layout >= 2
      ? 'Image 1 — the face of the person: ONE face shown three times, one under another (front 0°, three-quarter 45°, profile 90°) — one head seen from three sides, not three people. Rebuild it at the head angle of the photo; moles, scars and the hair parting stay on their own side and are never mirrored.'
      : 'Image 1 — portrait of the person, the face large and from the front.';
  const body = layout >= 3
    ? `Image 2 — the full-body sheet of the same person (front view with a deliberately blurred face, back view): body, proportions and hair${mine ? ' and the outfit to wear' : ''}; the blur is not part of the person.`
    : `Image 2 — character sheet of the same person: body and proportions${mine ? ' and the outfit to wear' : ''}; its full-body views have a deliberately blurred face — the blur is not part of the person.`;
  const roles = `IMAGE ROLES: ${face} ${body} Image 3 — ONLY an example of the composition, pose, facial expression and photo style: do not edit or copy image 3, draw a new photo; nothing of who the person in image 3 is (face shape and features, head, hair, skin${mine ? ', clothing' : ''}) may appear.`;
  const studio = `Images 1 and 2 are studio shots on a plain light background: take from them ONLY who the person is${mine ? ' and what they wear' : ''}. Their background, flat studio light, calm neutral face, clean look and crisp sharpness are NOT part of the photo.`;
  const dress = mine
    ? `Outfit — ONLY the outfit of image 2, complete and exact: ${outfitText || 'exactly the outfit shown on image 2'}. Every body area follows this outfit, legs and feet included.`
    : `Outfit: ${d.outfit_en}`;
  const photoFull = `THE PHOTO
Setting: ${d.setting_en}
Frame layout: ${d.frame_layout_en}
Pose: ${d.pose_en}
${dress}
Camera: ${d.camera_en}
Focus: ${d.focus_en}
Light: ${d.lighting_en}
Color: ${d.color_en}
Image quality: ${d.quality_en}`;
  const photoCompact = `THE PHOTO: ${d.compact_photo_en}\n${dress}`;
  // Выражение лица (жалоба владельца 2026-12-06: «выражение каменное, как на листе»): раньше было только в полном
  // варианте, а уходит почти всегда сжатый (полный длиннее лимита) — выражения в промпте не было, и модель брала
  // спокойное лицо с портретов листа. Теперь — отдельным блоком во всех вариантах.
  const expression = `EXPRESSION — exactly as in image 3: ${String(d.expression_en || '').replace(/\.?\s*$/, '.')} It moves the face naturally; still the same person.`;
  const sameLook = 'The face is lit by this same light with the same shadows — not by studio light. The whole frame, the face included, has the same image quality: the face is not sharper, cleaner, brighter or more saturated than the rest of the photo.';
  const adult = 'The person is clearly an adult, with an adult face and adult body proportions — never younger-looking than described.';
  const like = 'Recognizably the person of image 1 — same face shape, eyes, brows, nose, lips, skin marks, hair and hair accessories — exactly as they would look photographed in this moment with this camera and this expression.';
  const no = 'NO: app interface, icons, buttons, carousel dots, text or watermark; no white studio background; no character-sheet layout or panels; no extra people; no extra fingers or toes; no beauty retouching or skin smoothing.';
  const build = (photo, person) => `A new candid photograph generated from scratch — not an edit, not a collage, not a face swap.
${roles}
${studio}

${photo}
${expression}
${sameLook}

THE PERSON: ${person}
${adult} ${like} ${tattooRuleOf(tattoos)}

${no}`;
  // Фоторобот, обрезанный по концу предложения, чтобы сжатый вариант влез в лимит Seedream: начало (лицо) важнее
  // конца (причёска образа — она и так видна на картинках 1 и 2). Без него с блоком выражения каждый шестой промпт
  // уходил вовсе без фоторобота (замер 2026-12-06 на 35 описаниях × 9 образов).
  const short = build(photoCompact, '');
  const clipped = clipSentences(identityText, PROMPT_LIMIT - short.length);
  return [
    build(photoFull, identityText),
    build(photoCompact, identityText),
    ...(clipped && clipped !== identityText ? [build(photoCompact, clipped)] : []),
    build(photoCompact, 'exactly the person of images 1 and 2.'), // крайний случай: длинный фоторобот + длинная одежда
  ];
}

/** Начало текста целыми предложениями, не длиннее max; меньше 200 знаков — '' (такой обрывок не поможет). */
function clipSentences(text, max) {
  const s = String(text || '');
  if (s.length <= max) return s;
  const cut = s.slice(0, Math.max(0, max));
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  const out = end > 0 ? cut.slice(0, end + 1).replace(/;$/, '.') : '';
  return out.length >= 200 ? out : '';
}
