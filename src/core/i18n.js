// Язык бота (решение владельца 2026-12-03: русский и английский). Язык выбирают в основном боте, у каждого бота
// пользователя он свой — переменная BOT_LANG экземпляра (ru | en; по умолчанию ru). С 2026-12-04 язык можно сменить
// в самом боте: «Настройки» → «Язык» (хранится в data/settings.json и важнее BOT_LANG). С 2026-12-05 на двух
// языках все экраны и сообщения бота — tr({ ru, en }).
// Тексты для группы, которые пишутся вне её места (развёртывание, пульт, выкладка в темы), оборачиваются в
// inChatLang(chatId): язык — на всё время работы, каким он был в начале. (Свой язык у каждой группы был у платформы —
// её убрали 2026-12-12; теперь язык один на бота.)
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';
import * as settings from './settings.js';

export const LANGS = ['ru', 'en'];

// Выбор в «Настройках» — в памяти (tr() зовут часто, файл каждый раз не читаем); меняется только через setLang.
let chosen = settings.get().lang || null;

/** Язык этого бота: выбранный в «Настройках», иначе BOT_LANG, иначе русский. */
export const botLang = () => {
  const l = chosen || config.lang;
  return LANGS.includes(l) ? l : 'ru';
};

const forced = new AsyncLocalStorage();

/** Язык сейчас: заданный inChatLang, иначе язык бота. */
export const lang = () => {
  const l = forced.getStore();
  return LANGS.includes(l) ? l : botLang();
};

/** fn — на языке бота, каким он был в начале (chatId — чат, для которого тексты; язык у всех чатов один). */
export const inChatLang = (chatId, fn) => forced.run(botLang(), fn);

/** Сменить язык бота (null — вернуть BOT_LANG). */
export function setLang(l) {
  if (l && !LANGS.includes(l)) throw new Error(`Нет такого языка: ${l}`);
  settings.setLang(l || null);
  chosen = l || null;
}

/** Текст на языке бота: tr({ ru: '…', en: '…' }). Нет перевода — русский. */
export const tr = (texts) => texts[lang()] ?? texts.ru;
