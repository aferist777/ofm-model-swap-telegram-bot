// Описания по картинкам: фоторобот персонажа (лицо, фигура; тату с фото не берём — только по просьбе владельца) и одежда. Результат — английский текст,
// который вставляется в промпты дословно. Модели — лесенка 'text' (src/core/ladders.js):
// Claude Sonnet 5.5 (если включён и есть ключ), бесплатный Google Gemini API, затем kie.ai (Gemini по цене,
// в конце GPT-6 Sol) — как включено в «Настройки».
import { run } from '../core/ladders.js';
import { askModel, imageSet } from './llm.js';
import { tr, lang } from '../core/i18n.js';

const str = { type: 'string' };

const IDENTITY_FIELDS = {
  face: str, eyes: str, brows: str, nose: str, lips: str, skin: str, hair: str, facial_hair: str, age_look: str, body: str,
  distinctive: str, identity_text: str, short_name: str,
};
const OUTFIT_FIELDS = { outfit_text: str, short_title: str };

const IDENTITY_RULES = `Describe the person so precisely that an image or video model can reproduce EXACTLY this face and this body. The images may be character reference sheets (a portrait sheet with the face from the front and in three-quarter view; a full-body sheet with the front view — its face deliberately blurred — and the back view) — use all views; the plain grey T-shirt on a portrait sheet is a placeholder, not clothing. Concrete visual facts only, in English, no compliments, no guesses about personality:
- face: face shape, forehead, cheekbones, jawline, chin, face width vs length.
- eyes: shape, size, color, spacing, eyelids, lashes, under-eye area.
- brows: shape, thickness, color, arch.
- nose: length, bridge, tip, nostril width.
- lips: fullness of upper and lower lip, width, shape, natural color.
- skin: tone and undertone, texture, freckles, moles, scars, marks (with exact location).
- hair: exact color with highlights, length, texture (straight/wavy/curly, curl size), hairline, parting, how it is styled, hair accessories.
- facial_hair: beard/moustache/stubble — shape, length, density, color; or "none".
- age_look: apparent age range.
- body: apparent height, build, muscle definition, shoulder width, chest/bust, waist, hips, proportions, legs and arms (length and fullness), posture.
- distinctive: piercings, earrings, gap teeth, dimples, glasses — anything that makes this person recognizable.
- identity_text: ONE dense paragraph (110–200 words) combining all of the above, starting with "A <age_look> <gender>"; pasteable into a generation prompt as-is.
- Do NOT describe tattoos anywhere (not in any field, not in identity_text): the owner's characters never take tattoos from photos — tattoos are added only on request.
- short_name: 2–3 words IN RUSSIAN to tell this person apart in a list, by the most visible traits (e.g. «кудрявая шатенка», «бородатый брюнет»).`;

const OUTFIT_RULES = `Clothing, shoes and accessories that are WORN, head to toe: type, exact colors and their placement, material and texture, fit and length, neckline/collar, sleeves, closures, prints/logos/patterns (placement and size), visible details, how it is worn (tucked, rolled, oversized). Shoes: type, color, sole, straps. Worn accessories: jewelry, worn bags, glasses, hair clips, belts, socks/tights. Do NOT mention anything merely held in the hands (phone, cup, keys, cigarette, handheld bag). If the body or some garments are not visible, say so.
- outfit_text: ONE dense English paragraph (70–150 words), pasteable into a prompt.
- short_title: 2–5 words IN RUSSIAN naming the outfit for a list (e.g. «серый свитшот, красные колготки»).`;

// Тексты, которые модель пишет пользователю (название образа, имя-подсказка, вопрос, итог) — по-русски; для английского
// языка места — по-английски. Русский путь — байт в байт как был.
const identityRules = () => (lang() === 'en'
  ? IDENTITY_RULES.replace('2–3 words IN RUSSIAN to tell this person apart in a list, by the most visible traits (e.g. «кудрявая шатенка», «бородатый брюнет»)',
    '2–3 words IN ENGLISH to tell this person apart in a list, by the most visible traits (e.g. “curly-haired brunette”, “bearded dark-haired man”)')
  : IDENTITY_RULES);
