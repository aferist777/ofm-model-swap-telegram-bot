// Проверка экранов бота без Telegram и без трат: собирает экраны всех разделов из настоящих данных (сессии и база
// персонажей) и проверяет лимиты Telegram: текст ≤ 4096, подпись ≤ 1024, callback_data ≤ 64 байта.
//   npm run check-views            — коротко: что проверено и где ошибки
//   npm run check-views -- --print — ещё и тексты экранов
//   npm run check-views -- --en     — все экраны по-английски; с --cyr — только строки, где остался русский (2026-12-05)
import * as store from '../../src/core/store.js';
import * as chars from '../../src/core/characters.js';
import * as settings from '../../src/core/settings.js';
import * as ladders from '../../src/core/ladders.js';
import * as ui from '../../src/bot/ui.js';
import * as reels from '../../src/sections/reels/views.js';
import * as posts from '../../src/sections/posts/views.js';
import * as characters from '../../src/sections/characters/views.js';
import * as wardrobe from '../../src/sections/wardrobe/views.js';
import * as photo from '../../src/sections/photo/views.js';
import * as anim from '../../src/sections/anim/views.js';
import * as settingsViews from '../../src/sections/settings/views.js';
import { ANIM_EXAMPLE, ANIM_TEMPLATE, promptSeconds } from '../../src/prompts/anim.js';
import { photoDrawPrompt } from '../../src/prompts/photo.js';
import { PROMPT_LIMIT } from '../../src/kie/images.js';
import { topicHelp } from '../../src/bot/topichelp.js';
import { config } from '../../src/core/config.js';
import { DEPLOY, TOPICS, deployText } from '../../src/bot/group.js';
import fs from 'node:fs';
import path from 'node:path';
import { tracer } from './trace.js';

const T = tracer(import.meta.url); // BOT_TRACE — страница сообщений бота

