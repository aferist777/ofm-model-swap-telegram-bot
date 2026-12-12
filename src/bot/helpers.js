// Общие помощники обработчиков всех разделов: ответить, поменять сообщение, скачать присланный файл, баланс kie.ai.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import * as files from '../core/files.js';
import { rememberIncoming } from './media.js';
import { credits, USD_PER_CREDIT, kieKey } from '../kie/client.js';
import { withHome } from './ui.js';
import { here, runIn } from '../core/place.js';
import { tr } from '../core/i18n.js';

export const HTML = { parse_mode: 'HTML' };
/** Это владелец бота (OWNER_ID)? Ему — всё, включая «Настройки» и ключи; админам группы — всё, кроме них. */
export const isOwner = (ctx) => !!ctx.from && String(ctx.from.id) === String(config.ownerId);
// Текстовые экраны — без превью ссылок (в экране ключа — ссылка на страницу ключей).
const TEXT = { ...HTML, link_preview_options: { is_disabled: true } };
export const TG_DOWNLOAD_LIMIT = 20 * 1024 * 1024; // больше Telegram боту не отдаёт
export const TG_UPLOAD_LIMIT = 50 * 1024 * 1024; // больше бот не может прислать
const IMAGE_TYPES = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

/** Ответ экраном { text, kb }: каждое сообщение с кнопками получает «В меню» (кроме экранов меню — noHome). */
export const reply = (ctx, v) => ctx.reply(v.text, { ...TEXT, reply_markup: v.noHome ? v.kb : withHome(v.kb) });

/**
 * Экран меню (nav:…): нажали кнопку под текстовым сообщением — меняем его на месте, иначе (команда, старая кнопка
 * под фото) — новое сообщение.
 */
export async function show(ctx, v) {
  const m = ctx.callbackQuery?.message;
  const markup = v.noHome ? v.kb : withHome(v.kb);
  if (m?.text) {
    try { return await ctx.api.editMessageText(m.chat.id, m.message_id, v.text, { ...TEXT, reply_markup: markup }); } catch (e) {
      if (/not modified/i.test(e.description || e.message)) return null;
      console.warn('[tg] show:', e.description || e.message);
    }
  }
  return ctx.reply(v.text, { ...TEXT, reply_markup: markup });
}

const tgText = (e) => String(e?.description || e?.message || '');

/**
 * Текстовый экран на месте сообщения, под которым нажали кнопку (решение владельца 2026-11-27: на нажатие — не новое
 * сообщение). where — сообщение (из нажатия), его id или null (тогда просто новое сообщение).
 * Под текстом — правка текста. У фото и видео Telegram меняет только подпись, текст туда не поставить — тогда экран
 * приходит новым сообщением, а то сообщение убирается. Поэтому сюда передают только служебные сообщения (карточки,
 * листание, вопросы); под готовыми видео и фото кнопки отвечают новым сообщением, и готовое остаётся в чате.
 * Возвращает id сообщения с экраном.
 */
export async function textInPlace(api, chatId, where, v) {
  const opts = { ...TEXT, reply_markup: v.noHome ? v.kb : withHome(v.kb) };
  // v.replyTo — новым сообщением ответить на это (меню «Новой замены» — ответом на рилс в теме «Рилсы»).
  const replyTo = v.replyTo ? { reply_parameters: { message_id: v.replyTo, allow_sending_without_reply: true } } : {};
  const id = typeof where === 'object' && where ? where.message_id : where;
  let media = typeof where === 'object' && where ? !where.text : false;
  if (id && !media) {
    try { await api.editMessageText(chatId, id, v.text, opts); return id; } catch (e) {
      if (/not modified/i.test(tgText(e))) return id;
      media = /no text in the message/i.test(tgText(e));
      if (!media) console.warn('[tg] экран на месте:', tgText(e));
    }
  }
  const m = await api.sendMessage(chatId, v.text, { ...opts, ...replyTo });
  if (id && media) await api.deleteMessage(chatId, id).catch((e) => console.warn('[tg] старая карточка не убрана:', tgText(e)));
  return m.message_id;
}

