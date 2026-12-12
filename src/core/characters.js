// База персонажей владельца. Персонаж = имя + фоторобот (лицо, фигура; составляется один раз) + образы.
// Тату с фото не переносятся (решение владельца 2026-11-26): у образа они есть, только если их добавили в раздевалке.
// Образ (вариант) = листы персонажа + описание одежды. Первый образ — по присланному фото, следующие — из раздевалки.
// Листы v3 (решение владельца 2026-12-02, src/prompts/sheet.js): ДВЕ картинки 2K, рисуются одновременно (Seedream 5.5) —
// портреты (анфас и 3/4: portraitFile/portraitKey) и в рост (спереди с замазанным лицом и сзади: file/sheetKey);
// preview — обе, склеенные одна под другой, только для показа в Telegram. Моделям уходят обе картинки по отдельности
// (lookImageKeys). Образы раздевалки, где голова не менялась, делят портреты с образом, из которого их переодели.
// Старые листы (v1 — один портрет, v2 — три портрета на одной картинке) продолжают работать.
// Хранение: data/characters/<id>.json + файлы в data/characters/<id>/; моделям — ссылкой (R2 или kie.ai, src/core/files.js).
// Пути к файлам в JSON — относительно папки проекта (src/core/paths.js).
// Удалить образ (пульт → «Образы», 2026-12-05) и персонажа (2026-12-04) — насовсем, с файлами; боди удалить нельзя.
// Новый персонаж сначала черновик (draft: true): в базе он после «Сохранить».
// Портреты каждого образа — с его одеждой у шеи и плеч (2026-12-04); лицо — с портретов первого образа (faceBase).
// Персонажи — свои в каждой группе (решение владельца 2026-12-03): space — чат, где персонажа создали; в другой группе
// его нет. Старые, без space, видны везде.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { FFMPEG as ffmpegPath } from './bins.js';
import { tr } from './i18n.js';
import { DATA_DIR } from './config.js';
import { here } from './place.js';
import { inSpace } from './spaces.js';
import { toStored, fromStored } from './paths.js';
import * as files from './files.js';
import { describePerson, describeOutfit, planMix } from '../kie/describe.js';
import { generateImageFit, IMAGE_MODELS } from '../kie/images.js';
import { wait } from '../kie/seedance.js';
import { newLookPrompts, wishEditPrompts, SHEET_LAYOUT_VERSION, PORTRAIT_ASPECT, BODY_ASPECT, hasTattoos, baseTitle, BASE_OUTFIT } from '../prompts/sheet.js';

const DIR = path.join(DATA_DIR, 'characters');
// Листы образа — Seedream 5.5, 2K (решение владельца 2026-12-02; до этого — Nano Banana 2 одним листом).
export const SHEET_MODEL = 'seedream';
fs.mkdirSync(DIR, { recursive: true });

