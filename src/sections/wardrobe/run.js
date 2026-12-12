// Раздел «Раздевалка» — долгие шаги: план переодевания (лесенка 'text') и новые листы образа (Seedream 5.5).
// Листы v3: оба листа рисуются одновременно — лист в рост и портреты (владелец 2026-12-04: на портретах одежда образа
// у шеи и плеч; лицо — правкой портретов ПЕРВОГО образа, чтобы не «уплывало»). Файлы — tmp/wardrobe/<сессия>/.
// Готовое сохраняется новым образом (saveWardrobe).
import path from 'node:path';
import { InlineKeyboard } from 'grammy';
import * as store from '../../core/store.js';
import * as files from '../../core/files.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { planWardrobe, planPhotoEdit } from '../../kie/describe.js';
import { IMAGE_MODELS, closestAspect, SEEDREAM_ASPECTS } from '../../kie/images.js';
import { drawImage } from '../../core/draw.js';
import { probe } from '../../prepare/media.js';
import { wardrobePrompts } from '../../prompts/sheet.js';
import { sendMedia, editMedia } from '../../bot/media.js';
import { withDecision, asked, dropFromTrail, addTrail } from '../../bot/tasks.js';
import { HTML } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import * as frame from '../../bot/frame.js';
import { notifyFail, notifyAsk } from '../../bot/notify.js';
import { esc } from '../../bot/ui.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

const MODEL = chars.SHEET_MODEL; // листы образа — Seedream 5.5 (решение владельца 2026-12-02)

/**
 * Раздевалка: s.change = { text, images[] } — текст пользователя и/или его фото.
 * Агент составляет план (что поменять, что взять с каких фото, итоговая одежда, меняется ли голова), затем Seedream 5.5
 * правит лист в рост (image 1 — лист в рост, image 2 — портреты, image 3… — фото пользователя) и, если меняется голова,
 * портреты (image 1 — портреты, image 2… — фото). Образ на старом листе — оба листа заново по старому листу.
 */
