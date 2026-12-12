// Раздел «Фотосессия» — долгий шаг: персонаж в кадре по фото-референсу (описание референса + Seedream 5.5, 2K).
// Файлы — tmp/photos/<сессия>/, копии в R2 — photos/<сессия>/.
import path from 'node:path';
import * as store from '../../core/store.js';
import * as files from '../../core/files.js';
import * as chars from '../../core/characters.js';
import { sessionDir } from '../../core/paths.js';
import { drawImage, download } from '../../core/draw.js';
import { describePhotoRecipe, planPhotoEdit } from '../../kie/describe.js';
import { closestAspect, SEEDREAM_ASPECTS } from '../../kie/images.js';
import { probe } from '../../prepare/media.js';
import { photoDrawPrompt } from '../../prompts/photo.js';
import { sendFile, editFile, fileName } from '../../bot/media.js';
import { withDecision, asked, dropFromTrail, addTrail } from '../../bot/tasks.js';
import { edit, saveIncomingImage } from '../../bot/helpers.js';
import { live } from '../../bot/live.js';
import * as frame from '../../bot/frame.js';
import { notifyFail } from '../../bot/notify.js';
import { esc } from '../../bot/ui.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

const MODEL = 'seedream'; // Seedream 5.5, 2K, nsfw_checker: false (решение владельца 2026-11-29)

/**
 * Номер нового фото — сразу, до генерации: «Ещё вариант» и правка могут идти одновременно, и номер по длине списка
 * в конце дал бы двум фото один номер (и один файл). store.update синхронный — два вызова не получат один номер.
 */
function reserveN(sid) {
  let n = 0;
  store.update(sid, (x) => { n = Math.max(x.lastN || 0, ...(x.images || []).map((i) => i.n || 0)) + 1; x.lastN = n; });
  return n;
}

/**
 * Готовое фото — файлом в исходном 2K (просьба владельца 2026-12-01: фото Telegram пережимает, качество терялось);
 * с 2026-12-07 файл — JPEG (модель отдаёт PNG, перекодирует drawImage). Имя — «Лилия — фото №3.jpg». Кнопки и
 * подпись — те же, у документа они тоже есть.
 */
async function sendResult(api, s, rec) {
  const v = views.photoResult(s, rec);
  // Первым рядом — «Сохранить» (пара «референс + фото» и оригинал — в «Готовые фото») и «Не нужно» (src/bot/tasks.js).
  const ref = `p${rec.n}`;
  // Из кадра «Входящих фото» (этап Л, владелец 2026-12-07): три кнопки — «Сохранить», «Отменить», «Ещё раз»; фото —
  // ответом на кадр. «Редактировать», «Другая одежда», «Другой референс» там нет: другой образ или одежда — снова
  // «Фотостудия» под кадром.
  const fr = frame.holds(s);
  const filename = fileName([s.charName, tr({ ru: `фото №${rec.n}`, en: `photo ${rec.n}` })], path.extname(rec.file) || '.jpg');
  const kb = fr ? frame.resultKb(s, ref, `pagain:${s.id}`) : withDecision(v.kb, s.id, ref);
  // «Ещё раз» под готовым по кадру: новый вариант встаёт на место прежнего (тот уходит в «Корзину»). Не встал — обычным
  // ответом на кадр, как первый результат.
  if (fr && s.redo) {
    const at = await frame.redoPlace(api, s.id, (msgId) => editFile(api, s.chatId, msgId, rec.file, { filename, caption: v.caption, kb }));
    if (at) {
      asked(s.id, ref, { message_id: at });
      return { message_id: at };
    }
  }
  const m = await sendFile(api, s.chatId, rec.file, {
    filename, caption: v.caption, kb,
    ...(fr ? { replyTo: s.frame.msgId, extra: s.frame.threadId ? { message_thread_id: s.frame.threadId } : {} } : {}),
  });
  asked(s.id, ref, m);
  if (fr) addTrail(s.id, [m.message_id]);
  return m;
}