const MIME = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const fileOf = (id) => path.join(DIR, `${id}.json`);
const newId = (p) => `${p}${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;

function writeJson(f, data) {
  fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(f + '.tmp', f);
}

export const get = (id) => { try { return fromStored(JSON.parse(fs.readFileSync(fileOf(id), 'utf8'))); } catch { return null; } };
const save = (c) => { c.updatedAt = new Date().toISOString(); writeJson(fileOf(c.id), toStored(c)); return c; };

/** Пространство, где сейчас работают (чат), или undefined — вне обработки сообщений (скрипты): тогда все. */
export const spaceHere = () => { const p = here(); return p && !p.archive && p.chatId ? p.chatId : undefined; };
// Своя запись или старая, без space: src/core/spaces.js.

const readAll = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.json'))
  .map((f) => { try { return fromStored(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))); } catch { return null; } })
  .filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

/**
 * Персонажи пространства space (по умолчанию — где сейчас работают), старые первыми. Черновики (новый персонаж, которого
 * ещё не сохранили — владелец 2026-12-04) — не в базе: их показывает drafts().
 */
export function list(space = spaceHere()) {
  return readAll().filter((c) => !c.draft && inSpace(c, space));
}

/** Черновики пространства space: новые персонажи без «Сохранить» — старые первыми. */
export function drafts(space = spaceHere()) {
  return readAll().filter((c) => c.draft && inSpace(c, space) && c.variants.some((v) => !v.deleted));
}

/** Поменять персонажа: fn(c) правит его на месте. Возвращает сохранённого. */
export function patch(id, fn) {
  const c = get(id);
  if (!c) throw new Error(tr({ ru: 'Персонаж не найден', en: 'Character not found' }));
  fn(c);
  return save(c);
}

/** Черновик — в базу. */
export const saveDraft = (id) => patch(id, (c) => { delete c.draft; c.savedAt = new Date().toISOString(); });

/** Все ключи хранилища персонажа (листы, портреты, исходные фото, прежние версии) — characters/<id>/… */
function storageKeys(c) {
  const out = new Set();
  const walk = (x) => {
    if (typeof x === 'string') { if (x.startsWith(`characters/${c.id}/`)) out.add(x); } else if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk(toStored(c));
  return [...out];
}

/**
 * Удалить персонажа НАСОВСЕМ (владелец 2026-12-04: удаление из General — сразу и файлы, «чтобы не засорять память»;
 * так же — «Отменить» у черновика): файлы в хранилище (R2), папка и карточка на диске. Готовые видео и фото с ним
 * остаются в своих задачах. Не удалось убрать файл из R2 — ошибка, на диске ничего не тронуто (можно повторить).
 */
export async function removeCharacter(id) {
  const c = get(id);
  if (!c) throw new Error(tr({ ru: 'Персонаж не найден', en: 'Character not found' }));
  for (const key of storageKeys(c)) await files.remove(key);
  fs.rmSync(path.join(DIR, id), { recursive: true, force: true });
  fs.rmSync(fileOf(id), { force: true });
  return c;
}

/** Плоский список «персонаж × вариант» для листания (без удалённых образов) — в пространстве space. */
export function items(space = spaceHere()) {
  return list(space).flatMap((c) => {
    const alive = c.variants.filter((v) => !v.deleted);
    return alive.map((v) => ({ charId: c.id, vid: v.vid, name: c.name, title: v.title, count: alive.length }));
  });
}

export function variant(charId, vid) {
  const c = get(charId);
  const v = c?.variants.find((x) => x.vid === vid);
  return c && v ? { character: c, variant: v } : null;
}

/** Превью для Telegram: JPEG до 1600 px по ширине (оригинал листа бывает 2–8 МБ PNG). */
export function makePreview(src, out) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-v', 'error', '-y', '-i', src, '-vf', 'scale=min(1600\\,iw):-2', '-q:v', '3', out], { windowsHide: true });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(tr({ ru: `превью не сделалось (ffmpeg ${code})`, en: `couldn’t make the preview (ffmpeg ${code})` })))));
  });
}

/**
 * Портрет персонажа для первого уровня листания (владелец 2026-12-04: «выбор персонажа по портрету»): лист портретов
 * первого живого образа, сжатый в JPEG рядом с листом (делается один раз, ffmpeg — бесплатно). У старых листов
 * (v1, v2) портретов отдельной картинкой нет — тогда склейка образа.
 */
export async function portraitPreview(charId) {
  const v = get(charId)?.variants.find((x) => !x.deleted);
  if (!v) return null;
  if (!(v.layout >= 3 && v.portraitFile && fs.existsSync(v.portraitFile))) return v.preview;
  const out = `${v.portraitFile.replace(/\.\w+$/, '')}-small.jpg`;
  if (!fs.existsSync(out)) {
    try { await makePreview(v.portraitFile, out); } catch (e) { console.warn('[chars] портрет:', e.message); return v.preview; }
  }
  return out;
}

/** Две картинки одна под другой (портреты сверху, в рост снизу), 1280 px по ширине — только для показа в Telegram. */
export function gluePreview(topFile, bottomFile, out) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-v', 'error', '-y', '-i', topFile, '-i', bottomFile, '-filter_complex',
      '[0:v]scale=1280:-2[a];[1:v]scale=1280:-2[b];[a][b]vstack=inputs=2', '-q:v', '3', out], { windowsHide: true });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(tr({ ru: `склейка листов не сделалась (ffmpeg ${code})`, en: `couldn’t join the sheets (ffmpeg ${code})` })))));
  });
}

/**
 * Листы v3 образа: копии в папку персонажа и R2, склейка для показа. portrait — { file } нарисованные портреты или
 * { file, key } чужие (образ раздевалки делит портреты с прежним образом — не копируем). Возвращает поля варианта.
 * Имена новые (<vid>-portraits, <vid>-body, <vid>-sheet.jpg): файлы прежнего листа того же образа не затираются.
 */
async function storeLook(charId, vid, { portrait, bodyFile }) {
  const dir = path.join(DIR, charId);
  fs.mkdirSync(dir, { recursive: true });
  const put = async (src, name) => {
    const ext = path.extname(src).toLowerCase() || '.png';
    const file = path.join(dir, `${vid}-${name}${ext}`);
    // Лист из раздевалки мог уйти с диска (уборка через час) — вернётся из Telegram.
    if (path.resolve(src) !== path.resolve(file)) fs.copyFileSync(await files.ensureLocal(src), file);
    const key = `characters/${charId}/${vid}-${name}${ext}`;
    await files.put(key, file, MIME[ext] || 'image/png');
    return { file, key };
  };
  const body = await put(bodyFile, 'body');
  const por = portrait.key ? portrait : await put(portrait.file, 'portraits');
  const preview = await gluePreview(por.file, body.file, path.join(dir, `${vid}-sheet.jpg`));
  return { layout: SHEET_LAYOUT_VERSION, file: body.file, sheetKey: body.key, portraitFile: por.file, portraitKey: por.key, preview };
}

/** Одна картинка листа на Seedream 5.5 → файл. Отказ — ошибка с причиной от kie.ai. */
async function drawSheet(prompts, imageUrls, aspect, out) {
  const { taskId, prompt } = await generateImageFit(SHEET_MODEL, { prompts, imageUrls, aspect });
  const st = await wait(taskId, { every: 5000, timeout: 10 * 60 * 1000 });
  if (st.state !== 'success') throw new Error(tr({
    ru: `${IMAGE_MODELS[SHEET_MODEL].title} не нарисовал лист: ${st.failMsg || 'без причины'}${st.failCode ? ` (код ${st.failCode})` : ''}`,
    en: `${IMAGE_MODELS[SHEET_MODEL].title} failed to draw the sheet: ${st.failMsg || 'no reason given'}${st.failCode ? ` (code ${st.failCode})` : ''}`,
  }));
  const res = await fetch(st.urls[0]);
  if (!res.ok) throw new Error(tr({ ru: `не удалось скачать лист: HTTP ${res.status}`, en: `couldn’t download the sheet: HTTP ${res.status}` }));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  return { file: out, taskId, prompt, usd: st.usd || 0 };
}

/**
 * Оба листа образа ОДНОВРЕМЕННО (решение владельца 2026-12-02): portrait — { prompts, imageUrls } или null (портреты
 * не меняются), body — { prompts, imageUrls }. Файлы — в dir: <name>-portraits.png, <name>-body.png.
 * Возвращает { portrait: {file, taskId, prompt, usd} | null, body: {...}, usd }.
 */
export async function drawLookSheets({ dir, name, portrait, body }) {
  const [p, b] = await Promise.all([
    portrait ? drawSheet(portrait.prompts, portrait.imageUrls, PORTRAIT_ASPECT, path.join(dir, `${name}-portraits.png`)) : null,
    drawSheet(body.prompts, body.imageUrls, BODY_ASPECT, path.join(dir, `${name}-body.png`)),
  ]);
  return { portrait: p, body: b, usd: (p?.usd || 0) + b.usd };
}

/** Картинки образа для моделей по порядку: v3 — портреты и в рост, старые — один лист. */
export const lookImageKeys = (v) => (v.layout >= 3 && v.portraitKey ? [v.portraitKey, v.sheetKey] : [v.sheetKey]);
/** Макет листа образа для промптов: v3 (две картинки), v2 (три портрета на листе), v1 (один портрет). */
export const lookKind = (v) => (v.layout >= 3 && v.portraitKey ? 'v3' : v.layout >= 2 ? 'v2' : 'v1');

/**
 * Фоторобот образа для промптов: фоторобот персонажа + причёска и аксессуары головы этого образа, если их меняли
 * в раздевалке (variant.headText; иначе фоторобот говорит о волосах как на исходном фото).
 */
export function lookIdentity({ character, variant }) {
  const base = character.identity?.identity_text || '';
  return variant.headText ? `${base} In this look the hair and head accessories are: ${variant.headText}` : base;
}

/**
 * Новый персонаж из присланного фото. В базу идёт не само фото, а нарисованные по нему листы v3:
 * 1) лесенка 'text' — фоторобот (лицо, фигура) и одежда по фото; тату с фото не берутся;
 * 2) Seedream 5.5 (2K) — портреты (анфас, 3/4) и лист в рост (спереди с замазанным лицом, сзади), одновременно.
 * Исходное фото хранится рядом (source) — для справки, в листание не попадает.
 * onStep('describe' | 'draw' | 'save') — для статуса в боте. space — чат (группа), чей это персонаж.
 */
export async function create(srcFile, { name, space = spaceHere(), draft = false, onStep = () => {} } = {}) {
  const id = newId('c');
  const dir = path.join(DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(srcFile).toLowerCase() || '.jpg';
  const sourceFile = path.join(dir, `source${ext}`);
  fs.copyFileSync(srcFile, sourceFile);
  const sourceKey = `characters/${id}/source${ext}`;
  await files.put(sourceKey, sourceFile, MIME[ext] || 'image/jpeg');

  onStep('describe');
  const d = await describePerson(await files.link(sourceKey));

  onStep('draw');
  // Первый образ — базовый, в боди телесного цвета (владелец 2026-12-04); одежда с фото — в photoOutfit, для справки.
  const prompts = newLookPrompts({ src: 'photo', identityText: d.identity.identity_text, outfitText: BASE_OUTFIT, limit: IMAGE_MODELS[SHEET_MODEL].maxPrompt });
  const urls = await files.links([sourceKey]);
  const drawn = await drawLookSheets({ dir, name: 'v1-generated', portrait: { prompts: prompts.portrait, imageUrls: urls }, body: { prompts: prompts.body, imageUrls: urls } });

  onStep('save');
  const img = await storeLook(id, 'v1', { portrait: { file: drawn.portrait.file }, bodyFile: drawn.body.file });
  return save({
    id, name: (name || d.identity.short_name || tr({ ru: 'Персонаж', en: 'Character' })).trim(), createdAt: new Date().toISOString(), ...(space != null ? { space } : {}),
    ...(draft ? { draft: true } : {}), identity: d.identity, source: { file: sourceFile, key: sourceKey }, describedBy: d.title, photoOutfit: d.outfit,
    sheetPrompt: drawn.body.prompt, portraitPrompt: drawn.portrait.prompt, sheetModel: SHEET_MODEL, spent: drawn.usd,
    variants: [{ vid: 'v1', title: baseTitle(), kind: 'created', base: true, tattoos: '', outfitText: BASE_OUTFIT, ...img, taskId: drawn.body.taskId, portraitTaskId: drawn.portrait.taskId, createdAt: new Date().toISOString() }],
  });
}

/**
 * Новый персонаж из нескольких фото или с подписью (решения владельца 2026-11-26). Одно фото без подписи — create().
 * Агент смотрит фото (и подпись — что от кого взять; без подписи — смешать всех поровну) и описывает ОДНОГО нового
 * человека и его одежду — до рисования: оба листа рисуются одновременно, и одно описание держит их одинаковыми.
 * Тату с фото не переносятся. Исходные фото — рядом (source-N), в листание не попадают.
 * onStep('plan' | 'mix' | 'save').
 */
export async function createFromPhotos(srcFiles, { instruction = '', name, space = spaceHere(), draft = false, onStep = () => {} } = {}) {
  const text = String(instruction || '').trim();
  if (srcFiles.length === 1 && !text) return create(srcFiles[0], { name, space, draft, onStep });
  const id = newId('c');
  const dir = path.join(DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const sources = [];
  for (const [i, src] of srcFiles.entries()) {
    const ext = path.extname(src).toLowerCase() || '.jpg';
    const file = path.join(dir, `source-${i + 1}${ext}`);
    fs.copyFileSync(src, file);
    const key = `characters/${id}/source-${i + 1}${ext}`;
    await files.put(key, file, MIME[ext] || 'image/jpeg');
    sources.push({ file, key });
  }
  const urls = await files.links(sources.map((x) => x.key));

  onStep('plan');
  const plan = await planMix(urls, text);

  onStep('mix');
  const prompts = newLookPrompts({
    src: 'photos', count: urls.length, take: plan.take, identityText: plan.identity.identity_text, outfitText: BASE_OUTFIT,
    limit: IMAGE_MODELS[SHEET_MODEL].maxPrompt,
  });
  const drawn = await drawLookSheets({ dir, name: 'v1-generated', portrait: { prompts: prompts.portrait, imageUrls: urls }, body: { prompts: prompts.body, imageUrls: urls } });

  onStep('save');
  const img = await storeLook(id, 'v1', { portrait: { file: drawn.portrait.file }, bodyFile: drawn.body.file });
  return save({
    id, name: (name || plan.identity.short_name || tr({ ru: 'Персонаж', en: 'Character' })).trim(), createdAt: new Date().toISOString(), ...(space != null ? { space } : {}),
    ...(draft ? { draft: true } : {}), identity: plan.identity, source: { ...sources[0], files: sources }, mixedFrom: sources.length, instruction: text,
    describedBy: plan.title, photoOutfit: plan.outfit, sheetPrompt: drawn.body.prompt, portraitPrompt: drawn.portrait.prompt, sheetModel: SHEET_MODEL, spent: drawn.usd,
    variants: [{ vid: 'v1', title: baseTitle(), kind: 'created', base: true, tattoos: '', outfitText: BASE_OUTFIT, ...img, taskId: drawn.body.taskId, portraitTaskId: drawn.portrait.taskId, createdAt: new Date().toISOString() }],
  });
}

// ── новый персонаж в два шага и базовый образ в боди (владелец 2026-12-04) ──
// Черновик нового персонажа: сначала портреты (анфас и 3/4) в боди телесного цвета — владелец смотрит лицо и жмёт
// «Подтвердить» или «Ещё раз»; после подтверждения — фигура в боди спереди и сзади. Пока фигуры нет, у персонажа нет
// образов (variants пуст, pending — нарисованные портреты): ни в базе, ни в «Черновиках» его не видно.

const sourceKeys = (c) => (c.source?.files || [c.source]).filter(Boolean).map((x) => x.key);
const SHEET_LIMIT = () => IMAGE_MODELS[SHEET_MODEL].maxPrompt;

/**
 * Шаг 1: персонаж-черновик по фото (одно или 1–10 с подписью) — разбор и портреты в боди. onStep('describe' | 'plan' |
 * 'portraits'). Возвращает персонажа с pending.portraitFile.
 */
export async function createPortraits(srcFiles, { instruction = '', name, space = spaceHere(), onStep = () => {} } = {}) {
  const text = String(instruction || '').trim();
  const id = newId('c');
  const dir = path.join(DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const sources = [];
  for (const [i, src] of srcFiles.entries()) {
    const ext = path.extname(src).toLowerCase() || '.jpg';
    const file = path.join(dir, `source-${i + 1}${ext}`);
    fs.copyFileSync(src, file);
    const key = `characters/${id}/source-${i + 1}${ext}`;
    await files.put(key, file, MIME[ext] || 'image/jpeg');
    sources.push({ file, key });
  }
  const urls = await files.links(sources.map((x) => x.key));
  const mix = sources.length > 1 || !!text;
  onStep(mix ? 'plan' : 'describe');
  const d = mix ? await planMix(urls, text) : await describePerson(urls[0]);
  save({
    id, name: (name || d.identity.short_name || tr({ ru: 'Персонаж', en: 'Character' })).trim(), createdAt: new Date().toISOString(), ...(space != null ? { space } : {}),
    draft: true, identity: d.identity, source: { ...sources[0], files: sources }, ...(sources.length > 1 ? { mixedFrom: sources.length } : {}),
    instruction: text, describedBy: d.title, photoOutfit: d.outfit, sheetModel: SHEET_MODEL, spent: 0,
    look: { src: mix ? 'photos' : 'photo', count: urls.length, take: d.take || '' }, variants: [], pending: { stage: 'portraits' },
  });
  return redoPortraits(id, { onStep });
}

/** Портреты черновика (заново — «Ещё раз»): анфас и 3/4 в боди. Прежние файлы портретов остаются на диске. */
export async function redoPortraits(charId, { onStep = () => {} } = {}) {
  const c = get(charId);
  if (!c?.look) throw new Error(tr({ ru: 'Персонаж не найден', en: 'Character not found' }));
  onStep('portraits');
  const prompts = newLookPrompts({ ...c.look, identityText: identityWithWishes(c), outfitText: BASE_OUTFIT, limit: SHEET_LIMIT() });
  const stamp = Date.now().toString(36);
  const drawn = await drawSheet(prompts.portrait, await files.links(sourceKeys(c)), PORTRAIT_ASPECT, path.join(DIR, charId, `v1-${stamp}-portraits.png`));
  const fresh = get(charId);
  fresh.pending = { stage: 'portraits', portraitFile: drawn.file, portraitPrompt: drawn.prompt, portraitTaskId: drawn.taskId };
  fresh.spent = (fresh.spent || 0) + drawn.usd;
  return save(fresh);
}

/**
 * Фоторобот черновика с пожеланиями человека (владелец 2026-12-08): то, что он просил поменять в портретах, должно
 * дойти и до фигуры — она рисуется по фото, а не по портретам.
 */
const identityWithWishes = (c) => (c.wishes?.length
  ? `${c.identity.identity_text} Corrections requested by the user (they override the description above): ${c.wishes.join('; ')}`
  : c.identity.identity_text);

/** Где лежит файл для модели: ключ в хранилище (заливается, если ещё нет) → ссылка. */
async function linkOfFile(charId, file) {
  const key = `characters/${charId}/${path.basename(file)}`;
  await files.put(key, file, MIME[path.extname(file).toLowerCase()] || 'image/png');
  return (await files.links([key]))[0];
}

/**
 * Пожелание к портретам черновика (владелец 2026-12-08): правка нарисованных портретов (image 1) по тексту, исходные
 * фото — для лица. Новые портреты встают в pending, пожелание запоминается для фигуры. onStep('wishPortraits').
 */
export async function wishPortraits(charId, wish, { onStep = () => {} } = {}) {
  const c = get(charId);
  if (!c?.pending?.portraitFile) throw new Error(tr({ ru: 'Портретов уже нет', en: 'The portraits are gone' }));
  onStep('wishPortraits');
  const src = sourceKeys(c);
  const prompts = wishEditPrompts({ part: 'portrait', wish, identityText: identityWithWishes(c), refs: src.length, limit: SHEET_LIMIT() });
  const urls = [await linkOfFile(charId, await files.ensureLocal(c.pending.portraitFile)), ...await files.links(src)];
  const stamp = Date.now().toString(36);
  const drawn = await drawSheet(prompts, urls, PORTRAIT_ASPECT, path.join(DIR, charId, `v1-${stamp}-portraits.png`));
  const fresh = get(charId);
  fresh.pending = { ...fresh.pending, portraitFile: drawn.file, portraitPrompt: drawn.prompt, portraitTaskId: drawn.taskId };
  fresh.wishes = [...(fresh.wishes || []), String(wish).trim()];
  fresh.spent = (fresh.spent || 0) + drawn.usd;
  return save(fresh);
}

/**
 * Пожелание к фигуре черновика (владелец 2026-12-08): правка нарисованной фигуры (image 1) по тексту, портреты — для
 * лица; базовый образ v1 пересобирается с новой фигурой (портреты те же). onStep('wishBody' | 'save').
 */
export async function wishBody(charId, wish, { onStep = () => {} } = {}) {
  const c = get(charId);
  const v = c?.variants?.find((x) => x.vid === 'v1' && !x.deleted);
  if (!c?.draft || !v) throw new Error(tr({ ru: 'Фигуры ещё нет', en: 'There is no figure yet' }));
  onStep('wishBody');
  const prompts = wishEditPrompts({ part: 'body', wish, identityText: identityWithWishes(c), refs: 1, refsAre: 'portraits', limit: SHEET_LIMIT() });
  const urls = await files.links([v.sheetKey, v.portraitKey].filter(Boolean));
  const stamp = Date.now().toString(36);
  const drawn = await drawSheet(prompts, urls, BODY_ASPECT, path.join(DIR, charId, `v1-${stamp}-body.png`));
  onStep('save');
  const img = await storeLook(charId, 'v1', { portrait: { file: v.portraitFile, key: v.portraitKey }, bodyFile: drawn.file });
  const fresh = get(charId);
  const fv = fresh.variants.find((x) => x.vid === 'v1');
  Object.assign(fv, img, { taskId: drawn.taskId });
  fresh.sheetPrompt = drawn.prompt;
  fresh.wishes = [...(fresh.wishes || []), String(wish).trim()];
  fresh.spent = (fresh.spent || 0) + drawn.usd;
  return save(fresh);
}

/** Шаг 2 («Подтвердить»): фигура в боди спереди и сзади — и первый, базовый образ v1. onStep('body' | 'save'). */
export async function finishBody(charId, { onStep = () => {} } = {}) {
  const c = get(charId);
  if (!c?.pending?.portraitFile) throw new Error(tr({ ru: 'Сначала портреты', en: 'Portraits first' }));
  onStep('body');
  const prompts = newLookPrompts({ ...c.look, identityText: identityWithWishes(c), outfitText: BASE_OUTFIT, limit: SHEET_LIMIT() });
  const stamp = Date.now().toString(36);
  const drawn = await drawSheet(prompts.body, await files.links(sourceKeys(c)), BODY_ASPECT, path.join(DIR, charId, `v1-${stamp}-body.png`));
  onStep('save');
  const img = await storeLook(charId, 'v1', { portrait: { file: c.pending.portraitFile }, bodyFile: drawn.file });
  const fresh = get(charId);
  fresh.variants = [{ vid: 'v1', title: baseTitle(), kind: 'created', base: true, tattoos: '', outfitText: BASE_OUTFIT, ...img,
    taskId: drawn.taskId, portraitTaskId: fresh.pending.portraitTaskId, createdAt: new Date().toISOString() }];
  fresh.sheetPrompt = drawn.prompt;
  fresh.portraitPrompt = fresh.pending.portraitPrompt;
  fresh.spent = (fresh.spent || 0) + drawn.usd;
  delete fresh.pending;
  return save(fresh);
}

/** Базовый образ персонажа (в боди): помеченный base, иначе первый не удалённый. */
export function baseLook(charId) {
  const vs = (get(charId)?.variants || []).filter((v) => !v.deleted);
  return vs.find((v) => v.base) || vs[0] || null;
}

/**
 * Лицо, вырезанное из листа: левая треть по всей высоте — у старых листов это один крупный портрет,
 * у листов v2 — три портрета (анфас, 3/4, профиль). Идёт отдельным референсом лица в раздевалку и фотосессию.
 * Делается один раз, ключ R2 запоминается в образе.
 */
export async function ensureFaceCrop(charId, vid) {
  const c = get(charId);
  const v = c?.variants.find((x) => x.vid === vid);
  if (!v) throw new Error(tr({ ru: 'Образ не найден', en: 'Look not found' }));
  if (v.layout >= 3 && v.portraitKey) return v.portraitKey; // листы v3: лицо — отдельная картинка с портретами
  if (v.faceKey) return v.faceKey;
  const out = path.join(DIR, charId, `${vid}-face.jpg`);
  await new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-v', 'error', '-y', '-i', v.file, '-vf', 'crop=iw/3:ih:0:0', '-q:v', '2', out], { windowsHide: true });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(tr({ ru: `лицо не вырезалось (ffmpeg ${code})`, en: `couldn’t crop the face (ffmpeg ${code})` })))));
  });
  const key = `characters/${charId}/${vid}-face.jpg`;
  await files.put(key, out, 'image/jpeg');
  v.faceKey = key;
  save(c);
  return key;
}

/** Описание одежды образа: у старых образов его нет — один раз описываем по листу и запоминаем. */
export async function ensureOutfitText(charId, vid) {
  const c = get(charId);
  const v = c?.variants.find((x) => x.vid === vid);
  if (!v) throw new Error(tr({ ru: 'Образ не найден', en: 'Look not found' }));
  if (v.outfitText) return v.outfitText;
  const d = await describeOutfit(await files.link(v.sheetKey));
  v.outfitText = d.outfit.outfit_text;
  save(c);
  return v.outfitText;
}

/** Тату образа: добавленные в раздевалке (variant.tattoos); у старых образов — из фоторобота. Пусто — без тату. */
export function lookTattoos({ character, variant }) {
  const t = variant.tattoos ?? character.identity?.tattoos ?? '';
  return hasTattoos(t) ? t : '';
}

/** Ключи хранилища и файлы на диске, на которые ссылается x (образ или персонаж целиком). */
function refsOf(charId, x) {
  const dir = path.resolve(DIR, charId).toLowerCase() + path.sep;
  const out = { keys: new Set(), files: new Set() };
  const walk = (y) => {
    if (typeof y === 'string') {
      if (y.startsWith(`characters/${charId}/`)) out.keys.add(y);
      else if (path.isAbsolute(y) && path.resolve(y).toLowerCase().startsWith(dir)) out.files.add(path.resolve(y));
    } else if (y && typeof y === 'object') Object.values(y).forEach(walk);
  };
  walk(x);
  return out;
}

/**
 * Удалить образ НАСОВСЕМ (владелец 2026-12-05, пульт → «Персонажи» → «Образы» → «Удалить»): его листы в хранилище и на
 * диске. Файлы, которые образ делит с другими (портреты образа, из которого его переодели), остаются. Боди — основной
 * образ (из него рисуются новые, с его портретов берётся лицо) — не удаляется. В списке остаётся только пометка
 * { vid, title, deleted } — номер образа не достанется новому, старые задачи с ним не перепутаются.
 */
export async function purgeVariant(charId, vid) {
  const c = get(charId);
  const v = c?.variants.find((x) => x.vid === vid && !x.deleted);
  if (!v) throw new Error(tr({ ru: 'Этого образа уже нет', en: 'This look is already gone' }));
  if (baseLook(charId)?.vid === vid) throw new Error(tr({ ru: 'Боди — основной образ, его удалить нельзя', en: 'The base look is the main one and can’t be deleted' }));
  const mine = refsOf(charId, v);
  const others = refsOf(charId, { ...c, variants: c.variants.filter((x) => x !== v) });
  for (const key of mine.keys) if (!others.keys.has(key)) await files.remove(key);
  const face = path.join(DIR, charId, `${vid}-face.jpg`); // вырезанное лицо старых листов: в JSON только его ключ
  for (const f of [...mine.files, face]) if (!others.files.has(path.resolve(f))) fs.rmSync(f, { force: true });
  const fresh = get(charId);
  const i = fresh.variants.findIndex((x) => x.vid === vid);
  fresh.variants[i] = { vid, title: v.title, deleted: true, purged: true, deletedAt: new Date().toISOString() };
  save(fresh);
  return { character: fresh, title: v.title };
}

/** Следующий свободный номер образа: v<наибольший + 1> (удалённые насовсем тоже считаются). */
const nextVid = (c) => `v${Math.max(0, ...c.variants.map((v) => Number(String(v.vid).replace(/\D/g, '')) || 0)) + 1}`;

/**
 * Новый образ из раздевалки: листы v3 — bodyFile (в рост) и portrait: новые портреты { file } (голова менялась) или
 * портреты прежнего образа { file, key }. headText — причёска и аксессуары головы образа, если их меняли.
 */
export async function addVariant(charId, { bodyFile, portrait }, { title, outfitText, tattoos, headText = '' }) {
  const c = get(charId);
  if (!c) throw new Error(tr({ ru: 'Персонаж не найден', en: 'Character not found' }));
  const vid = nextVid(c);
  const img = await storeLook(charId, vid, { portrait, bodyFile });
  const fresh = get(charId);
  fresh.variants.push({
    vid, title: title || tr({ ru: `вариант ${fresh.variants.length + 1}`, en: `variant ${fresh.variants.length + 1}` }), kind: 'wardrobe', tattoos: hasTattoos(tattoos) ? tattoos : '',
    outfitText: outfitText || '', ...(headText ? { headText } : {}), ...img, createdAt: new Date().toISOString(),
  });
  save(fresh);
  return { character: fresh, variant: fresh.variants.at(-1) };
}

/**
 * Портреты, с которых берётся лицо (владелец 2026-12-04): портреты ПЕРВОГО образа — новые портреты рисуются правкой
 * их, а не предыдущего образа, чтобы лицо не «уплывало» от образа к образу. Нет листов v3 — null.
 */
export function faceBase(charId) {
  const v = get(charId)?.variants.find((x) => !x.deleted && x.layout >= 3 && x.portraitKey);
  return v ? { vid: v.vid, file: v.portraitFile, key: v.portraitKey } : null;
}
