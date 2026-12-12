// Листы образа, макет v3 (решение владельца 2026-12-02): ДВЕ картинки 2K, рисуются одновременно (Seedream 5.5).
//   Портреты (16:9): слева анфас, справа 3/4 — голова крупно; у шеи и на плечах — одежда ЭТОГО образа (владелец
//     2026-12-04: «белая футболка — плечи в белой футболке»; до этого была серая футболка-заглушка). Поэтому у каждого
//     образа свои портреты: переодевание рисует оба листа. Лицо — правкой портретов первого образа (не предыдущего),
//     чтобы не «уплывало».
//   В рост (1:1): слева спереди (лицо замазано — модели берут лицо только с портретов), справа сзади; одежда образа.
// Прежний лист (v2: три портрета столбиком + фигура спереди и сзади на одной картинке) путал модели: однажды вышло
// пять портретов. Две простые картинки — меньше места для ошибки и крупнее лицо.
//
// Реализм обязателен (просьба владельца): без него лица на портретах выходят пластиковыми — поры, пушок, неровный тон,
// живые глаза; ткань со складками и швами. Seedream 5.5 на kie.ai не принимает промпт длиннее ≈ 4,8 тыс. знаков, поэтому
// каждый промпт — варианты от полного к короткому (generateImageFit бесплатно берёт следующий, если длинный не прошёл).
import { PROMPT_LIMIT } from '../kie/images.js';
import { tr } from '../core/i18n.js';

export const SHEET_LAYOUT_VERSION = 3;

/**
 * Базовый образ персонажа (владелец 2026-12-04): обтягивающее боди телесного цвета — и у женщин, и у мужчин. Его портреты
 * (с боди у плеч) и фигура спереди и сзади — образец лица и тела; новые образы рисуются от него (переодевание).
 */
export const BASE_TITLE = 'Боди телесного цвета';
/** Название базового образа на языке места — в момент создания (в данные сохраняется готовый текст). */
export const baseTitle = () => tr({ ru: BASE_TITLE, en: 'Skin-tone bodysuit' });
export const BASE_OUTFIT = 'A plain form-fitting sleeveless bodysuit (a leotard) in a nude color matched to the person\'s own skin tone, '
  + 'made of smooth matte stretch fabric, with a modest scoop neckline; no logos, prints, trims or jewelry. Bare arms and bare legs; '
  + 'barefoot. The same simple bodysuit for any gender — a neutral base look on which other outfits are tried.';
export const PORTRAIT_ASPECT = '16:9';
export const BODY_ASPECT = '1:1';

// ── общие блоки ───────────────────────────────────────────────────────────

const PORTRAIT_LAYOUT = `LAYOUT — 16:9, exactly TWO portraits of the same person side by side, each filling one half of the frame edge to edge, nothing else on the sheet:
- LEFT half: FRONT view — the face looks straight into the lens, head level.
- RIGHT half: THREE-QUARTER view — the same head turned about 45° toward the left edge of the frame, the eyes following the head.
Both: framed from the top of the head to the collarbones, the head LARGE (about 70% of the frame height), the same scale, eye level and light; a neutral relaxed expression, lips closed, eyes open. No profile view, no third portrait, no body, no hands.`;

/** Одежда на портретах — того образа, что у фигуры: только видимое от ключиц вверх. */
const portraitTop = (outfitText) => `CLOTHING ON THE PORTRAITS — the same outfit as the person wears in this look, only the part visible from the collarbones up: the neckline or collar, straps, the fabric, color and texture at the neck and shoulders, anything worn at the neck. The outfit: ${outfitText}`;

const PORTRAIT_LIGHT = 'LIGHT: plain off-white seamless background; soft diffused key light from the front-left with a gentle fill — natural soft shadows that model the face (not flat, not dramatic).';

export const FACE_REALISM = `FACE AND SKIN REALISM — an unretouched high-resolution portrait photograph (85mm lens, everything in sharp focus): real skin with visible pores, fine vellus hair on the cheeks, jaw and upper lip, natural uneven skin tone with slight redness around the nose and cheeks, under-eye texture and fine lines true to the age, every freckle, mole and mark from the description in its place; natural facial asymmetry; individual eyelashes and brow hairs; moist eyes with visible iris texture and natural catchlights; lips with natural texture and fine lines; individual hair strands, baby hairs and flyaways at the hairline. NOT: airbrushed, smoothed, beauty-filtered, plastic, waxy or porcelain skin, glossy CGI or 3D-render look, illustration, doll-like or idealized symmetric face, makeup that is not described.`;

