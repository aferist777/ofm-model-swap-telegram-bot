// Мастер настройки бота пользователя (план, раздел 11, этап 5, 2026-12-03; порядок — владелец 2026-12-12). Хозяин пишет
// боту /start в личном чате: пока нет подключённой группы — экран «добавьте меня админом в группу с темами»; бот
// развернулся — ключ kie.ai (обязательно); есть и то и другое — «Готово», дальше /start — пульт. Google и Claude — по
// желанию, «Настройки» → «Ключи». /setup — ключи подряд заново (kie.ai → Google → Claude). Хранилища R2 нет (владелец
// 2026-12-12: «нам вообще не нужен r2»; файлы для моделей — через kie.ai, src/core/files.js).
// Каждое сообщение с ключом бот удаляет из чата, проверяет бесплатным запросом (kie.ai — баланс, Google — список
// моделей, Claude — сведения о модели) и пишет в файл ключей бота (у бота пользователя — зашифрованным, src/core/keys.js).
// Мастер — одно сообщение: шаги сменяют друг друга в нём.
// Только владелец и только личный чат. Ожидание шага: data/ui.json → setup { step, wait, single, msgId, until };
// пройденные шаги — setupPassed.
import * as store from '../../core/store.js';
import * as keys from '../../core/keys.js';
import * as ladders from '../../core/ladders.js';
import { config } from '../../core/config.js';
import { HTML, isOwner, balanceUsd } from '../../bot/helpers.js';
import * as group from '../../bot/group.js';
import { tr } from '../../core/i18n.js';
import * as views from './views.js';

const WAIT_MS = 60 * 60 * 1000;
const KEY_STEPS = ['kie', 'google', 'claude'];

const stateOf = (chatId) => { const s = store.uiFlag(chatId, 'setup'); return s && s.until > Date.now() ? s : null; };
const setState = (chatId, s) => store.uiFlag(chatId, 'setup', s ? { ...s, until: Date.now() + WAIT_MS } : null);

/** Нужна ли настройка: нет подключённой группы или ключа kie.ai (без него бот ничего не сделает). */
export const needed = () => !hasGroup() || !config.kieKey;
/** Есть подключённая группа хозяина. */
const hasGroup = () => group.all().length > 0;

const configured = (step) => (step === 'group' ? false : !!keys.current(step));

/** С какого шага продолжить: нет группы — группа; нет ключа kie.ai — ключ; иначе — «Готово». */
const nextStep = () => (!hasGroup() ? 'group' : configured('kie') ? 'done' : 'kie');

function screen(ctx, step, note = '') {
  const chatId = ctx.chat.id;
  if (KEY_STEPS.includes(step)) return views.keyStep(step, { now: keys.tail(keys.current(step)), note });
  if (step === 'done' && hasGroup()) return views.doneStep(note);
  return views.groupStep(ctx.me.username, { note, claimed: !!ctx.justClaimed });
}

/** Показать экран мастера: на месте его сообщения (нажатой кнопки или прошлого экрана), иначе новым. */
async function put(ctx, v, to = null) {
  const chatId = ctx.chat.id;
  const st = stateOf(chatId);
  const target = to || ctx.callbackQuery?.message?.message_id || st?.msgId;
  const opts = { ...HTML, link_preview_options: { is_disabled: true }, reply_markup: v.kb };
  if (target) {
    try {
      await ctx.api.editMessageText(chatId, target, v.text, opts);
      if (st) setState(chatId, { ...st, msgId: target });
      return target;
    } catch (e) {
      if (/not modified/i.test(e.description || '')) return target;
    }
  }
  const m = await ctx.reply(v.text, opts);
  const now = stateOf(chatId);
  if (now) setState(chatId, { ...now, msgId: m.message_id });
  return m.message_id;
}

/** Перейти к шагу step (ожидание ввода — для шагов с ключами). all — /setup: все шаги подряд, и пройденные. */
async function go(ctx, step, { note = '', single = stateOf(ctx.chat.id)?.single || false, all = stateOf(ctx.chat.id)?.all || false } = {}) {
  const chatId = ctx.chat.id;
  const prev = stateOf(chatId);
  if (step === 'group' || step === 'done') {
    // Группа и «Готово»: мастер текста не ждёт (группу подключают в самой группе).
    setState(chatId, null);
    return put(ctx, screen(ctx, step, note), prev?.msgId);
  }
  setState(chatId, { step, wait: null, single, all, msgId: prev?.msgId });
  return put(ctx, screen(ctx, step, note));
}