const outfitRules = () => (lang() === 'en'
  ? OUTFIT_RULES.replace('2–5 words IN RUSSIAN naming the outfit for a list (e.g. «серый свитшот, красные колготки»)',
    '2–5 words IN ENGLISH naming the outfit for a list (e.g. “grey sweatshirt, red tights”)')
  : OUTFIT_RULES);
const userInEnglish = (text) => (lang() === 'en'
  ? text.replace(/(one short question to the user|one short sentence|one sentence|2–5 words) in Russian/g, '$1 in English')
  : text);

const schemaOf = (name, fields) => ({
  name,
  schema: { type: 'object', additionalProperties: false, properties: { image_ok: { type: 'boolean' }, ...fields }, required: ['image_ok', ...Object.keys(fields)] },
});
const PERSON_SCHEMA = schemaOf('person', { ...IDENTITY_FIELDS, ...OUTFIT_FIELDS });
const OUTFIT_SCHEMA = schemaOf('outfit', OUTFIT_FIELDS);

function parse(content) {
  let j;
  try { j = JSON.parse(content); } catch { throw new Error(tr({ ru: `ответ не JSON: ${String(content).slice(0, 160)}`, en: `the reply is not JSON: ${String(content).slice(0, 160)}` })); }
  if (j.image_ok === false) throw new Error(tr({ ru: 'модель не смогла открыть картинку', en: 'the model could not open the image' }));
  return j;
}

async function ask(what, system, schema, imageUrls, { thinking = 'high' } = {}) {
  const images = imageSet(imageUrls);
  return run('text', async (m) => {
    const text = images.urls.length > 1 ? `${images.urls.length} images are attached, in the order described above.` : 'Describe the attached image.';
    const r = await askModel(m, { system, text, images, schema, thinking });
    return { data: parse(r.content), usd: r.usd, ms: r.ms };
  }, { what });
}

/** Фоторобот лица и фигуры + одежда на фото — одним запросом (для создания персонажа). */
export async function describePerson(imageUrls) {
  const r = await ask('описание персонажа', `You are a forensic portrait artist and costume designer.\n\n${identityRules()}\n\nAlso describe the outfit:\n${outfitRules()}\n\nimage_ok: true only if you actually see the image.`, PERSON_SCHEMA, imageUrls);
  const { outfit_text: outfitText, short_title: outfitTitle, image_ok: _ok, ...identity } = r.data;
  return { identity, outfit: { outfit_text: outfitText, short_title: outfitTitle }, usd: 0, ms: r.ms, title: r.title };
}

const MIX_SCHEMA = schemaOf('new_person', { ...IDENTITY_FIELDS, ...OUTFIT_FIELDS, take_from_photos_en: str });

/**
 * «Добавить персонажа» по нескольким фото или с подписью (2026-11-26): фото по порядку (image 1…N) и подпись
 * владельца — что от кого взять (может быть пустой: тогда смешать всех поровну). Агент придумывает ОДНОГО нового
 * человека и описывает его (поля — как у фоторобота) до рисования: оба листа (портреты и в рост) рисуются одновременно
 * по одному этому описанию — так они одинаковые (2026-12-02). Плюс подсказка для модели картинок по номерам фото.
 */