const FACE_REALISM_SHORT = 'FACE REALISM — unretouched photo: visible pores, fine vellus hair, uneven natural skin tone, under-eye texture, freckles and moles in place, individual lashes and brow hairs, moist eyes with catchlights, natural lip texture, flyaway hairs. NOT plastic, waxy, airbrushed or beauty-filtered skin, no CGI or doll look.';

const BODY_LAYOUT = `LAYOUT — 1:1, exactly TWO full-length views of the same person side by side, each filling one half of the frame, nothing else on the sheet:
- LEFT half: FRONT view — standing straight, arms relaxed at the sides slightly away from the body, feet slightly apart.
- RIGHT half: BACK view — the same pose and the same scale, seen from directly behind.
Both: the whole figure from the top of the head to the soles of the shoes, the head near the top edge and the feet near the bottom edge, the same height in both halves.
FACE: on the front view the face from the hairline to the chin is hidden under a heavy privacy blur — completely unrecognizable, no features readable; the hair, ears, neck, body and outfit stay sharp.`;

const BODY_LIGHT = 'LIGHT: plain off-white seamless background; soft diffused studio light with natural soft shadows; soft contact shadows under the feet.';

export const BODY_REALISM = `REALISM — an unretouched full-length studio photograph: real fabric with visible weave or knit, seams, stitching, hems, buttons and zips, natural folds and drape from gravity and the body shape, the right thickness of each material; real detail on accessories (metal, leather, plastic); real skin on the visible arms, hands and legs (pores, fine hair, natural tone variation, knuckle creases, no plastic sheen); anatomically correct hands with five fingers and natural nails; real shoe materials. NOT: CGI or 3D-render look, illustration, mannequin or doll-like body, plastic or waxy skin, smooth fabric without folds.`;

const BODY_REALISM_SHORT = 'REALISM — unretouched photo: real fabric weave, seams, folds and drape; real skin with pores and fine hair on arms and legs; natural hands with five fingers. NOT CGI, mannequin, doll or plastic look.';

const AGE = 'AGE: exactly the apparent age of the description — an adult, never younger-looking and never older.';

const PORTRAIT_NEGATIVE = 'NEGATIVE: no text, labels or borders, no third portrait, no profile view, no extra people, no hands or props, no blur, no beautification, no difference in the face, hair or age between the two portraits.';
const BODY_NEGATIVE = 'NEGATIVE: no text, labels or borders, no extra people or views, no visible face, nothing in the hands, no props or scenery, no cropped head or feet, no different outfit between the views.';

// Тату — только по просьбе владельца (раздевалка), с фото не переносятся (решение 2026-11-26).
const NO_VALUE = /^\s*(none|no|нет|-)?\s*\.?\s*$/i;
export const hasTattoos = (t) => !NO_VALUE.test(String(t || ''));
function tattoosBlock(tattoos) {
  return hasTattoos(tattoos)
    ? `TATTOOS — only these, exactly as described (same place, size, design and colors wherever that skin is visible; none added, moved or mirrored): ${tattoos}. Where clothing covers the skin the tattoo is hidden.`
    : 'NO TATTOOS: clean skin — no tattoos anywhere, even if an input image shows some.';
}

const headLine = (head) => (head
  ? `HEAD — exactly this hair and these head accessories (they replace whatever the description or the input images say about the hair and head accessories): ${head}`
  : 'HEAD: the hair, hair accessories, earrings and glasses exactly as in the description — nothing added, nothing removed.');

/** Варианты, которые влезают в лимит, от полного к короткому; если не влезает ни один — последний (короткий). */
function fit(limit, ...variants) {
  const ok = variants.filter((p) => p.length <= limit);
  return ok.length ? ok : [variants.at(-1)];
}

// ── кто это: откуда модель берёт человека ─────────────────────────────────