export async function runWardrobe(api, sid, msgId) {
  let s = store.load(sid);
  // Шаги — живым статусом (текст шага и «печатает…», src/bot/live.js); готовое — отдельным сообщением, статус потом удаляем.
  // Задача из кадра «Входящих фото» (этап Л): шаг — подписью в самом кадре, без таймера; готовое — ответом на кадр.
  const fr = frame.holds(s);
  const step = (t) => (fr ? void frame.working(api, sid, `${views.frameHead(s)}\n${t}`) : live(api, s.chatId, msgId, t));
  try {
    const cv = chars.variant(s.charId, s.vid);
    const v3 = chars.lookKind(cv.variant) === 'v3';
    const refUrls = await files.links(s.change?.images || []);
    if (!s.plan) {
      step(views.wardrobeWorking('plan'));
      const currentOutfit = await chars.ensureOutfitText(s.charId, s.vid);
      const p = await planWardrobe({
        sheetUrls: await files.links(chars.lookImageKeys(cv.variant)), refUrls, currentOutfit, currentHead: cv.variant.headText || '',
        instruction: s.change?.text, tattoos: chars.lookTattoos(cv),
      });
      if (!p.plan.understood) {
        if (fr) { // в кадре ответа сообщением не ждём: причина — в кадре, дальше «Назад» или «Отмена»
          store.update(sid, (x) => { x.step = 'pick'; });
          return frame.fail(api, sid, `${views.frameFailHead(s)}\n${esc(p.plan.question_ru || tr({ ru: 'Не понял, какую одежду взять с этого фото.', en: 'I didn’t understand which outfit to take from this photo.' }))}`);
        }
        store.update(sid, (x) => { x.step = 'await_outfit'; x.change = null; });
        return notifyAsk(api, s.chatId, msgId, {
          text: `🤔 ${esc(p.plan.question_ru || tr({ ru: 'Не понял, что поменять. Напишите иначе или пришлите фото.', en: 'I didn’t understand what to change. Rephrase it or send a photo.' }))}`,
        });
      }
      s = store.update(sid, (x) => { x.plan = p.plan; x.outfit = { text: p.plan.new_outfit_text_en, title: p.plan.short_title_ru }; x.outfitTitle = p.plan.short_title_ru; });
    }
    const prompts = wardrobePrompts({
      base: v3 ? 'v3' : 'old', identityText: cv.character.identity.identity_text, tattoos: chars.lookTattoos(cv), plan: s.plan,
      currentHead: cv.variant.headText || '', refCount: refUrls.length, limit: IMAGE_MODELS[MODEL].maxPrompt,
    });
    step(`${views.wardrobeWorking(prompts.portrait ? 'both' : 'draw')}\n\n<i>${esc(s.plan.summary_ru || '')}</i>`);
    const sheet = await files.link(cv.variant.sheetKey);
    const face = await files.link(await chars.ensureFaceCrop(s.charId, s.vid)); // у листов v3 — сами портреты
    const base = v3 ? chars.faceBase(s.charId) : null; // портреты первого образа — с них лицо
    const faceFirst = base ? await files.link(base.key) : face;
    const n = nextN(s); // листы «Добавить» идут вперемешку — номер больше всех прежних
    const dir = sessionDir('wardrobe', sid);
    const started = Date.now();
    const drawn = await chars.drawLookSheets({
      dir, name: `sheet-${n}`,
      portrait: { prompts: prompts.portrait, imageUrls: v3 ? [faceFirst, ...refUrls] : [sheet, face, ...refUrls] },
      body: { prompts: prompts.body, imageUrls: v3 ? [sheet, face, ...refUrls] : [sheet, face, ...refUrls] },
    });
    const portraitFile = drawn.portrait?.file || cv.variant.portraitFile;
    const preview = await chars.gluePreview(portraitFile, drawn.body.file, path.join(dir, `sheet-${n}-preview.jpg`));
    const r = {
      n, file: drawn.body.file, portraitFile: drawn.portrait?.file || null, preview, model: MODEL, layout: 3,
      prompt: drawn.body.prompt, portraitPrompt: drawn.portrait?.prompt || null, usd: drawn.usd,
      seconds: Math.round((Date.now() - started) / 1000), saved: false,
    };
    s = store.update(sid, (x) => { x.results.push(r); x.step = 'result'; });
    const v = views.wardrobeResult(s, r);
    // В группе: «Сохранить» (новым образом в базу, сообщение персонажа в «Персонажах» покажет
    // его) и «Не нужно» — в «Корзину» (владелец 2026-12-04).
    // Из кадра «Входящих фото» (этап Л): три кнопки — «Сохранить», «Отменить», «Ещё раз»; лист — ответом на кадр,
    // кадр после этого «ждёт решения».
    const kb = fr ? frame.resultKb(s, `w${r.n}`, `wagain:${s.id}:${r.n}`)
      : withDecision(v.kb, s.id, `w${r.n}`, /^wsave:/, views.wardrobeDecision(s.id, r.n));
    // «Ещё раз» под готовым по кадру: новый лист встаёт на место прежнего (тот уходит в «Корзину»); не встал — ответом на кадр.
    const at = fr && s.redo ? await frame.redoPlace(api, sid, (id) => editMedia(api, s.chatId, id, { type: 'photo', file: preview, caption: v.caption }, kb)) : null;
    const sent = at ? { message_id: at }
      : await sendMedia(preview, (m) => api.sendPhoto(s.chatId, m, { ...HTML, caption: v.caption, reply_markup: kb, ...(fr ? frame.replyOpts(s) : {}) }));
    asked(s.id, `w${r.n}`, sent);
    if (fr) {
      addTrail(s.id, [sent.message_id]);
      return void await frame.settle(api, sid);
    }
    // Статус «Переодеваю…» больше не нужен — удалить совсем, не в «Корзину» (как «Фото готово», владелец 2026-12-04).
    await api.deleteMessage(s.chatId, msgId).catch(() => {});
    dropFromTrail(s.id, [msgId]);
  } catch (e) {
    console.error('[wardrobe]', e);
    if (fr) {
      store.update(sid, (x) => { x.step = 'pick'; });
      return void await frame.fail(api, sid, `${views.frameFailHead(s)}\n${esc(e.message)}`);
    }
    store.update(sid, (x) => { x.step = 'result'; });
    await notifyFail(api, s.chatId, msgId, {
      text: tr({
        ru: `✗ <b>Не получилось переодеть</b> · ${esc(s.charName || '')}\n${esc(e.message)}`,
        en: `✗ <b>Couldn't change the outfit</b> · ${esc(s.charName || '')}\n${esc(e.message)}`,
      }),
      kb: new InlineKeyboard().text(tr({ ru: 'Ещё раз', en: 'Redo' }), `wagain:${sid}`).text(tr({ ru: 'Другое изменение', en: 'Another change' }), `wother:${sid}`),
    });
  }
}