/**
 * Статус («Рисую фото…», «Правлю фото…») после готового — удалить совсем, не в «Корзину» (владелец 2026-12-04: «Фото
 * готово за N с» висело в теме). Удаляем после отправки готового: не дошло — на месте статуса встанет ошибка.
 */
async function dropStatus(api, s, msgId) {
  if (!msgId) return;
  await api.deleteMessage(s.chatId, msgId).catch(() => {});
  dropFromTrail(s.id, [msgId]);
}

/** Отказ фильтра Seedream — по-русски; повтор обычно проходит. */
function failText(e) {
  return /sensitive information/i.test(e.message)
    ? tr({
      ru: 'Seedream отказался рисовать: его фильтр посчитал результат «чувствительным». Попробуйте ещё раз — повтор часто проходит.',
      en: 'Seedream refused to draw: its filter found the result “sensitive”. Try again — a retry often goes through.',
    })
    : e.message;
}

/**
 * Фотосессия v3 (2026-11-29, идея владельца): правка референса заменена рисованием. Раньше Nano Banana 2 правил
 * референс и вставлял лицо со студийного портрета — лицо выбивалось из кадра (свой свет, резкость, чистота). Теперь
 * агент лесенки 'text' (Claude первым) подробно описывает референс — зоны кадра, позу, камеру, свет на лице, цвет,
 * качество снимка, одежду отдельно, — и Seedream 5.5 рисует новое фото: лицо и лист образа — кто это, референс —
 * только пример кадра. Тест на 4 референсах: лицо вписывается, поза и одежда как на референсе, ≈ $0.053 за фото.
 */
export async function runPhotoSwap(api, sid, msgId) {
  let s = store.load(sid);
  const dir = sessionDir('photo', sid);
  // Задача из кадра «Входящих фото» (этап Л): шаг — подписью в самом кадре (заглушка-анимация, без таймера).
  const fr = frame.holds(s);
  const step = (t) => (fr ? void frame.working(api, sid, `${views.frameHead(s)}\n${t}`) : live(api, s.chatId, msgId, t));
  try {
    const cv = chars.variant(s.charId, s.vid);
    // В кадре референс — само фото кадра: сохраняем его только теперь, когда генерацию запустили.
    if (fr && !s.refKey) {
      const { key } = await saveIncomingImage(api, s.frame.fileId, dir, 'ref', `photos/${sid}`);
      s = store.update(sid, (x) => { x.refKey = key; });
    }
    // Описание референса кэшируется в сессии (refRecipe); у сессий до 2026-11-29 его нет — описываем заново.
    if (!s.refRecipe) {
      step(tr({ ru: '👀 Изучаю референс: кадр, поза, камера, свет…', en: '👀 Studying the reference: frame, pose, camera, light…' }));
      const d = await describePhotoRecipe(await files.link(s.refKey));
      const refFile = files.local(s.refKey) || await download(await files.link(s.refKey), path.join(dir, 'ref-for-size.jpg'));
      const m = await probe(refFile);
      s = store.update(sid, (x) => { x.refRecipe = d.recipe; x.refAspect = closestAspect(m.width, m.height, SEEDREAM_ASPECTS); });
    }
    step(tr({ ru: '🧩 Готовлю образ персонажа…', en: '🧩 Preparing the character’s look…' }));
    const [faceKey, outfitText] = await Promise.all([
      chars.ensureFaceCrop(s.charId, s.vid),
      s.mode === 'mine' ? chars.ensureOutfitText(s.charId, s.vid) : Promise.resolve(cv.variant.outfitText),
    ]);
    step(views.photoWorking());
    const n = reserveN(sid);
    const img = await drawImage({
      model: MODEL,
      prompt: photoDrawPrompt({ recipe: s.refRecipe, identityText: chars.lookIdentity(cv), outfit: s.mode, outfitText, layout: { v3: 3, v2: 2, v1: 1 }[chars.lookKind(cv.variant)], tattoos: chars.lookTattoos(cv) }),
      imageUrls: await files.links([faceKey, cv.variant.sheetKey, s.refKey]), aspect: s.refAspect || 'auto',
      dir, name: `photo-${n}`, r2Prefix: `photos/${sid}`, jpeg: true,
    });
    const rec = { n, mode: s.mode, ...img };
    s = store.update(sid, (x) => { (x.images ||= []).push(rec); x.step = 'image_ready'; });
    await sendResult(api, s, rec);
    if (fr) return void await frame.settle(api, sid); // кадр «ждёт решения»
    await dropStatus(api, s, msgId);
  } catch (e) {
    console.error('[photo]', e);
    store.update(sid, (x) => { x.step = 'choose_mode'; });
    if (fr) return void await frame.fail(api, sid, `${tr({ ru: '✗ <b>Фотостудия: не получилось</b>', en: '✗ <b>Photo Studio: failed</b>' })} · ${esc(s.charName || '')}\n${esc(failText(e))}`);
    await notifyFail(api, s.chatId, msgId, { text: `${tr({ ru: '✗ <b>Фотостудия: не получилось</b>', en: '✗ <b>Photo Studio: failed</b>' })} · ${esc(s.charName || '')}\n${esc(failText(e))}`, kb: views.chooseMode(s).kb });
  }
}

