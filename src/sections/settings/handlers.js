// Раздел «Настройки» (главное меню, /settings): галочки «Claude для текстов» (2026-11-28), «Лесенка Google» и «Лесенка kie.ai»,
// ключи kie.ai, Google AI Studio и Claude, вход в помощь. Google и kie.ai — для анализа видео и текстов (описания, план
// раздевалки, промпт), Claude — только тексты, первым. Ключ: кнопка «Ключ kie.ai» / «Ключ Google» / «Ключ Claude» → экран ключа (что стоит, где взять) → бот 10 минут ждёт ключ сообщением:
// проверяет бесплатным запросом, пишет в .env, сразу включает, а сообщение с ключом удаляет из чата.
import * as settings from '../../core/settings.js';
import * as ladders from '../../core/ladders.js';
import * as keys from '../../core/keys.js';
import * as store from '../../core/store.js';
import { reply, show, textInPlace, HTML, balanceUsd, isOwner } from '../../bot/helpers.js';
import * as views from './views.js';
import { botLang, tr } from '../../core/i18n.js';

const tails = () => ({ kie: keys.tail(keys.current('kie')), google: keys.tail(keys.current('google')), claude: keys.tail(keys.current('claude')) });
// «Настройки» — первый экран и подменю (владелец 2026-12-04); переходы — nav:<экран> (NAV в src/bot/app.js).
const screen = () => views.settings();
export const settingsScreen = screen;
export const keysScreen = () => views.keysMenu(tails());
export const modelsScreen = () => views.models(settings.get(), ladders.status(), tails());
export const langScreen = () => views.langMenu(botLang());

/** Новым сообщением: /settings и кнопка «Настройки» под ошибкой анализа (то сообщение не трогаем). */
export const menuSettings = (ctx, where = null) => textInPlace(ctx.api, ctx.chat.id, where, screen());

const WAIT_MS = 10 * 60 * 1000;
/** Какой ключ бот сейчас ждёт сообщением (после кнопки «Ключ …»), или null. */
function waitingFor(chatId) {
  const w = store.uiFlag(chatId, 'awaitKey');
  return w && w.until > Date.now() && keys.KEYS[w.name] ? w.name : null;
}
const stopWaiting = (chatId) => store.uiFlag(chatId, 'awaitKey', null);

/** Что стоит сейчас: хвост ключа и работает ли он (бесплатная проверка). */
async function keyState(name) {
  const key = keys.current(name);
  if (!key) return { tail: null, ok: null };
  return { tail: keys.tail(key), ...(await keys.check(name, key)) };
}

/**
 * Текст, пока бот ждёт ключ: похоже на ключ — удалить сообщение из чата, проверить, записать в .env и включить.
 * true — сообщение обработано здесь; false — это не ключ, пусть его разбирают другие разделы.
 * Ключ принимается только от владельца: ожидание общее на чат, а в группе пишут и админы (2026-12-03).
 */
export async function onKeyText(ctx, text) {
  if (!isOwner(ctx)) return false;
  const name = waitingFor(ctx.chat.id);
  if (!name || !keys.looksLikeKey(text)) return false;
  const value = text.trim();
  const deleted = await ctx.deleteMessage().then(() => true, () => false);
  const r = await keys.check(name, value);
  if (!r.ok) {
    await reply(ctx, views.keyBad(name, r.why, deleted));
    return true;
  }
  keys.save(name, value);
  stopWaiting(ctx.chat.id);
  if (name === 'google') ladders.resetGoogle();
  if (name === 'claude') ladders.resetClaude();
  if (name === 'kie') await balanceUsd(); // запомненный баланс — уже с нового ключа
  console.log(`[keys] новый ключ ${keys.KEYS[name].title}: ${keys.tail(value)}`);
  await reply(ctx, views.keySaved(name, keys.tail(value), r, deleted));
  return true;
}

export default {
  name: 'settings',
  kinds: [],

  register(bot) {
    bot.callbackQuery(/^set:(google|kie|claude)$/, async (ctx) => {
      const name = ctx.match[1];
      try {
        const st = settings.toggleLadder(name);
        const on = st.ladders[name];
        const label = { google: 'Google', kie: 'kie.ai', claude: 'Claude' }[name];
        const noKey = name === 'claude' && on && !keys.current('claude') ? tr({ ru: ' — но ключа нет: «Ключ Claude»', en: ' — but there is no key: “Claude key”' }) : '';
        await ctx.answerCallbackQuery({ text: tr({ ru: `${label}: ${on ? (name === 'claude' ? 'включён' : 'включена') : (name === 'claude' ? 'выключен' : 'выключена')}${noKey}`, en: `${label}: ${on ? 'on' : 'off'}${noKey}` }) });
      } catch (e) {
        return ctx.answerCallbackQuery({ text: e.texts ? tr(e.texts) : e.message, show_alert: true });
      }
      const v = modelsScreen(); // галочки — в подменю «Модели»
      return ctx.editMessageText(v.text, { ...HTML, reply_markup: v.kb }).catch(() => reply(ctx, v));
    });

    // Ключи: key:kie / key:google / key:claude — экран ключа и ожидание ключа сообщением; key:back — назад в настройки.
    bot.callbackQuery(/^key:(kie|google|claude|back)$/, async (ctx) => {
      await ctx.answerCallbackQuery();
      const name = ctx.match[1];
      if (name === 'back') { stopWaiting(ctx.chat.id); return show(ctx, keysScreen()); } // назад — в «Ключи»
      store.uiFlag(ctx.chat.id, 'awaitKey', { name, until: Date.now() + WAIT_MS });
      return show(ctx, views.keyScreen(name, await keyState(name)));
    });
  },
};