export async function planMix(imageUrls, instruction = '') {
  const n = [].concat(imageUrls).length;
  const photos = n > 1 ? `${n} photos — image 1 … image ${n}, in this order (usually different people)` : 'one photo — image 1';
  const said = String(instruction || '').trim();
  const r = await ask(said ? 'новый персонаж по подписи' : 'новый персонаж из нескольких фото', `You are a forensic portrait artist and costume designer. The owner sent ${photos}${said ? ' and wrote (in Russian) what the new character should take from which photo, or what to change' : ' without any instruction'}.

${said ? `Owner's instruction: «${said}»\n\nDesign ONE new person exactly by this instruction. Whatever the instruction does not mention: blend` : 'Design ONE new person: blend'} the people of all photos evenly (face, hair, body) and mix their outfits into one coherent outfit${said ? '. If the instruction asks for a change (another hair color, older, slimmer…), apply it' : ''}. Ignore backgrounds, poses and lighting. Two reference sheets (portraits and full body) will be drawn separately from your words — be exact about the face, the hair and the build so both show the same person.

Describe the RESULTING person (not the photos), as if you saw them:
${identityRules()}

Outfit of the resulting person:
${outfitRules()}

- take_from_photos_en: short English guidance for an image model, referencing the photos by number — which features to copy from which image (e.g. "face shape, eyes and nose from image 1; hair from image 2; body build and the whole outfit from image 3").
image_ok: true only if you actually see all the images.`, MIX_SCHEMA, imageUrls);
  const { outfit_text: outfitText, short_title: outfitTitle, take_from_photos_en: take, image_ok: _ok, ...identity } = r.data;
  return { identity, outfit: { outfit_text: outfitText, short_title: outfitTitle }, take, usd: 0, ms: r.ms, title: r.title };
}

const RECIPE_SCHEMA = schemaOf('photo_recipe', {
  setting_en: str, frame_layout_en: str, pose_en: str, expression_en: str, outfit_en: str, camera_en: str, focus_en: str,
  lighting_en: str, color_en: str, quality_en: str, person_en: str, compact_photo_en: str,
});

/**
 * Фотосессия «рисуем по описанию» (идея владельца, 2026-11-29): референс описывается так подробно, чтобы модель
 * нарисовала НОВОЕ фото — раскладка кадра по зонам, поза до пальцев, камера, свет на лице, цвет, качество снимка.
 * Одежда — только в outfit_en (в режиме «одежда персонажа» её заменяют), про кнопки приложений и подписи — ни слова:
 * Seedream рисует всё, что названо в тексте, даже в запретах (тест 2026-11-29 — кнопки Instagram).
 */
export async function describePhotoRecipe(imageUrl) {
  const r = await ask('описание референса', `You are a photography director. A NEW photograph will be generated from scratch by an image model from your words, with a DIFFERENT person in it. Describe this photo so precisely that the new photo reproduces its composition, pose, camera, light, colors and image quality. English, concrete visual facts, numbers where possible (percent of the frame, degrees, 35mm-equivalent focal length). Do not describe the identity of the person (face features, hair, skin details) — only pose, expression, outfit, apparent gender and age.
Clothing is described ONLY in outfit_en: in every other field name body parts, never garments, shoes or their colors (write "the legs", not "the stockinged legs"; "the torso", not "the striped top").
Ignore everything that is not part of the photograph itself — app interface icons and buttons, carousel dots, captions, watermarks, stickers, borders: never mention them in any field.
- setting_en (≤60 words): place, surfaces, background objects, their textures and colors.
- frame_layout_en (≤110 words): the frame as a 3×3 grid (top/middle/bottom × left/center/right) — what occupies each zone; the center of the face in % from the left and from the top edge; face height as % of the frame height; what the frame edges cut off.
- pose_en (≤130 words): torso, each arm, hand and fingers, each leg, knee, foot and toes (left/right as seen by the camera); which body parts are nearest to the lens and how enlarged/foreshortened they are; head tilt and turn; gaze; what is held in the hands.
- expression_en (≤30 words): the facial expression as concrete visible facts — the emotion and how strong it is; eyes (wide, narrowed, half-lidded, squinting), brows, mouth (closed, parted, open, smile shape, teeth or tongue visible, pout), cheeks. If the face is hidden, say so.
- outfit_en (≤60 words): everything worn, item by item, with colors — glasses, jewelry, watches, socks and stockings included.
- camera_en (≤60 words): device look (phone front/back camera, mirror selfie, DSLR…), approximate 35mm-equivalent focal length, camera height and angle, distance to the nearest body part and to the face, perspective distortion, orientation.
- focus_en (≤40 words): where the focus is, what is blurred and how strongly.
- lighting_en (≤70 words): sources, direction, softness, color temperature, contrast; exactly how light and shadow fall on the face (which side is darker, shadows under brows, nose, chin), catchlights; cast shadows on walls.
- color_en (≤50 words): white balance, palette, saturation, contrast, tone curve or filter, how skin renders.
- quality_en (≤60 words): perceived resolution and detail, noise/grain (strength, where), compression artifacts, softness or sharpening, any filter or beautification — this applies equally to the whole frame, face included.
- person_en (≤15 words): apparent gender and age range.
- compact_photo_en (≤150 words): ONE paragraph with what matters most — layout, pose, camera, light on the face, color, image quality — for models with a short prompt limit; no clothing and no facial expression in it (both are given separately).
image_ok: true only if you actually see the image.`, RECIPE_SCHEMA, imageUrl);
  const { image_ok: _ok, ...recipe } = r.data;
  return { recipe, usd: r.usd || 0, ms: r.ms, title: r.title };
}

const PHOTO_EDIT_SCHEMA = {
  name: 'photo_edit',
  schema: {
    type: 'object', additionalProperties: false,
    properties: { understood: { type: 'boolean' }, question_ru: str, summary_ru: str, edit_prompt_en: str },
    required: ['understood', 'question_ru', 'summary_ru', 'edit_prompt_en'],
  },
};

/**
 * «Редактировать» под фото фотосессии (просьба владельца 2026-11-30): агенту — ТОЛЬКО текст пользователя, без фото
 * (решение владельца: задача агента — сделать просьбу читаемой и английской). Как beautify: простые изменения,
 * без выдумок; дальше промпт и само фото уходят в Seedream 5.5.
 */
export async function planPhotoEdit(instruction) {
  const system = userInEnglish(`You rewrite a short photo-edit request (usually in Russian) into a clear English instruction for an image-editing model (Seedream 5.5). You do not see the photo — only the request.
- edit_prompt_en: English, at most 60 words. Start with "Edit this photo:" and state ONLY what the user asked, clearly and simply — translate and tidy it up, do not invent details, colors or extra changes. For removals write "remove <thing> and fill that area naturally". Then add exactly: "Keep everything else exactly the same: the same person, face, hair, body, pose, framing, background, lighting, colors, grain and image quality." The person is an adult — never make them look younger.
- understood: false only if the text is not a request to change a photo at all or cannot be understood; then question_ru — one short question to the user in Russian. Otherwise true and question_ru is "".
- summary_ru: one short sentence in Russian — what will change.`);
  const r = await run('text', async (m) => {
    const a = await askModel(m, { system, text: `Request: «${instruction}»`, images: imageSet([]), schema: PHOTO_EDIT_SCHEMA, thinking: 'low' });
    let data;
    try { data = JSON.parse(a.content); } catch { throw new Error(tr({ ru: `ответ не JSON: ${String(a.content).slice(0, 160)}`, en: `the reply is not JSON: ${String(a.content).slice(0, 160)}` })); }
    return { data, usd: a.usd, ms: a.ms };
  }, { what: 'правка фото' });
  return { plan: r.data, usd: r.usd || 0, ms: r.ms, title: r.title };
}

const WARDROBE_PLAN_SCHEMA = schemaOf('wardrobe_plan', {
  understood: { type: 'boolean' }, question_ru: str, summary_ru: str, short_title_ru: str,
  changes_en: { type: 'array', items: str }, take_from_references_en: { type: 'array', items: str },
  new_outfit_text_en: str, tattoos_en: str, covered_tattoos_en: str, head_changed: { type: 'boolean' }, head_en: str,
});

/**
 * Раздевалка словами и/или по фото: что именно поменять в образе.
 * Картинки: листы образа (v3 — портреты и в рост; старые — один лист), дальше — референсы («reference 1, 2…»).
 * instruction — текст пользователя (может быть пустым: тогда — вся одежда с референсов).
 * tattoos — тату текущего образа (обычно нет). Тату меняются только по явной просьбе (решение владельца 2026-11-26);
 * план отдаёт итоговый список (tattoos_en) и те, что скроются под новой одеждой (иначе модель картинок рисует,
 * например, голую руку с «рукавом» тату вместо рукава куртки).
 * Голова (решение владельца 2026-12-02): меняются причёска, головной убор или аксессуары на голове (заколки, банты,
 * очки, серьги) — head_changed и итоговая голова head_en: тогда перерисовываются оба листа, иначе только лист в рост.
 * currentHead — голова текущего образа, если её уже меняли (variant.headText).
 */
export async function planWardrobe({ sheetUrls, sheetUrl, refUrls = [], currentOutfit, currentHead = '', instruction, tattoos }) {
  const sheets = [].concat(sheetUrls || sheetUrl);
  const refs = refUrls.length ? `The next ${refUrls.length} image(s) are the user's references, called "reference 1"${refUrls.length > 1 ? `…"reference ${refUrls.length}"` : ''} in order.` : 'There are no reference images.';
  const lookImages = sheets.length > 1
    ? 'The FIRST image is the portrait sheet of the character (the face from the front and in three-quarter view; the plain grey T-shirt on it is a placeholder, not clothing). The SECOND image is the full-body sheet with the current outfit (front with a deliberately blurred face, back).'
    : 'The FIRST image is the character sheet with the current look.';
  const r = await ask('план раздевалки', userInEnglish(`You are a costume designer planning a change of outfit for a character. ${lookImages} ${refs}

Current outfit: ${currentOutfit || 'as on the character sheet'}
Current hair and head accessories: ${currentHead || 'as on the character sheet'}
Current tattoos of this look: ${tattoos || 'none'}
User request (may be in Russian, may be empty): ${instruction ? `«${instruction}»` : '(empty)'}

Rules:
- Change ONLY clothing, shoes, wearable accessories (bags, hats, glasses, jewelry, belts…) and objects the user asks to add (held in a hand or worn, e.g. an umbrella, a guitar, a phone, a coffee cup). Never change the face, body or skin. Tattoos: keep the current ones exactly; add, change or remove a tattoo ONLY when the user explicitly asks — never invent one. Change the hairstyle only if the user explicitly asks.
- THE HEAD: head_changed = true when the result changes anything on the head — the hairstyle, hair length or color, headwear (hat, cap, helmet, a hood worn up, a headband), hair accessories (bows, clips, scrunchies), glasses or sunglasses, earrings or other jewelry on the head and face — including removing one. Then head_en: the COMPLETE resulting hair and head accessories in English (style, length, color, every accessory with color and place), 25–70 words. Otherwise head_changed = false and head_en = "".
- If the request names specific items, change only those and keep the rest of the current outfit.
- If the request is empty and there are references, dress the character in the complete outfit of the main person in the references.
- If the user says to take something from a reference, describe that item precisely (type, color, material, details) and say which reference it is from. Ignore the people, faces, bodies, poses and backgrounds of the references.
- understood: false if the request is not about outfit or is too unclear to act on; then question_ru — one short question to the user in Russian.
- summary_ru: one sentence in Russian — what will change.
- short_title_ru: 2–5 words in Russian naming the new look for a list.
- changes_en: precise edit instructions in English, one per item ("replace the denim jacket with …", "add black aviator sunglasses …", "remove the helmet").
- take_from_references_en: one entry per item taken from a reference: "reference N: <precise description of the item>"; empty if none.
- new_outfit_text_en: the COMPLETE resulting outfit head to toe, one dense English paragraph (70–150 words).
- tattoos_en: the COMPLETE list of tattoos of the resulting look — the current ones plus/minus exactly what the user asked, each with exact body location, size, style, colors and design; "none" if there are none.
- covered_tattoos_en: which of the tattoos in tattoos_en (or which parts of them) become fully hidden under the RESULTING outfit, with the garment that hides them ("right arm sleeve tattoo — under the long leather sleeve"); "none" if nothing new is hidden or there are no tattoos.
image_ok: true only if you actually see the images.`), WARDROBE_PLAN_SCHEMA, [...sheets, ...refUrls]);
  return { plan: r.data, usd: 0, ms: r.ms, title: r.title };
}

/** Подробное описание одежды на фото-референсе (раздевалка). */
export async function describeOutfit(imageUrl) {
  const r = await ask('описание одежды', `You are a costume designer. Describe ONLY what the main person in the image wears, so precisely that an image model can dress another person in exactly the same outfit. Ignore the face, body, hair, pose and background. If the image is a character reference sheet (several views of one person, a blurred face on a full-body view), describe the one outfit shown on its full-body views; a plain grey T-shirt on portrait views is a placeholder, not part of the outfit.\n\n${outfitRules()}\n\nimage_ok: true only if you actually see the image.`, OUTFIT_SCHEMA, imageUrl, { thinking: 'medium' });
  return { outfit: r.data, usd: 0, ms: r.ms, title: r.title };
}
