// «Видеостудия» (владелец 2026-12-05; до этого — «Анимировать по рилсу» 2026-12-02 и «по промпту»): на карточке образа
// в пульте бот ждёт одно из трёх. Ссылка на рилс или видеофайл — рилс скачивается, уходит во «Входящие видео», модель смотрит
// его (если ещё не смотрела — этап И, 2026-12-07: разбор только при замене), и открывается замена с этим образом;
// пересланный рилс из «Входящие видео» — замена сразу (или после разбора); текст — промпт анимации
// образа (src/sections/anim/handlers.js, onStudioText). Ожидание — сессия lookreel (шаг await_reel), текущая там, где
// нажали кнопку. Под листом в теме «Персонажи» остались прежние «Анимировать по рилсу» и «по промпту» (тему не трогаем).
import * as store from '../../core/store.js';
import * as chars from '../../core/characters.js';
import { mediaInPlace } from '../../bot/media.js';
import { textInPlace, later } from '../../bot/helpers.js';
import { addTrail } from '../../bot/tasks.js';
import * as group from '../../bot/group.js';
import { applySwap, analyze, isAnalyzing } from '../reels/run.js';
import { showSelection } from '../reels/selection.js';
import { STEPS, needKey } from '../reels/views.js';
import { blocked } from '../../kie/client.js';
import * as views from './views.js';
import { tr } from '../../core/i18n.js';

/** Вопрос «Видеостудии» — подписью к картинке образа: на месте карточки пульта (messageId) или новым сообщением. */
export async function askReelForLook(ctx, it, messageId = null) {
  const s = store.create(ctx.chat.id, 'lookreel', {
    charId: it.charId, vid: it.vid, charName: it.character.name, variantTitle: it.variant.title, step: 'await_reel',
    fromCard: !!messageId, // «Отмена» вернёт карточку образа на место
  });
  const v = views.videoStudioAsk(s, it);
  const id = await mediaInPlace(ctx.api, ctx.chat.id, messageId, { type: 'photo', file: it.variant.preview, caption: v.text, kb: v.kb });
  store.update(s.id, (x) => { x.askMsgId = id; });
  return id;
}

/** Образ, который ждёт рилс в этом месте (текущая сессия), или null. */
export function waitingLook(chatId) {
  const s = store.current(chatId);
  return s?.kind === 'lookreel' && s.step === 'await_reel' ? s : null;
}

/**
 * Ответ для образа пришёл (рилс или промпт): ожидание закрыто, вопрос убран, остальная переписка ожидания (например,
 * шаблон промпта) — в переписку задачи taskSid — замены или анимации (уедет в «Корзину» вместе с ней).
 */
export async function takeLook(api, look, taskSid) {
  const s = store.update(look.id, (x) => { x.step = 'done'; x.reelSid = taskSid; });
  if (s.askMsgId) await api.deleteMessage(s.chatId, s.askMsgId).catch(() => {});
  addTrail(taskSid, (s.trail || []).filter((id) => id !== s.askMsgId));
  store.update(look.id, (x) => { x.trail = []; });
}

/**
 * Образ — в рилс reelSid. В рилсе один человек — сразу экран замен; несколько — «Кого заменить?» (rw:…).
 * Прежние замены и промпт черновика рилса забываются, как при «Новой замене». where — сообщение, на место которого
 * встаёт экран (статус скачивания), или null — новым сообщением.
 * Рилс ещё не разобран (этап И: при скачивании видео никто не смотрит) — сначала статус «Смотрю видео…» и разбор;
 * он сам вернётся сюда с этим образом (s.next.look, src/sections/reels/run.js, analyze).
 */
export async function lookIntoReel(api, chatId, reelSid, look, where = null) {
  const cv = chars.variant(look.charId, look.vid);
  if (!cv || cv.variant.deleted) return textInPlace(api, chatId, where, { text: tr({ ru: 'Этот образ удалён из базы.', en: 'This look was deleted from the database.' }) });
  // Этап Е: без ключа kie.ai с балансом замены нет (рилс при этом уже скачан и лежит в теме).
  const mode = await blocked();
  if (mode) return textInPlace(api, chatId, where, needKey(mode));
  const reel = group.adopt(reelSid); // замена идёт здесь — там, где прислали рилс
  if (reel.job) return textInPlace(api, chatId, where, {
    text: tr({
      ru: 'По этому рилсу сейчас идёт генерация — дождитесь результата и нажмите «Видеостудия» ещё раз.',
      en: 'This reel is being generated right now — wait for the result and press “Video Studio” again.',
    }),
  });
  if (!reel.analysis) {
    if (isAnalyzing(reelSid)) return textInPlace(api, chatId, where, {
      text: tr({
        ru: 'Этот рилс я сейчас смотрю — подождите около минуты и нажмите «Видеостудия» ещё раз.',
        en: 'I am watching this reel right now — wait about a minute and press “Video Studio” again.',
      }),
    });
    store.update(reelSid, (x) => { x.next = { look: { charId: look.charId, vid: look.vid } }; x.step = 'analyzing'; });
    const statusId = await textInPlace(api, chatId, where, { text: STEPS.analyze, noHome: true });
    later(() => analyze(api, reelSid, statusId));
    return statusId;
  }
  store.setCurrent(chatId, reelSid);
  const people = reel.analysis?.characters || [];
  const it = { charId: look.charId, vid: look.vid, ...cv };
  if (people.length === 1) {
    const upd = store.update(reelSid, (x) => {
      x.swaps = []; x.prompt = null; x.pendingLook = null; x.look = null; x.pendingCharacterId = people[0].id;
      applySwap(x, lookSwap(it));
    });
    return showSelection(api, chatId, upd, where);
  }
  const upd = store.update(reelSid, (x) => {
    x.swaps = []; x.prompt = null; x.look = null; x.pendingCharacterId = null; x.step = 'choose';
    x.pendingLook = { charId: look.charId, vid: look.vid };
  });
  return textInPlace(api, chatId, where, views.reelWho(it, upd));
}

/** Замена образом из базы: поля для applySwap (обе картинки образа — imageKeys). */
export const lookSwap = (it) => ({
  charId: it.charId, vid: it.vid, photoKey: it.variant.sheetKey, imageKeys: chars.lookImageKeys(it.variant),
  name: it.character.name, variantTitle: it.variant.title,
});