/**
 * src: 'photo' — image 1 — фото человека; 'photos' — images 1…count — фото (обычно разные люди), человек собран
 * по описанию; 'sheet' — image 1 — прежний лист этого же человека, image 2 — его лицо крупно (перерисовка образа).
 */
function whoOf({ src, count = 1, take = '' }, part) {
  if (src === 'sheet') {
    return 'WHO: the person of image 1 — an older character sheet of this same person (several views; its full-body views have a blurred face) — and image 2 (the same face, larger). Exactly the same person: the same face, hair, skin tone, body build and proportions; only the sheet is new.'
      + (part === 'portrait' ? ' The three-quarter view is consistent with the views on image 1 (same nose line, cheekbones, jaw, ears).' : '');
  }
  if (src === 'photos' && count > 1) {
    return `WHO: ONE new person built from images 1–${count} (photos of DIFFERENT people) exactly as described below${take ? `; take from the photos: ${take}` : ''}. Draw exactly ONE person — one believable real human, not a collage. Ignore the backgrounds, poses, camera angles and lighting of the photos.`;
  }
  return 'WHO: the person from image 1 (a photo): exactly the same face, hair, skin tone, body build and proportions. Ignore its background, pose, camera angle and lighting; parts not visible on the photo are completed consistently.'
    + (part === 'portrait' ? ' The three-quarter view is reconstructed consistently with image 1 (same nose line, cheekbones, jaw, ears).' : '');
}

// ── новый образ (новый персонаж, перерисовка) ─────────────────────────────

/**
 * Два промпта нового образа: { portrait: [варианты], body: [варианты] }.
 * identityText — фоторобот (лицо и фигура), outfitText — одежда, headText — причёска и аксессуары головы этого образа
 * (если отличаются от фоторобота), tattoos — тату образа (обычно нет).
 */
export function newLookPrompts({ src = 'photo', count = 1, take = '', identityText, outfitText, headText = '', tattoos = '', limit = PROMPT_LIMIT }) {
  const portrait = (realism) => `Photorealistic PORTRAIT REFERENCE SHEET of ONE real person — a high-resolution studio photograph, not a drawing.

${PORTRAIT_LAYOUT}

${whoOf({ src, count, take }, 'portrait')}
THE PERSON: ${identityText}
${headLine(headText)}
${portraitTop(outfitText)}
${tattoosBlock(tattoos)}
${PORTRAIT_LIGHT}

${realism}
${AGE}

${PORTRAIT_NEGATIVE}`;
  const body = (realism) => `Photorealistic FULL-BODY REFERENCE SHEET of ONE real person — a high-resolution studio photograph, not a drawing.

${BODY_LAYOUT}

${whoOf({ src, count, take }, 'body')}
THE PERSON: ${identityText}
${headLine(headText)}
OUTFIT — identical on both views; the back view shows the back of every garment: ${outfitText}
Parts of the outfit not visible on the input images are completed plainly in the same style and colors, without logos or prints that are not there.
${tattoosBlock(tattoos)}
${BODY_LIGHT}

${realism}
${AGE}

${BODY_NEGATIVE}`;
  return {
    portrait: fit(limit, portrait(FACE_REALISM), portrait(FACE_REALISM_SHORT)),
    body: fit(limit, body(BODY_REALISM), body(BODY_REALISM_SHORT)),
  };
}

// ── правка листа нового персонажа по пожеланию (владелец 2026-12-08) ──────

/**
 * Пожелание к портретам или фигуре черновика («после создания портрета… пользователь мог написать пожелания что добавить
 * или изменить… и так же после присланной фигуры»): правка нарисованного листа (image 1), всё остальное — как было.
 * part — 'portrait' | 'body'; wish — текст человека (любой язык); refs — сколько картинок после image 1 и что это
 * ('photos' — исходные фото человека, 'portraits' — его портреты). Возвращает [варианты] от полного к короткому.
 */