/** Номер нового листа: больше всех прежних (листы «Добавить» и «Ещё раз» идут вперемешку). */
const nextN = (s) => Math.max(0, ...(s.results || []).map((x) => x.n || 0)) + 1;

/** Отправить готовый лист (как в runWardrobe): «Сохранить» / «Отменить» в группе, статус — удалить. */
async function sendSheet(api, s, r, msgId) {
  const v = views.wardrobeResult(s, r);
  const kb = withDecision(v.kb, s.id, `w${r.n}`, /^wsave:/, views.wardrobeDecision(s.id, r.n));
  const sent = await sendMedia(r.preview, (m) => api.sendPhoto(s.chatId, m, { ...HTML, caption: v.caption, reply_markup: kb }));
  asked(s.id, `w${r.n}`, sent);
  await api.deleteMessage(s.chatId, msgId).catch(() => {});
  dropFromTrail(s.id, [msgId]);
}

/**
 * «Добавить» (владелец 2026-12-04): деталь к уже нарисованному листу №s.adding.of — текст и, если есть, фото детали.
 * Агент без зрения (planPhotoEdit) делает из текста промпт правки, Seedream 5.5 правит оба листа результата (в рост и
 * портреты) с фото детали как образцом. Новый лист — с теми же кнопками: сохранить, отменить, ещё раз, добавить дальше.
 */
