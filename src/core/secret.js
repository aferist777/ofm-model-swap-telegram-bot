// Шифрование ключей ботов пользователей (план, раздел 11, этап 3): токен Telegram, ключи kie.ai, Google, Claude и R2
// лежат в bots/<бот>/bot.env зашифрованными мастер-ключом владельца (MASTER_KEY в .env владельца). Утёк каталог bots/ —
// ключей в нём не прочитать. Пропал MASTER_KEY — ключи не расшифровать: пользователям придётся прислать их заново.
// Формат значения: enc:v1:<iv>:<tag>:<данные> (base64url, AES-256-GCM). Модуль ничего не импортирует из проекта:
// его подключает config.js.
import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

const keyOf = (master) => crypto.createHash('sha256').update(String(master)).digest();

/** Зашифрованное ли значение. */
export const isSealed = (v) => String(v || '').startsWith(PREFIX);

/** Зашифровать строку мастер-ключом. Пустое — как есть. */
export function seal(value, master) {
  const v = String(value ?? '');
  if (!v || !master) return v;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(master), iv);
  const data = Buffer.concat([c.update(v, 'utf8'), c.final()]);
  return `${PREFIX}${iv.toString('base64url')}:${c.getAuthTag().toString('base64url')}:${data.toString('base64url')}`;
}

/** Расшифровать (незашифрованное — как есть). Не тот мастер-ключ или испорчено — ошибка (без значения в тексте). */
export function open(value, master) {
  const v = String(value ?? '');
  if (!isSealed(v)) return v;
  if (!master) throw new Error('ключ зашифрован, а MASTER_KEY не задан');
  const [iv, tag, data] = v.slice(PREFIX.length).split(':');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', keyOf(master), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch {
    throw new Error('ключ не расшифровался — MASTER_KEY не тот');
  }
}

/** Новый мастер-ключ (32 случайных байта). */
export const newMaster = () => crypto.randomBytes(32).toString('base64url');