export function wishEditPrompts({ part, wish, identityText = '', refs = 0, refsAre = 'photos', limit = PROMPT_LIMIT }) {
  const what = part === 'portrait'
    ? 'the PORTRAIT REFERENCE SHEET of one person (front and three-quarter views side by side, skin-tone bodysuit)'
    : 'the FULL-BODY REFERENCE SHEET of one person (front and back views side by side, skin-tone bodysuit)';
  const others = refs
    ? `Images 2–${refs + 1} are ${refsAre === 'portraits' ? 'the portraits of the same person' : 'the original photos of the person'}: use them only to keep the same identity (face, skin tone, body build).\n`
    : '';
  const p = (person) => `Edit image 1 — ${what}. Make ONLY the change requested below and keep everything else exactly as in image 1: the same person, face and expression (unless the change is about them), the same layout, scale, framing, background, light and bodysuit. Photorealistic, the same studio-photo look.
${others}${person ? `THE PERSON: ${person}\n` : ''}
REQUESTED CHANGE (written by the user, may be in Russian — follow it literally): ${String(wish).trim()}

${part === 'portrait' ? PORTRAIT_LAYOUT : BODY_LAYOUT}`;
  return fit(limit, p(identityText), p(''));
}

// ── портреты образа правкой портретов первого образа ──────────────────────

/**
 * Портреты образа правкой портретов первого образа (image 1; владелец 2026-12-04): лицо то же, голова — HEAD, у шеи и
 * плеч — одежда образа. refFrom — с какой картинки идут референсы пользователя (раздевалка), refCount — сколько их.
 * Возвращает [варианты промпта] от полного к короткому.
 */
export function portraitEditPrompts({ identityText, head = '', outfitText, tattoos = '', refCount = 0, refFrom = 2, take = [], limit = PROMPT_LIMIT }) {
  const refs = refCount ? `REFERENCE IMAGES: ${Array.from({ length: refCount }, (_, i) => `reference ${i + 1} = image ${i + refFrom}`).join(', ')}. Take from them ONLY the clothing and accessories at the neck, shoulders and head named below; ignore their people, faces, bodies, poses and backgrounds.\n` : '';
  const takeBlock = take.length ? `TAKE FROM REFERENCES (only what shows from the collarbones up):\n${take.map((x) => `- ${x}`).join('\n')}\n` : '';
  const p = (realism, person) => `Edit image 1 — the portrait sheet of one person (front and three-quarter views). Keep EXACTLY the same face, skin, age and expression, the same layout, framing and light. Change ONLY two things: the clothing at the neck and shoulders — to CLOTHING ON THE PORTRAITS below — and the hair and head accessories — to exactly what HEAD says (remove from image 1 whatever HEAD does not name).

${PORTRAIT_LAYOUT}

${refs}${person ? `THE PERSON: ${person}\n` : ''}${headLine(head)}
FACE — the most important rule: exactly the same face as image 1 — face shape, eyes and eye color, brows, nose, lips, skin tone and texture, moles and freckles, facial hair, hairline, ears. Not beautified, slimmed, aged or restyled.
${takeBlock}${portraitTop(outfitText)}
${tattoosBlock(tattoos)}
${PORTRAIT_LIGHT}

${realism}
${AGE}

${PORTRAIT_NEGATIVE}`;
  return fit(limit, p(FACE_REALISM, identityText), p(FACE_REALISM_SHORT, identityText), p(FACE_REALISM_SHORT, ''));
}

// ── раздевалка ────────────────────────────────────────────────────────────

/**
 * Раздевалка (план — describe.planWardrobe). Оба листа — всегда (2026-12-04: у портретов одежда образа).
 * Картинки:
 *   base 'v3' — в рост: image 1 — текущий лист в рост, image 2 — портреты, image 3… — референсы пользователя;
 *               портреты: image 1 — портреты ПЕРВОГО образа (лицо), image 2… — референсы;
 *   base 'old' — обоим: image 1 — прежний лист, image 2 — лицо крупно, image 3… — референсы.
 * Тату образа — plan.tattoos_en (итог после правки; tattoos — запасной вариант для старых планов).
 * currentHead — причёска и аксессуары головы текущего образа (variant.headText), если голова не меняется.
 * Возвращает { portrait: [варианты], body: [варианты] }.
 */