export async function runWardrobeAdd(api, sid, msgId) {
  let s = store.load(sid);
  const step = (t) => live(api, s.chatId, msgId, t);
  const add = s.adding || {};
  try {
    const base = (s.results || []).find((x) => x.n === add.of);
    if (!base) throw new Error(tr({ ru: 'лист, к которому добавлять, не найден', en: 'the sheet to add to was not found' }));
    step(tr({ ru: '🧠 Разбираю, что добавить…', en: '🧠 Working out what to add…' }));
    const { plan } = await planPhotoEdit(add.text);
    if (!plan.understood) {
      store.update(sid, (x) => { x.step = 'await_add'; });
      return notifyAsk(api, s.chatId, msgId, {
        text: `🤔 ${esc(plan.question_ru || tr({ ru: 'Не понял, что добавить. Напишите иначе.', en: 'I didn’t understand what to add. Rephrase it.' }))}`,
      });
    }
    step(`${views.wardrobeWorking('add')}\n\n<i>${esc(plan.summary_ru || '')}</i>`);
    const cv = chars.variant(s.charId, s.vid);
    const dir = sessionDir('wardrobe', sid);
    const refUrls = await files.links(add.images || []);
    const prompt = `${plan.edit_prompt_en} This is a character reference sheet: keep its layout and every view consistent.`
      + (refUrls.length ? ' Take the added item exactly as it looks in the additional reference image(s).' : '');
    const n = nextN(s);
    const started = Date.now();
    const editSheet = async (file, label) => {
      const key = `wardrobe/${sid}/sheet-${base.n}-${label}-base.png`;
      await files.put(key, file, 'image/png');
      const m = await probe(file);
      return drawImage({
        model: 'seedream', prompt, imageUrls: [await files.link(key), ...refUrls],
        aspect: closestAspect(m.width, m.height, SEEDREAM_ASPECTS), dir, name: `sheet-${n}-${label}`, r2Prefix: `wardrobe/${sid}`,
      });
    };
    const [body, portrait] = await Promise.all([editSheet(base.file, 'body'), base.portraitFile ? editSheet(base.portraitFile, 'portraits') : null]);
    const portraitFile = portrait?.file || base.portraitFile || cv?.variant.portraitFile;
    const preview = await chars.gluePreview(portraitFile, body.file, path.join(dir, `sheet-${n}-preview.jpg`));
    const detail = plan.edit_prompt_en.replace(/^Edit this photo:\s*/i, '').split(/\s*Keep everything else/i)[0].trim();
    const r = {
      n, file: body.file, portraitFile: portrait?.file || base.portraitFile || null, preview, model: 'seedream', layout: 3,
      prompt, usd: body.usd + (portrait?.usd || 0), seconds: Math.round((Date.now() - started) / 1000), saved: false,
      add: { of: base.n, text: add.text, images: add.images || [], summary: plan.summary_ru || '' },
      title: `${base.title || s.outfitTitle || tr({ ru: 'новая одежда', en: 'new outfit' })} +`,
      outfitText: [base.outfitText || s.outfit?.text, detail].filter(Boolean).join(' Also: '),
    };
    s = store.update(sid, (x) => { x.results.push(r); x.step = 'result'; x.adding = null; });
    await sendSheet(api, s, r, msgId);
  } catch (e) {
    console.error('[wardrobe add]', e);
    store.update(sid, (x) => { x.step = 'result'; });
    await notifyFail(api, s.chatId, msgId, {
      text: tr({
        ru: `✗ <b>Добавить не получилось</b> · ${esc(s.charName || '')}\n${esc(e.message)}`,
        en: `✗ <b>Couldn’t add it</b> · ${esc(s.charName || '')}\n${esc(e.message)}`,
      }),
      kb: add.of ? new InlineKeyboard().text(tr({ ru: 'Добавить ещё раз', en: 'Add again' }), `wadd:${sid}:${add.of}`) : undefined,
    });
  }
}

/**
 * Сохранить результат раздевалки новым образом персонажа («вместо образа» убрано 2026-12-05). Портреты — новые (у старых
 * результатов, до 2026-12-04, могли остаться портреты прежнего образа). Голова образа (headText) — из плана, если
 * менялась, иначе — как у прежнего образа.
 */
export async function saveWardrobe(sid, n) {
  const s = store.load(sid);
  const r = s.results.find((x) => x.n === Number(n));
  if (!r) throw new Error(tr({ ru: 'Результат не найден', en: 'Result not found' }));
  if (r.saved) return { s, r };
  const base = chars.variant(s.charId, s.vid)?.variant;
  if (!r.portraitFile && !base?.portraitKey) throw new Error(tr({ ru: 'Этот лист сделан до перехода на два листа — переоденьте заново.', en: 'This sheet was made before the switch to two sheets — change the clothes again.' }));
  const portrait = r.portraitFile ? { file: r.portraitFile } : { file: base.portraitFile, key: base.portraitKey };
  const headText = s.plan?.head_changed && s.plan.head_en ? s.plan.head_en : (base?.headText || '');
  // Лист «Добавить» помнит своё название и одежду с добавленной деталью (r.title, r.outfitText).
  const meta = { title: r.title || s.outfit?.title, outfitText: r.outfitText || s.outfit?.text, tattoos: s.plan?.tattoos_en, headText };
  const { variant } = await chars.addVariant(s.charId, { bodyFile: r.file, portrait }, meta);
  const upd = store.update(sid, (x) => { const y = x.results.find((z) => z.n === r.n); y.saved = true; y.vid = variant.vid; });
  return { s: upd, r: upd.results.find((x) => x.n === r.n) };
}