/**
 * Начать мастер (или продолжить с первого не пройденного шага). step — сразу этот шаг (/setup — с первого, и дальше
 * все шаги подряд); single — только он.
 */
/**
 * Группа развёрнута, а ключа kie.ai ещё нет — экран ключа в личный чат хозяина, следом за итогом развёртывания
 * (владелец 2026-12-12: «Старт» → группа → бот развернулся → ключ). Ключ уже есть — ничего (false).
 */
export async function askKieAfterDeploy(api, chatId) {
  if (config.kieKey || !chatId) return false;
  const v = views.keyStep('kie', { note: views.NOTE.groupReady() });
  const m = await api.sendMessage(chatId, v.text, { ...HTML, link_preview_options: { is_disabled: true }, reply_markup: v.kb });
  setState(chatId, { step: 'kie', wait: null, single: false, all: false, msgId: m.message_id });
  return true;
}

export async function begin(ctx, step = null, { single = false } = {}) {
  const chatId = ctx.chat.id;
  setState(chatId, null); // новое сообщение мастера
  return go(ctx, step || nextStep(), { single, all: !!step && !single });
}

/** Шаг пройден — дальше (single: один ключ из «Настроек» → «Ключи» — назад в «Ключи», владелец 2026-12-04). */
async function advance(ctx, step, note) {
  const chatId = ctx.chat.id;
  const st = stateOf(chatId);
  if (st?.single) {
    setState(chatId, null);
    const { keysScreen } = await import('../settings/handlers.js');
    const v = keysScreen();
    return put(ctx, { ...v, text: `${note ? `${note}\n\n` : ''}${v.text}` }, st.msgId);
  }
  const next = st?.all ? views.ORDER[views.ORDER.indexOf(step) + 1] || nextStep() : nextStep();
  return go(ctx, next, { note });
}

// ── присланный текст ──

/**
 * Текст в личном чате, пока мастер ждёт ключ. true — обработано здесь (сообщение с ключом удалено);
 * false — мастер ничего не ждёт или это команда: пусть разбирают другие.
 */
export async function onText(ctx, text) {
  if (ctx.chat?.type !== 'private' || !isOwner(ctx) || text.startsWith('/')) return false;
  const chatId = ctx.chat.id;
  const st = stateOf(chatId);
  if (!st?.step || st.step === 'group' || st.step === 'done') return false;
  const value = text.trim();
  // Ссылка (рилс и т. п.) — не нам.
  if (/^https?:\/\//i.test(value)) return false;
  // Похожее на ключ (одно «слово» от 16 знаков) — сразу из чата; обычный текст остаётся.
  if (!/\s/.test(value) && value.length >= 16) await ctx.deleteMessage().catch(() => {});

  if (KEY_STEPS.includes(st.step)) {
    const name = st.step;
    if (!keys.looksLikeKey(value)) return put(ctx, screen(ctx, name, views.NOTE.notKey())).then(() => true);
    const r = await keys.check(name, value);
    if (!r.ok) return put(ctx, screen(ctx, name, views.NOTE.bad(keys.KEYS[name].title, r.why))).then(() => true);
    keys.save(name, value);
    if (name === 'google') ladders.resetGoogle();
    if (name === 'claude') ladders.resetClaude();
    if (name === 'kie') await balanceUsd();
    console.log(`[setup] ключ ${keys.KEYS[name].title}: ${keys.tail(value)}`);
    await advance(ctx, name, views.NOTE.saved(keys.KEYS[name].title, keys.tail(value), r.usd));
    return true;
  }
  return false;
}

export default {
  name: 'setup',
  kinds: [],
  register(bot) {
    // su:next:<шаг> — ключ уже есть, дальше; su:skip:<шаг> — пропустить;.
    bot.callbackQuery(/^su:(next|skip):(\w+)$/, async (ctx) => {
      await ctx.answerCallbackQuery();
      const [, act, step] = ctx.match;
      if (act === 'skip' && step === 'kie') return undefined; // обязательный не пропускается
      return advance(ctx, step, '');
    });
  },
};