export function wardrobePrompts({ base = 'v3', identityText, tattoos, plan, currentHead = '', refCount = 0, limit = PROMPT_LIMIT }) {
  const refFrom = base === 'v3' ? { body: 3, portrait: 2 } : { body: 3, portrait: 3 };
  const refMap = (from) => (refCount ? Array.from({ length: refCount }, (_, i) => `reference ${i + 1} = image ${i + from}`).join(', ') : '');
  const take = (plan.take_from_references_en || []).filter(Boolean);
  const look = plan.tattoos_en ?? tattoos;
  const covered = hasTattoos(look) && hasTattoos(plan.covered_tattoos_en) ? plan.covered_tattoos_en.trim() : '';
  const headChanged = !!plan.head_changed && !!String(plan.head_en || '').trim();
  const head = headChanged ? String(plan.head_en).trim() : String(currentHead || '').trim();
  const refsLine = (from) => (refCount ? `REFERENCE IMAGES: ${refMap(from)}. Take ONLY the items named below from them; ignore their people, faces, bodies, hair, poses and backgrounds.\n` : '');
  const changes = (plan.changes_en || []).map((c) => `- ${c}`).join('\n');
  const takeBlock = take.length ? `TAKE FROM REFERENCES — copy exactly (shape, color, material, details):\n${take.map((t) => `- ${t}`).join('\n')}\n` : '';

  const bodyIntro = base === 'v3'
    ? 'Edit image 1 — the full-body reference sheet of one person (front with a blurred face, back). Change ONLY the clothing, shoes and accessories listed below' + (headChanged ? ' and the hair and head accessories as in HEAD' : '') + '; the person, body, skin, proportions, pose, layout, light and the blurred face stay exactly the same. Image 2 is the portrait sheet of the same person — for the hair and the head only.'
    : 'Draw a NEW full-body reference sheet of the person of image 1 — an older character sheet of this same person (another layout; its full-body views have a blurred face) — and image 2 (the same face, larger): the same person, body, skin and proportions, in the layout below and the outfit below.';
  const body = (realism, person) => `${bodyIntro}

${BODY_LAYOUT}

${refsLine(refFrom.body)}${person ? `THE PERSON: ${person}\n` : ''}${headLine(head)}
CHANGES — on both views:
${changes || '- dress the person in the resulting outfit below'}
${takeBlock}RESULTING OUTFIT on both views, head to toe: ${plan.new_outfit_text_en}
${covered ? `HIDDEN UNDER THE NEW CLOTHING (do not draw, the garment covers that skin): ${covered}\n` : ''}${tattoosBlock(look)}
${BODY_LIGHT}

${realism}

NEGATIVE: no change of the body, skin or proportions, no hair or head accessories other than in HEAD, no tattoos other than listed, no tattoo instead of a sleeve, no garments or objects other than listed, no visible face, no text or labels, no extra people or views, no cropped head or feet, no different outfit between the views.`;

  // Портреты — всегда (владелец 2026-12-04: на плечах одежда образа). Листы v3 — правкой портретов первого образа (image 1),
  // референсы — с image 2; старый лист — заново по нему (image 1 — лист, image 2 — лицо крупно, референсы — с image 3).
  let portrait;
  if (base === 'v3') {
    portrait = portraitEditPrompts({ identityText, head, outfitText: plan.new_outfit_text_en, tattoos: look, refCount, refFrom: 2, take, limit });
  } else {
    const p = (realism, person) => `Draw a NEW portrait reference sheet of the person of image 1 — an older character sheet of this same person — and image 2 (the same face, larger): exactly the same face, skin and age, in the layout below.

${PORTRAIT_LAYOUT}

${refsLine(refFrom.portrait)}${person ? `THE PERSON: ${person}\n` : ''}${headLine(head)}
FACE — the most important rule: exactly the same face — face shape, eyes and eye color, brows, nose, lips, skin tone and texture, moles and freckles, facial hair, hairline, ears. Not beautified, slimmed, aged or restyled.
${portraitTop(plan.new_outfit_text_en)}
${tattoosBlock(look)}
${PORTRAIT_LIGHT}

${realism}
${AGE}

${PORTRAIT_NEGATIVE}`;
    portrait = fit(limit, p(FACE_REALISM, identityText), p(FACE_REALISM_SHORT, identityText), p(FACE_REALISM_SHORT, ''));
  }
  const tattooLine = hasTattoos(look) ? `tattoos — ${look}` : '';
  return {
    portrait,
    body: fit(limit, body(BODY_REALISM, identityText), body(BODY_REALISM_SHORT, identityText), body(BODY_REALISM_SHORT, tattooLine)),
  };
}