/**
 * Долгие шаги — без await, чтобы бот принимал нажатия, пока идёт генерация. Место (тема и задача, src/core/place.js)
 * берётся снимком на момент запуска: дальнейшие нажатия в той же обработке его не меняют.
 */
export const later = (fn) => {
  const p = here();
  const go = () => fn().catch((e) => console.error('[bg]', e));
  void (p ? runIn({ ...p, incoming: [] }, go) : go());
};

/** Меняет текст сообщения (всегда с кнопкой «В меню»); «не изменилось» и прочие мелочи Telegram — не ошибка. */
export const edit = (api, chatId, messageId, text, kb) =>
  api.editMessageText(chatId, messageId, text, { ...TEXT, reply_markup: withHome(kb) }).catch((e) => {
    if (!/not modified/i.test(e.description || e.message)) console.warn('[tg] edit:', e.description || e.message);
  });

// Живые статусы (текст шага и «печатает…») — src/bot/live.js. tickDue ниже живыми статусами больше не используется.
// Группа: Telegram пускает в один чат ~20 сообщений в минуту (правки тоже считаются) — статус ожидания генерации там
// обновляем не чаще раза в 30 с. В личном чате — как раньше, на каждом опросе kie.ai.
const lastTick = new Map();
/** Пора ли обновить статус ожидания key в чате chatId (true — да, и время запомнено). */
export function tickDue(chatId, key, ms = 30_000) {
  if (Number(chatId) > 0) return true;
  const k = `${chatId}:${key}`;
  if (Date.now() - (lastTick.get(k) || 0) < ms) return false;
  lastTick.set(k, Date.now());
  return true;
}

/** Длинный текст — несколькими сообщениями. */
export const sendLong = async (ctx, text) => { for (let i = 0; i < text.length; i += 3800) await ctx.reply(text.slice(i, i + 3800)); };

/** Скачивает файл, присланный в Telegram (бот может до 20 МБ). `outBase` — путь без расширения. */
export async function downloadTelegramFile(api, fileId, outBase, fallbackExt = '.bin') {
  const f = await api.getFile(fileId);
  const res = await fetch(`https://api.telegram.org/file/bot${config.telegramToken}/${f.file_path}`);
  if (!res.ok) throw new Error(tr({ ru: `Telegram не отдал файл: HTTP ${res.status}`, en: `Telegram did not return the file: HTTP ${res.status}` }));
  const ext = path.extname(f.file_path || '').toLowerCase() || fallbackExt;
  const file = outBase + ext;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  rememberIncoming(file, fileId); // после уборки (через час) файл вернётся из этого же сообщения
  return { file, ext };
}

/** Присланное фото → файл в папке сессии; по ключу модели kie.ai получат его ссылкой (src/core/files.js). */
export async function saveIncomingImage(api, fileId, dir, name, r2Prefix) {
  const { file, ext } = await downloadTelegramFile(api, fileId, path.join(dir, `${name}-${Date.now()}`), '.jpg');
  const key = `${r2Prefix}/${path.basename(file)}`;
  await files.put(key, file, IMAGE_TYPES[ext] || 'image/jpeg');
  return { file, key };
}

/**
 * Баланс kie.ai в $ или null, если узнать не удалось (или ключа нет). maxAgeMs — можно взять недавний (для пульта).
 * Недавний баланс помнится у каждого ключа свой: ключ могли сменить в «Настройках».
 */
const lastBalance = new Map(); // ключ → { at, usd }
async function balanceOfKey(key, maxAgeMs) {
  if (!key) return null;
  const last = lastBalance.get(key);
  if (maxAgeMs && last && Date.now() - last.at < maxAgeMs) return last.usd;
  try {
    const usd = (await credits(key)) * USD_PER_CREDIT;
    lastBalance.set(key, { at: Date.now(), usd });
    return usd;
  } catch { return null; }
}
/**
 * Баланс счёта kie.ai бота (ключ владельца), с которого пойдёт генерация: пульт, /balance, сверка с ценой.
 * (Скрытый баланс, «Мой kie.ai» и лимит ключа были у платформы — её убрали 2026-12-12.)
 */
export const balanceUsd = ({ maxAgeMs = 0 } = {}) => balanceOfKey(kieKey(), maxAgeMs);