const print = process.argv.includes('--print');
const EN = process.argv.includes('--en');
const CYR = process.argv.includes('--cyr');
const cyrLines = [];
const plain = (t) => String(t || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
let errors = 0;
// Экран-картинка: текст экрана — подпись (до 1024 знаков).
const asCaption = (v) => ({ caption: v.text, kb: v.kb });
let count = 0;

function check(name, v, { caption = false } = {}) {
  count++;
  T.screen(name, v, caption);
  const body = caption ? v.caption : v.text;
  const len = plain(body).length;
  const limit = caption ? 1024 : 4096;
  const problems = [];
  if (!body) problems.push('пустой текст');
  if (len > limit) problems.push(`${caption ? 'подпись' : 'текст'} ${len} > ${limit}`);
  for (const b of (v.kb?.inline_keyboard || []).flat()) {
    if (b.callback_data && Buffer.byteLength(b.callback_data) > 64) problems.push(`кнопка «${b.text}»: callback_data ${Buffer.byteLength(b.callback_data)} байт`);
  }
  // Надписи на кнопках — без смайликов (решение владельца 2026-11-26); можно ◀ ▶ ☐ ☑ ✓.
  for (const b of (v.kb?.inline_keyboard || []).flat()) {
    if (/\p{Extended_Pictographic}/u.test(b.text.replace(/[◀▶☐☑✓]/g, ''))) problems.push(`смайлик на кнопке «${b.text}»`);
  }
  if (problems.length) { errors++; console.log(`✗ ${name}: ${problems.join('; ')}`); } else console.log(`✓ ${name} (${len})`);
  if (CYR) {
    const lines = [...plain(body).split('\n'), ...(v.kb?.inline_keyboard || []).flat().map((b) => '[' + b.text + ']')].filter((l) => /[А-Яа-яЁё]/.test(l));
    for (const l of lines) cyrLines.push(name + ' :: ' + l.trim());
  }
  if (print) console.log(`${plain(body)}\n${(v.kb?.inline_keyboard || []).map((r) => r.map((b) => `[${b.text}]`).join(' ')).join('\n')}\n`);
}

// ── общее ──
if (EN) config.lang = 'en';
check('Главное меню', ui.root(12.34));
check('Приветствие', ui.welcome());
check('Помощь', ui.help());
check('Пульт в группе', ui.root(12.34, true));
// Платформу убрали 2026-12-12: в пульте — и в личном чате, и в группе — «Персонажи» и «Настройки», без «Пользователей».
{
  const btns = [...ui.root(12.34).kb.inline_keyboard.flat(), ...ui.root(12.34, true).kb.inline_keyboard.flat()];
  const ok = btns.filter((b) => b.callback_data === 'nav:settings').length === 2 && !btns.some((b) => /^o:/.test(b.callback_data || '') || b.url);
  if (!ok) errors++;
  console.log(`${ok ? '✓' : '✗'} Пульт: «Настройки» на месте, без «Пользователей» и ссылок`);
}
check('Донат (в разработке)', ui.donation());
// Кнопка доната — вторым рядом пульта, в коде всех ботов (владелец 2026-12-04).
const rootDonate = ui.root(12.34, true).kb.inline_keyboard;
if (!rootDonate.flat().some((b) => b.callback_data === 'donate')) { errors++; console.log('✗ В пульте нет кнопки «Донат»'); }
else if (rootDonate[0].some((b) => b.callback_data === 'donate')) { errors++; console.log('✗ Кнопка «Донат» должна быть не первым рядом'); }
else console.log('✓ Кнопка «Донат» — отдельным рядом пульта');
// Группа (2026-12-03): закреплённые подсказки тем и отчёт о развёртывании.
for (const k of DEPLOY) check(`Подсказка темы «${TOPICS[k].name}»`, { text: topicHelp(k) });
check('Отчёт: бот развёрнут', { text: deployText({ first: true, created: [], updated: [], failed: ['«Посты» — Bad Request: not enough rights'] }) });
check('Отчёт: достроил', { text: deployText({ first: false, created: ['Посты', 'Корзина'], updated: ['Рилсы'], failed: [] }) });
// То же по-английски (BOT_LANG=en).
config.lang = 'en';
for (const k of DEPLOY) check(`EN: подсказка темы «${TOPICS[k].name}»`, { text: topicHelp(k) });
check('EN: отчёт — бот развёрнут', { text: deployText({ first: true, created: [], updated: [], failed: [] }) });
check('EN: отчёт — достроил', { text: deployText({ first: false, created: ['Inbox Photos'], renamed: ['Inbox Videos'], updated: ['Trash'], failed: [] }) });
config.lang = EN ? 'en' : 'ru';
check('Добавить персонажа: фото', characters.askNewPhoto({ id: '20261126-abc123', kind: 'addchar' }));
check('Новое фото в рилсе', characters.askNewPhoto({ id: '20261126-abc123', kind: 'reel' }));
check('Настройки', settingsViews.settings());
{
  const ok = !settingsViews.settings().kb.inline_keyboard.flat().some((b) => /^o:/.test(b.callback_data || ''));
  if (!ok) errors++;
  console.log(`${ok ? '✓' : '✗'} Настройки: без «Пользователей» и «Срока пробы»`);
}
check('Модели (Google выключен, ключа нет)', settingsViews.models({ ladders: { google: false, kie: true } }, ladders.status(), { kie: '…ab12', google: null }));
check('Ключ kie.ai (работает)', settingsViews.keyScreen('kie', { tail: '…ab12', ok: true, usd: 13.95 }));
check('Ключ Google (не работает)', settingsViews.keyScreen('google', { tail: '…cd34', ok: false, why: 'Google не принял ключ (400: API key not valid)' }));
check('Ключ Google (не задан)', settingsViews.keyScreen('google', { tail: null, ok: null }));
check('Модели (Claude без ключа)', settingsViews.models({ ladders: { google: true, kie: true, claude: true } }, ladders.status(), { kie: '…ab12', google: '…cd34', claude: null }));
check('Модели (Claude выключен)', settingsViews.models({ ladders: { google: true, kie: true, claude: false } }, ladders.status(), { kie: '…ab12', google: '…cd34', claude: '…ef78' }));
check('Ключ Claude (не задан)', settingsViews.keyScreen('claude', { tail: null, ok: null }));
check('Ключ Claude (не работает)', settingsViews.keyScreen('claude', { tail: '…ef78', ok: false, why: 'Anthropic не принял ключ (401)' }));
check('Ключ сохранён', settingsViews.keySaved('kie', '…ef56', { usd: 13.95 }, true));
check('Ключ не подошёл (сообщение не удалено)', settingsViews.keyBad('google', 'Google не принял ключ (400)', false));

// ── персонажи ──
const items = chars.items();
if (!items.length) console.log('… в базе нет персонажей — экраны листания пропущены');
else {
  const it = { ...items[0], ...chars.variant(items[0].charId, items[0].vid) };
  const rowsOf = (v) => v.kb.inline_keyboard.map((r) => r.map((b) => b.text).join(' | '));
  const dataOf = (v) => v.kb.inline_keyboard.map((r) => r.map((b) => `${b.text}=${b.callback_data || b.url}`).join(' | '));
  const same = (name, got, want) => {
    count++;
    if (JSON.stringify(got) !== JSON.stringify(want)) { errors++; console.log(`✗ ${name}: ${JSON.stringify(got)}`); } else console.log(`✓ ${name}`);
  };
  const groups = characters.charGroups(items);

  // Выбор персонажа для замены в рилсе, раздевалки, фотостудии (владелец 2026-12-04): портрет → «Выбрать» → образ.
  const reelS = { id: '20261126-abc123', kind: 'reel', analysis: { characters: [{ id: 1, label: 'девушка' }] }, pendingCharacterId: 1 };
  check('Портрет персонажа: кем заменить в рилсе', characters.charCard(reelS, 'swap', groups, 0), { caption: true });
  check('Портрет персонажа: раздевалка', characters.charCard({ id: '20261126-abc123', kind: 'wardrobe' }, 'wardrobe', groups, 0), { caption: true });
  const fake2 = [...items, { charId: 'x2', vid: 'v1', name: 'второй', title: 'образ', count: 1 }];
  check('Портрет персонажа (двое в базе)', characters.charCard(reelS, 'swap', characters.charGroups(fake2), 1), { caption: true });
  check('Образ для замены в рилсе', characters.picker(reelS, 'swap', items, 0), { caption: true });
  const swapRows = rowsOf(characters.picker(reelS, 'swap', items, 0));
  if (!swapRows.some((r) => r.startsWith('Подтвердить | Назад'))) { errors++; console.log(`✗ Образ для замены: нет «Подтвердить | Назад»: ${JSON.stringify(swapRows)}`); }

  // Пульт → «Персонажи» (владелец 2026-12-04, «Образы» — 2026-12-05): «◀ | Удалить | n/N | ▶», «Образы | Черновики (N)»,
  // «Добавить персонажа | Закрыть» (в личном чате скрипта — «В меню»).
  const g3 = characters.charGroups([...fake2, { charId: 'x3', vid: 'v1', name: 'третий', title: 'образ', count: 1 }]);
  same('Кнопки персонажа в пульте', rowsOf(characters.charsCard(g3, 0, 2)),
    [`◀ | Удалить | 1 / ${g3.length} | ▶`, 'Образы | Черновики (2)', 'Добавить персонажа | В меню']);
  same('Один персонаж: без стрелок и «Черновиков»', rowsOf(characters.charsCard(groups.slice(0, 1), 0, 0)), ['Удалить', 'Образы', 'Добавить персонажа | В меню']);
  check('Персонажи (пульт): трое, черновики', characters.charsCard(g3, 0, 2), { caption: true });
  check('Персонажи (пульт): один', characters.charsCard(groups.slice(0, 1), 0, 0), { caption: true });
  check('Персонажи (личный чат): только посмотреть', characters.charsView(g3, 0, 'https://t.me/c/1/2'), { caption: true });
  check('Удалить персонажа? (насовсем)', characters.charDeleteAsk(groups[0], 0), { caption: true });
  check('Персонажи (пульт): база пуста, есть черновики', characters.charsEmpty(2));
  check('Персонажи (пульт): база пуста', characters.charsEmpty(0));

  // «Образы» (раскладка владельца 2026-12-05): ◀ | Удалить | n/N | ▶ · Фотостудия | Видеостудия · Изменить | Новый образ ·
  // Назад | Закрыть. У боди «Удалить» нет. Выдуманные образы — номера кнопок по ним.
  const looks = [
    { charId: 'f1', vid: 'v1', name: 'тестовая', title: 'боди телесного цвета', count: 1 },
    { charId: 'f1', vid: 'v2', name: 'тестовая', title: 'чёрная кожаная куртка', count: 1 },
    { charId: 'f1', vid: 'v3', name: 'тестовая', title: 'красное платье', count: 1 },
    { charId: 'f2', vid: 'v1', name: 'второй', title: 'боди телесного цвета', count: 1 },
  ];
  same('Образ (не боди): кнопки', dataOf(characters.lookCard(looks, 1, 'v1')), [
    '◀=lv:b:0 | Удалить=ldq:b:1 | 2 / 3=noop | ▶=lv:b:2', 'Фотостудия=pn:b:1 | Видеостудия=vs:b:1',
    'Изменить=pw:b:1 | Новый образ=nl:b:1', 'Назад=pc:b:0 | В меню=home:r']);
  same('Боди: без «Удалить»', rowsOf(characters.lookCard(looks, 0, 'v1')),
    ['◀ | 1 / 3 | ▶', 'Фотостудия | Видеостудия', 'Изменить | Новый образ', 'Назад | В меню']);
  same('Один образ (боди): без стрелок', dataOf(characters.lookCard(looks, 3, 'v1')),
    ['Фотостудия=pn:b:3 | Видеостудия=vs:b:3', 'Изменить=pw:b:3 | Новый образ=nl:b:3', 'Назад=pc:b:1 | В меню=home:r']);
  check('Образ (не боди)', characters.lookCard(looks, 1, 'v1'), { caption: true });
  check('Образ: боди', characters.lookCard(looks, 0, 'v1'), { caption: true });
  check('Образ из базы', characters.lookCard(items, 0, chars.baseLook(items[0].charId)?.vid), { caption: true });
  check('Удалить образ? (насовсем)', characters.lookDeleteAsk(looks[1], 1), { caption: true });
  same('Удалить образ?: кнопки', dataOf(characters.lookDeleteAsk(looks[1], 1)), ['Да, удалить=ldy:f1:v2 | Отмена=lv:b:1']);

  check('Новый персонаж — черновик (группа)', characters.draftResult({ id: 'cdraft1', name: 'новая', mixedFrom: 3, instruction: 'лицо с 1-го', variants: [{ vid: 'v1', title: 'серый свитшот' }] }, true), { caption: true });
  const draft = { id: 'cdraft1', name: 'новая', createdAt: new Date().toISOString(), mixedFrom: 3, instruction: 'лицо с 1-го', variants: [{ vid: 'v1', title: 'серый свитшот' }] };
  check('Новый персонаж — черновик (личный чат)', characters.draftResult(draft, false), { caption: true });
  check('Черновики: 1 из 2', characters.draftCard(draft, 0, 2), { caption: true });
  // Новый персонаж в два шага (владелец 2026-12-04): портреты в боди — «Подтвердить» / «Ещё раз», ниже «Отменить».
  check('Новый персонаж — портреты (шаг 1)', characters.portraitsResult(draft), { caption: true });
  same('Кнопки портретов', rowsOf(characters.portraitsResult(draft)), ['Подтвердить | Ещё раз', 'Отменить']);
  same('Кнопки черновика', rowsOf(characters.draftResult(draft)), ['Сохранить | Отменить']);
  check('Персонаж сохранён (смешан)', { text: characters.charSaved({ name: 'кудрявая шатенка', mixedFrom: 3, instruction: 'лицо с 1-го', variants: [{ title: 'серый свитшот' }] }) });

  // ── «Видеостудия» (владелец 2026-12-05): промпт, ссылка на рилс, видеофайл или пересланный рилс ──
  const studio = characters.videoStudioAsk({ id: 'x' }, it);
  check('Видеостудия: что прислать', { caption: studio.text, kb: studio.kb }, { caption: true });
  same('Видеостудия: кнопки', dataOf(studio), ['Шаблон промпта=vtpl:x | Отмена=vno:x']);
  check('Видеостудия: шаблон промпта', anim.animTemplate('x'));
  const reelForLook = store.all().filter((x) => (x.kind || 'reel') === 'reel' && x.analysis?.characters?.length && x.reel)[0];
  if (reelForLook) {
    const many = { ...reelForLook, analysis: { ...reelForLook.analysis, characters: [{ id: 1, label: 'девушка в красных колготках и длинном пальто' }, { id: 2, label: 'парень' }] } };
    check('Видеостудия: кого заменить в рилсе', characters.reelWho(it, many));
  }

  // ── анимация образа ──
  const s = { id: '20261126-abc123', kind: 'anim', charId: it.charId, vid: it.vid, charName: it.character.name, variantTitle: it.variant.title, anim: { duration: 5, resolution: '480p', aspect: '9:16', model: null } };
  check('Анимация: выбор модели (подпись к листу)', { caption: anim.animModel(s).text, kb: anim.animModel(s).kb }, { caption: true });
  s.anim.model = 'flash';
  check('Анимация: промпт и шаблон', anim.askAnimPrompt(s));
  check('Анимация: пример промпта', anim.animExample());
  s.anim.prompt = ANIM_EXAMPLE;
  check('Анимация: карточка запуска', anim.animConfirm(s, 12.34));
  // Раскладка владельца 2026-12-05: `длина | качество | модель` / зелёная «Запустить · N кредитов» / `Другой промпт | Назад`;
  // без «Промпт целиком», кнопки кадра, «Другая модель» и «Закрыть».
  {
    const v = anim.animConfirm(s, 12.34);
    const rows = v.kb.inline_keyboard.map((r) => r.map((b) => b.callback_data.split(':')[0]));
    const go = v.kb.inline_keyboard[1]?.[0];
    const want = JSON.stringify([['adur', 'ares', 'amod'], ['ago'], ['aprompt', 'aback']]);
    count++;
    if (JSON.stringify(rows) !== want || go?.style !== 'success' || !/^Запустить · \d[\d\u00a0,]*\u00a0кредит/.test(go?.text) || !v.noHome
      || v.kb.inline_keyboard[0][2].text !== 'Flash' || !v.kb.inline_keyboard[0][2].callback_data.endsWith(':pro')) {
      errors++; console.log(`✗ карточка запуска: ${JSON.stringify(rows)} · стиль ${go?.style} · ${v.kb.inline_keyboard[0][2]?.text}`);
    } else console.log('✓ Анимация: раскладка карточки запуска, «Запустить» зелёная');
    const pro = anim.animConfirm({ ...s, anim: { ...s.anim, model: 'pro' } }, 12.34).kb.inline_keyboard[0][2];
    const long = anim.animConfirm({ ...s, anim: { ...s.anim, prompt: 'x'.repeat(6000) } }, 12.34);
    check('Анимация: карточка с длинным промптом', long);
    const poor = anim.animConfirm(s, 0.01).kb.inline_keyboard.map((r) => r.map((b) => b.callback_data.split(':')[0]));
    const failKb = anim.animFailed(s, 'тест').kb.inline_keyboard.flat().map((b) => b.callback_data.split(':')[0]);
    const ask = anim.askAnimPrompt(s);
    const askData = ask.kb.inline_keyboard.flat().map((b) => b.callback_data.split(':')[0]);
    count++;
    if (pro.text !== 'Pro' || !pro.callback_data.endsWith(':flash') || JSON.stringify(poor) !== JSON.stringify([['adur', 'ares', 'amod'], ['aprompt', 'aback']])
      || failKb.includes('aback') || !failKb.includes('ago') || askData.includes('amodel') || !askData.includes('asame') || !ask.noHome) {
      errors++; console.log(`✗ модель по кругу / без баланса / неудача / просьба промпта: ${pro.text} ${JSON.stringify(poor)} ${failKb} ${askData}`);
    } else console.log('✓ Анимация: Flash ↔ Pro по кругу; без баланса — без «Запустить»; под неудачей — без «Назад»; «Назад» на просьбе промпта');
  }
  s.anim.prompt = ANIM_EXAMPLE.replace('5 seconds', '8 seconds');
  check('Анимация: карточка с предупреждением', anim.animConfirm(s, 0.1));
  s.anim.prompt = ANIM_EXAMPLE.replace('5 seconds', '40 seconds');
  s.anim.duration = 30;
  const over = anim.animConfirm(s, 12.34);
  check('Анимация: в промпте больше 30 с', over);
  if (!plain(over.text).includes('не больше 30 с')) { errors++; console.log('✗ нет предупреждения «не больше 30 с»'); }
  s.anim.duration = 5;

  // ── длина анимации из промпта (2026-11-28): FORMAT → конец посекундного описания → «N seconds» без FORMAT ──
  {
    const cases = [
      ['FORMAT:\n10 seconds, vertical 9:16\n\nACTION:\n0:00–0:01 – a', 10],
      ['FORMAT:\n7.5 sec, vertical 9:16\nACTION:\n0:00–0:07.5 – a', 8],
      ['FORMAT:\nvertical 9:16, one continuous shot\n\nACTION:\n0:00–0:01 – a\n0:09–0:12 – b', 12],
      ['FORMAT:\nvertical 9:16\nACTION:\n0:00–0:02 – a\n0:04–0:06.1 – b', 7],
      ['FORMAT:\n20-second clip, 16:9', 20],
      ['FORMAT:\n40 seconds, 9:16', 40],
      ['FORMAT:\nvertical 9:16, 24 fps', null],
      ['A 12 second video of her dancing, holds for 2 seconds', 12],
      ['She waves for 2 seconds', null],
      ['ACTION:\n0:00-0:05 - a\n0:05 - 0:09 - b', 9],
      ['FORMAT:\n8 сек, вертикально\nACTION:\n0:00–0:15 – a', 8],
      [ANIM_TEMPLATE, 5],
      [ANIM_EXAMPLE, 5],
    ];
    const bad = cases.filter(([p, want]) => promptSeconds(p) !== want);
    count++;
    if (bad.length) { errors++; for (const [p, want] of bad) console.log(`✗ длина из промпта: «${p.slice(0, 40)}» → ${promptSeconds(p)}, ждали ${want}`); }
    else console.log(`✓ Анимация: длина из промпта (${cases.length} случаев)`);
  }
  const r = { n: 1, model: 'flash', prompt: ANIM_EXAMPLE, duration: 5, resolution: '480p', aspect: '9:16', seconds: 115, usd: 0.46, at: new Date().toISOString() };
  check('Анимация: готовое видео', anim.animResult(s, r), { caption: true });
  const ar = rowsOf(anim.animResult(s, r));
  same('Анимация: под готовым — «Ещё анимация» и 1080p, без «Видео образа»', [ar[0].startsWith('Ещё анимация | 1080p'), ar.some((x) => x.includes('Видео образа'))], [true, false]);
  check('Анимация: статус', { text: anim.animStatus(s, s.anim, Date.now() - 60000, 'generating') });
  check('Анимация: статус, долго в очереди', { text: anim.animStatus(s, s.anim, Date.now() - 12 * 60000, 'waiting') });
  check('Анимация не получилась', anim.animFailed(s, 'Seedance: content policy (код 501)', { paid: 0 }));
  check('Анимация: видео не дошло', anim.animFailed(s, 'Видео готово, но до бота не дошло: HTTP 500', { paid: 0.46, retry: true }));
  check('Анимация: не дождались', anim.animFailed(s, 'kie.ai не отдал видео за 6 ч', { paid: null }));
  check('Анимация: видео не пришло (ссылка)', anim.animFailed(s, 'Telegram не принял файл', { paid: 0.46, link: { url: 'https://example.com/v.mp4', days: 7 } }));

  // ── раздевалка и фотосессия ──
  const w = { id: '20261126-abc123', kind: 'wardrobe', charName: it.character.name, outfitTitle: 'чёрная кожаная куртка', plan: { summary_ru: 'Надеть чёрную кожаную куртку поверх.' } };
  // Вопросы раздевалки и фотосессии — подписью к картинке образа на месте карточки (≤ 1024).
  const asCaption = (v) => ({ ...v, caption: v.text });
  check('Раздевалка: «Изменить» (подпись)', asCaption(wardrobe.askOutfit(w, it)), { caption: true });
  check('Раздевалка: «Новый образ» (подпись)', asCaption(wardrobe.askOutfit({ ...w, fresh: true }, it)), { caption: true });
  check('Раздевалка: результат', wardrobe.wardrobeResult(w, { n: 1, model: 'nanobanana', seconds: 60, usd: 0.06, saved: false }), { caption: true });
  check('Раздевалка: сохранено новым образом', wardrobe.wardrobeResult(w, { n: 1, model: 'seedream', seconds: 60, usd: 0.1, saved: true }), { caption: true });
  // Под готовым листом (владелец 2026-12-04): «Сохранить» (новым образом), «Ещё раз», «Добавить»; без «Заменить» и
  // «Другое изменение». В группе первым рядом — «Сохранить | Отменить».
  const wr = wardrobe.wardrobeResult(w, { n: 1, model: 'seedream', seconds: 60, usd: 0.1, saved: false }, 'x').kb.inline_keyboard.map((r) => r.map((b) => `${b.text}=${b.callback_data}`).join(' | '));
  const wantWr = [`Сохранить=wsave:${w.id}:1`, `Ещё раз=wagain:${w.id}:1 | Добавить=wadd:${w.id}:1`];
  if (wr[0] !== wantWr[0] || !String(wr[1]).startsWith(wantWr[1]) || wr.some((x) => /Заменить|Другое изменение/.test(x))) { errors++; console.log(`✗ Раздевалка: кнопки не те: ${JSON.stringify(wr)}`); } else console.log('✓ Раздевалка: «Сохранить», «Ещё раз», «Добавить» — без «Заменить» и «Другое изменение»');
  const wd = wardrobe.wardrobeDecision('sid1', 2).map((r) => r.map((b) => `${b.text}=${b.callback_data}`).join(' | '));
  if (JSON.stringify(wd) !== JSON.stringify(['Сохранить=keep:sid1:w2 | Отменить=drop:sid1:w2'])) { errors++; console.log(`✗ Раздевалка в группе: ${JSON.stringify(wd)}`); } else console.log('✓ Раздевалка в группе: «Сохранить | Отменить»');
  check('Раздевалка: лист «Добавить»', wardrobe.wardrobeResult(w, { n: 2, model: 'seedream', seconds: 50, usd: 0.08, saved: false, title: 'боди +', add: { of: 1, text: 'чёрная кепка', summary: 'Добавлю чёрную кепку.' } }, 'x'), { caption: true });
  check('Раздевалка: что добавить', wardrobe.askAdd(w, 1));
  check('Раздевалка: что взять с фото', wardrobe.askAddWhat(w, 2));
  check('Фотосессия: референс (подпись)', asCaption(photo.askRef(w, it)), { caption: true });
  check('Фотосессия: одежда', photo.chooseMode(w));
  check('Фотосессия: результат', photo.photoResult(w, { n: 2, mode: 'ref', model: 'seedream', seconds: 58, usd: 0.0531 }), { caption: true });
  check('Фотосессия: старое фото (Nano Banana 2)', photo.photoResult(w, { n: 1, mode: 'mine', model: 'nanobanana', seconds: 60, usd: 0.06 }), { caption: true });
  check('Фотосессия: рисую', { text: photo.photoWorking() });
  check('Фотосессия: правка — что изменить', photo.askEdit({ ...w, id: '20261126-abc123' }, 3));
  check('Фотосессия: правлю', { text: photo.editWorking('Уберу очки, остальное без изменений.') });
  const longEdit = 'убери очки и сделай волосы распущенными, '.repeat(8);
  check('Фотосессия: правка готова', photo.photoResult(w, { n: 12, mode: 'ref', model: 'seedream', seconds: 41, usd: 0.0387, edit: { of: 3, text: longEdit, summary: 'Уберу очки' } }), { caption: true });
  check('Фотосессия: правка не вышла', { text: '✗ Правка фото: не получилось', kb: photo.editFailKb(w, 3) });
}

// ── фотосессия: промпт Seedream влезает в лимит у всех образов, в обоих режимах одежды ──
{
  // Худший случай: каждое поле описания референса — на пределе слов из describePhotoRecipe (≈ 6,3 знака на слово).
  const words = (n) => Array.from({ length: n }, (_, i) => ['shadow', 'camera', 'soft', 'light', 'across', 'frame'][i % 6]).join(' ');
  const worst = {
    setting_en: words(60), frame_layout_en: words(110), pose_en: words(130), expression_en: words(25), outfit_en: words(60), camera_en: words(60),
    focus_en: words(40), lighting_en: words(70), color_en: words(50), quality_en: words(60), person_en: words(15), compact_photo_en: words(180),
  };
  for (const c of chars.list()) {
    for (const v of c.variants.filter((x) => !x.deleted)) {
      for (const mode of ['ref', 'mine']) {
        count++;
        const name = `Фотосессия: промпт · ${c.name} · ${v.title} · ${mode}`;
        const variants = photoDrawPrompt({ recipe: worst, identityText: c.identity?.identity_text, outfit: mode, outfitText: v.outfitText, layout: v.layout, tattoos: chars.lookTattoos({ character: c, variant: v }) });
        const fit = variants.findIndex((p) => p.length <= PROMPT_LIMIT);
        const lens = variants.map((p) => p.length).join('/');
        if (fit < 0) { errors++; console.log(`✗ ${name}: ни один вариант не влезает в ${PROMPT_LIMIT} (${lens})`); } else console.log(`✓ ${name}: вариант ${fit + 1} (${lens})`);
      }
    }
  }
}

// ── рилсы: из настоящей сессии с анализом ──
const reel = store.all().filter((x) => (x.kind || 'reel') === 'reel' && x.analysis && x.reel)
  .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
// Заметка после скачивания в группе (владелец 2026-12-06): коротко, ссылка в тему; «Закрыть» добавит место.
{
  const rn = reels.savedNote('https://t.me/c/1/2/3');
  check('Рилс сохранён — короткая заметка со ссылкой в тему', rn);
  const pn = posts.savedNote({ post: { items: [{ type: 'image', file: 'a' }, { type: 'video', file: 'b' }] } }, 'https://t.me/c/1/4/5');
  check('Пост сохранён — короткая заметка со ссылкой в тему', pn);
  const urls = [rn, pn].map((v) => v.kb.inline_keyboard.flat().map((b) => b.url).join());
  if (urls.join(' ') !== 'https://t.me/c/1/2/3 https://t.me/c/1/4/5' || /\n/.test(rn.text) || !/Входящие видео/.test(rn.text) || !/Входящие фото/.test(pn.text)) {
    errors++; console.log(`✗ заметка «сохранён»: одна строка и одна кнопка-ссылка в тему (${urls.join(' ')})`);
  }
}
// Этап К (2026-12-07): свои фото — во «Входящие фото» без вопроса; пост — по одному кадру; ключ нужен и фото с персонажем.
{
  const { savedPhotosNote } = await import('../../src/sections/inbox/handlers.js');
  const one = savedPhotosNote(1, 'https://t.me/c/1/4/7');
  const many = savedPhotosNote(3, 'https://t.me/c/1/4/8');
  check('Фото сохранено — короткая заметка со ссылкой во «Входящие фото»', one);
  check('Фото сохранены (3) — короткая заметка', many);
  check('Пост сохранён, часть кадров не поместилась (группа)', posts.saved({ post: { author: 'fc_author', items: [{ type: 'photo', file: 'a' }, { type: 'video', file: 'b' }] } }, 'https://t.me/c/1/4/5', 1));
  check('Пост сохранён (личный чат, альбомом)', posts.saved({ post: { author: '', items: [{ type: 'photo', file: 'a' }] } }, null, 0));
  check('Этот пост уже во «Входящих фото»', posts.samePost('https://t.me/c/1/4/5'));
  check('Фото с персонажем: ключа нет', reels.needKey('nokey', 'photo'));
  check('Фото с персонажем: на ключе нет кредитов', reels.needKey('empty', 'photo'));
  const inGroupHint = posts.saved({ post: { author: '', items: [{ type: 'photo', file: 'a' }] } }, 'https://t.me/c/1/4/5', 1).text;
  const dmHint = posts.saved({ post: { author: '', items: [{ type: 'photo', file: 'a' }] } }, null, 0).text;
  if (!/Фото сохранено/.test(one.text) || !many.text.includes('Фото сохранены (3)') || one.kb.inline_keyboard.flat()[0].url !== 'https://t.me/c/1/4/7'
    || !/Кнопки — под каждым кадром/.test(inGroupHint) || /Кнопки — под каждым кадром/.test(dmHint) || !/про фото спрошу/.test(dmHint)
    || !/фото с персонажем/.test(reels.needKey('nokey', 'photo').text) || /Для замены/.test(reels.needKey('nokey', 'photo').text) || !/Для замены/.test(reels.needKey('nokey').text)) {
    errors++; console.log('✗ этап К: заметки «Фото сохранено», подсказка под постом и «нужен ключ» для фото');
  }
}
if (!reel) console.log('… нет рилса с анализом — экраны рилса пропущены');
else {
  check('Рилс сохранён (ссылка — только в базу)', reels.saved(reel));
  const sv = reels.saved(reel).kb.inline_keyboard.flat().map((b) => b.callback_data);
  // Замену сразу не предлагаем (2026-11-27); «Открыть в «Рилсах»» — ссылкой на рилс в теме группы.
  const svLink = reels.saved(reel, 'https://t.me/c/1/2/3').kb.inline_keyboard.flat();
  if (sv.some((d) => /^(pick|fresh|done|model):/.test(d || '')) || !svLink.some((b) => b.url === 'https://t.me/c/1/2/3')) { errors++; console.log(`✗ «Рилс сохранён» предлагает замену или нет «Открыть в «Рилсах»»: ${sv.join(' ')}`); }
  check('Рилс: новая замена (что на видео)', reels.analysis(reel));
  if (reel.swaps?.length) {
    check('Рилс: замены', asCaption(reels.selection(reel)), { caption: true });
    // Экран замен (владелец 2026-12-05): ◀ n/N ▶ по образам персонажа, «Одежда персонажа», без «Закрыть» по чужой задаче.
    const w0 = reel.swaps.at(-1);
    const looks = [{ charId: w0.charId, vid: 'zz' }, { charId: w0.charId, vid: w0.vid }, { charId: w0.charId, vid: 'yy' }];
    const v = reels.selection(reel, looks);
    check('Рилс: замены, три образа персонажа', asCaption(v), { caption: true });
    const btn = v.kb.inline_keyboard.flat();
    const two = { ...reel, swaps: [{ ...w0, characterId: 1 }, { ...w0, characterId: 2, outfit: 'mine' }], activeSwap: 1,
      analysis: { ...reel.analysis, characters: [{ id: 1, label: 'девушка' }, { id: 2, label: 'парень' }, { id: 3, label: 'бармен' }] } };
    const v2 = reels.selection(two, []);
    check('Рилс: две замены и один без изменений', asCaption(v2), { caption: true });
    const b2 = v2.kb.inline_keyboard.flat();
    count++;
    if (btn[0]?.callback_data !== `rlk:${reel.id}:0` || btn[1]?.text !== '2 / 3' || btn[2]?.callback_data !== `rlk:${reel.id}:2`
      || !btn.some((b) => /^[☐☑] Одежда персонажа$/.test(b.text)) || !btn.some((b) => /^done:/.test(b.callback_data))
      || !b2.some((b) => b.text === '✓ №1') || !b2.some((b) => b.callback_data === `rsw:${reel.id}:2`)
      || b2.find((b) => /^outfit:/.test(b.callback_data))?.callback_data !== `outfit:${reel.id}:1` || !b2.some((b) => b.text === 'Заменить: бармен')
      || btn.some((b) => b.text === '1 / 1')) {
      errors++; console.log(`✗ экран замен: ${btn.map((b) => b.text).join(' | ')} // ${b2.map((b) => b.text).join(' | ')}`);
    } else console.log('✓ Рилс: экран замен — ◀ n/N ▶, «Одежда персонажа», №1 №2');
    const one = reels.selection(reel, [{ charId: w0.charId, vid: w0.vid }]).kb.inline_keyboard.flat();
    count++;
    if (one.some((b) => /^rlk:/.test(b.callback_data || ''))) { errors++; console.log('✗ один образ — стрелки лишние'); } else console.log('✓ Рилс: один образ — без стрелок');
  }
  // Замена в самом рилсе (владелец 2026-12-08): подпись к видео, модели с ценами сразу запускают, без «Готово» и «Закрыть».
  // Замены выдуманные: у свежего рилса их может не быть.
  {
    const cs = reel.analysis.characters || [];
    const sw = (c, i, outfit) => ({ characterId: c.id, name: i ? 'Мила' : 'Ава', variantTitle: i ? 'Боди' : 'Вечернее платье', charId: `c${i}`, vid: 'v1', outfit });
    const fr = { ...reel, frame: { msgId: 1, video: true }, swaps: cs.slice(0, 1).map((c) => sw(c, 0, 'mine')), activeSwap: cs[0]?.id };
    const looks = [{ charId: 'c0', vid: 'v0' }, { charId: 'c0', vid: 'v1' }, { charId: 'c0', vid: 'v2' }];
    const two = { ...fr, swaps: [sw({ id: 1 }, 0, 'mine'), sw({ id: 2 }, 1)], activeSwap: 1,
      analysis: { ...reel.analysis, characters: [{ id: 1, label: 'девушка' }, { id: 2, label: 'парень' }, { id: 3, label: 'бармен' }] } };
    const fv = reels.selection(fr, looks);
    check('Рилс в кадре: экран замены', asCaption(fv), { caption: true });
    check('Рилс в кадре: две замены и один без изменений', asCaption(reels.selection(two, looks)), { caption: true });
    check('Рилс в кадре: кого заменить', asCaption(reels.frameWho(two)), { caption: true });
    check('Рилс в кадре: генерация идёт', asCaption({ text: reels.frameStatus({ ...fr, job: { model: 'flash' } }, 'generating') }), { caption: true });
    check('Рилс в кадре: не получилось', asCaption({ text: `${reels.frameHead(fr)}\n${reels.frameFailed(fr, 'Seedance: content policy (код 501)', 0)}` }), { caption: true });
    const fb = fv.kb.inline_keyboard.flat();
    count++;
    if (!fb.some((b) => /^rgo:.*:flash$/.test(b.callback_data || '')) || !fb.some((b) => /^rgo:.*:pro$/.test(b.callback_data || ''))
      || fb.some((b) => /^(done|rclose|model|edit):/.test(b.callback_data || '')) || !fb.some((b) => /^fx:/.test(b.callback_data || ''))
      || !fb.some((b) => /^pick:/.test(b.callback_data || '')) || !fb.some((b) => /^rlk:/.test(b.callback_data || '')) || /промпт|prompt/i.test(fv.text)) {
      errors++; console.log(`✗ экран замены в рилсе: ${fb.map((b) => `${b.text}=${b.callback_data}`).join(' | ')}`);
    } else console.log('✓ Рилс в кадре: модели с ценами запускают сразу, ◀ ▶, «Другой персонаж», «Отмена», промпта нет');
  }
  if (reel.prompt) {
    check('Рилс: промпт и модели', reels.menu(reel));
    // 2.0 Fast убран из замены (владелец 2026-11-29): ни строки, ни кнопки, ни рекомендации — даже для короткого спокойного рилса.
    for (const r of [reel, { ...reel, reel: { ...reel.reel, duration: 8 }, swaps: reel.swaps?.slice(0, 1), analysis: { ...reel.analysis, motion_level: 'low', scene_complexity: 'low' } }]) {
      const m = reels.menu(r);
      const data = m.kb.inline_keyboard.flat().map((b) => b.callback_data);
      if (/2\.0 Fast|Быстро/.test(m.text) || data.some((d) => /^model:.*:fast$/.test(d))) { errors++; console.log(`✗ В меню моделей остался 2.0 Fast (видео ${r.reel.duration} с)`); }
      if (!data.some((d) => /^model:.*:flash$/.test(d)) || !/Рекомендую <b>Seedance 2\.5/.test(m.text)) { errors++; console.log(`✗ Меню моделей: нет 2.5 Flash или рекомендации 2.5 (видео ${r.reel.duration} с)`); }
    }
    check('Рилс: подтверждение', reels.confirm(reel, 'flash', 12.34));
    check('Рилс: свой промпт', reels.askOwnPrompt(reel));
  }
  check('Рилс: анализ не прошёл', reels.analyzeFailed(reel, Object.assign(new Error('x'), { failed: [{ model: 'google:gemini-3.5-flash-lite', error: '429 лимит' }, { model: 'gemini-3-8-flash', error: '500' }] })));
  check('Ссылка на рилс, который уже есть', reels.sameReel(reel));
  // Не скачалось (владелец 2026-12-04): одно сообщение — почему и что делать.
  check('Рилс не скачался (18+)', reels.downloadFailed({ adult: true, why: 'Instagram показывает это только тем, кто вошёл в аккаунт' }, 'рилс', 'https://www.instagram.com/reel/x/'));
  check('Пост не скачался (удалён)', reels.downloadFailed({ permanent: true, why: 'видео удалено или недоступно' }, 'пост', 'https://www.instagram.com/p/x/'));
  check('Видео файлом не подготовилось', reels.downloadFailed(new Error('ffprobe не открыл файл'), 'рилс', null));
  const label = reel.analysis.characters[0]?.label || 'девушка';
  const res = [
    { n: 1, model: 'flash', usd: 1.21, at: new Date().toISOString() },
    { n: 2, model: 'pro', usd: 2.5, at: new Date().toISOString(), swaps: [{ characterId: 1, label, name: 'кудрявая шатенка', variantTitle: 'серый свитшот', outfit: 'mine' }], prompt: { text: 'x', mode: 'edit' } },
  ];
  check('Готовое видео сразу после генерации', reels.result(reel, { ...res[1], seconds: 120 }), { caption: true });
  // Под готовой заменой — без «Другая модель» и «Новая замена» (владелец 2026-12-04).
  const resBtns = reels.result(reel, { ...res[1], seconds: 120 }).kb.inline_keyboard.flat().map((b) => b.callback_data || '');
  if (resBtns.some((d) => /^(menu|fresh):/.test(d))) { errors++; console.log(`✗ Под готовой заменой остались «Другая модель» / «Новая замена»: ${resBtns}`); }
  else console.log('✓ Под готовой заменой — без «Другая модель» и «Новая замена»');
  if (reel.prompt) check('Рилс: промпт длинный (кнопка «Промпт целиком»)', reels.menu({ ...reel, prompt: { ...reel.prompt, text: 'x'.repeat(5000) } }));
  const job = { model: 'flash', startedAt: Date.now() - 90000 };
  check('Генерация: статус', { text: reels.status({ ...reel, job }, 'generating') });
  check('Генерация: статус, долго в очереди', { text: reels.status({ ...reel, job: { ...job, startedAt: Date.now() - 12 * 60000 } }, 'waiting') });
  check('Генерация не получилась', reels.failed(reel, 'Seedance: content policy (код 501)', { paid: 0 }));
  check('Генерация: видео не дошло', reels.failed(reel, 'Видео готово, но до бота не дошло: HTTP 500', { paid: 1.21, retry: true }));
  check('Генерация: не дождались', reels.failed(reel, 'kie.ai не отдал видео за 6 ч — бот перестал ждать.', { paid: null }));
  check('Генерация: видео не пришло (сохранено)', reels.failed({ ...reel, results: res }, 'Telegram не принял файл', { paid: 1.21, saved: true }));
}

// ── смайлики на кнопках во всём коде (и в сообщениях об ошибках, которых нет среди экранов выше) ──
{
  const ALLOWED = /[◀▶☐☑✓]/g;
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
  walk(path.join(import.meta.dirname, '..', '..', 'src'));
  let bad = 0;
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/\.text\(\s*(['`])((?:(?!\1).)*)\1/g)) {
        if (/\p{Extended_Pictographic}/u.test(m[2].replace(ALLOWED, ''))) { bad++; console.log(`✗ смайлик на кнопке: ${path.relative(process.cwd(), f)}:${i + 1} «${m[2]}»`); }
      }
    });
  }
  count++;
  if (bad) errors++; else console.log(`✓ Кнопки без смайликов во всём коде (${files.length} файлов)`);
}

if (CYR) {
  const uniq = [...new Set(cyrLines)];
  console.log(`\n── русский в экранах: ${uniq.length} строк ──`);
  for (const l of uniq) console.log(l);
}
console.log(`\n${errors ? `✗ ошибок: ${errors}` : '✓ ошибок нет'} · экранов: ${count}`);
T.save();
process.exitCode = errors ? 1 : 0;