/** Пропорции правки — как у самого фото (у старых снимков Nano Banana 2 бывают 4:5, которых нет у Seedream). */
async function aspectOf(img, fallback) {
  try {
    const m = await probe(await files.ensureLocal(img.file)); // после уборки — из Telegram
    return closestAspect(m.width, m.height, SEEDREAM_ASPECTS);
  } catch {
    return SEEDREAM_ASPECTS.includes(fallback) ? fallback : 'auto';
  }
}

/**
 * «Редактировать» (просьба владельца 2026-11-30): текст пользователя (s.editing.text) → агент лесенки 'text' делает
 * короткий промпт правки → Seedream 5.5 правит само фото (одна картинка на входе). Результат — новое фото в той же
 * фотосессии с пометкой edit (какое фото и что просили); его тоже можно править дальше.
 */
export async function runPhotoEdit(api, sid, msgId) {
  let s = store.load(sid);
  const dir = sessionDir('photo', sid);
  const say = (t, kb) => edit(api, s.chatId, msgId, t, kb);
  const src = (s.images || []).find((x) => x.n === s.editing?.n);
  try {
    if (!src) throw new Error(tr({ ru: 'исходное фото не найдено', en: 'the source photo was not found' }));
    const { plan } = await planPhotoEdit(s.editing.text); // агенту — только текст (решение владельца 2026-11-30)
    if (!plan.understood) {
      // Ждём новый текст — вопрос агента на месте статуса.
      s = store.update(sid, (x) => { x.step = 'await_edit'; });
      return say(`❓ ${esc(plan.question_ru || tr({ ru: 'Не понял, что поменять. Напишите по-другому.', en: 'I did not get what to change. Please put it differently.' }))}`, views.askEdit(s, src.n).kb);
    }
    live(api, s.chatId, msgId, views.editWorking(plan.summary_ru));
    const n = reserveN(sid);
    const img = await drawImage({
      model: MODEL, prompt: plan.edit_prompt_en, imageUrls: await files.links([src.key]), aspect: await aspectOf(src, s.refAspect),
      dir, name: `photo-${n}`, r2Prefix: `photos/${sid}`, jpeg: true,
    });
    const rec = { n, mode: src.mode, edit: { of: src.n, text: s.editing.text, summary: plan.summary_ru }, ...img };
    s = store.update(sid, (x) => { (x.images ||= []).push(rec); x.step = 'image_ready'; x.editing = null; });
    await sendResult(api, s, rec);
    await dropStatus(api, s, msgId);
  } catch (e) {
    console.error('[photo edit]', e);
    store.update(sid, (x) => { x.step = 'image_ready'; });
    await notifyFail(api, s.chatId, msgId, {
      text: `${tr({ ru: '✗ <b>Правка фото: не получилось</b>', en: '✗ <b>Photo edit failed</b>' })} · ${esc(s.charName || '')}\n${esc(failText(e))}`,
      kb: src ? views.editFailKb(s, src.n) : undefined,
    });
  }
}
