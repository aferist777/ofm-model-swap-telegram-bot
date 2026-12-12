// Ключи kie.ai, Google AI Studio (2026-11-27) и Claude (Anthropic, 2026-11-28) — смена из «Настроек».
// Ключи живут только в файле ключей бота (src/core/config.js → ENV_FILE): у бота владельца — .env, у бота пользователя —
// bots/<бот>/bot.env, там значение шифруется мастер-ключом (src/core/secret.js). Модуль меняет строку KIE_API_KEY /
// GOOGLE_API_KEY / ANTHROPIC_API_KEY и сразу подставляет новый ключ в config — перезапуск не нужен. Токен Telegram и
// ключи R2 через «Настройки» не меняются.
// Значения ключей нигде не печатаются: наружу — только последние 4 знака.
import fs from 'node:fs';
import { ENV_FILE, IS_INSTANCE, IS_STANDALONE, config } from './config.js';
import { seal } from './secret.js';
import { tr } from './i18n.js';
import { checkKey as checkClaudeKey } from '../claude/client.js';

export const KEYS = {
  kie: { env: 'KIE_API_KEY', field: 'kieKey', title: 'kie.ai', link: 'https://kie.ai/api-key' },
  google: { env: 'GOOGLE_API_KEY', field: 'googleKey', title: 'Google AI Studio', link: 'https://aistudio.google.com/apikey' },
  claude: { env: 'ANTHROPIC_API_KEY', field: 'anthropicKey', title: 'Claude', link: 'https://console.anthropic.com/settings/keys' },
};

let envFile = ENV_FILE;
/** Для проверок без Telegram: писать в копию .env, а не в настоящий. Возвращает прежний путь. */
export function useEnvFile(file) { const prev = envFile; envFile = file; return prev; }

/** «…ab12» — хвост ключа для показа; ключа нет — null. */
export const tail = (key) => (key ? `…${String(key).slice(-4)}` : null);
export const current = (name) => config[KEYS[name].field] || '';

/** Похоже ли сообщение на ключ: одно «слово» без пробелов, 20–200 знаков. */
export const looksLikeKey = (text) => /^[\w.~+/=-]{20,200}$/.test(String(text).trim());

const TIMEOUT = 20000;

/**
 * Проверка ключа бесплатным запросом: kie.ai — баланс, Google — список моделей, Claude — сведения о модели.
 * { ok: true, usd? } или { ok: false, why } (why — для человека; ключ в нём не бывает).
 */
export async function check(name, key) {
  if (name === 'claude') return checkClaudeKey(key);
  try {
    if (name === 'kie') {
      const res = await fetch('https://api.kie.ai/api/v1/chat/credit', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT) });
      const j = await res.json().catch(() => ({}));
      if (res.ok && Number(j.code) === 200) return { ok: true, usd: Number(j.data) * 0.005 };
      const detail = `${j.code || res.status}${j.msg ? `: ${String(j.msg).slice(0, 120)}` : ''}`;
      return { ok: false, why: tr({ ru: `kie.ai не принял ключ (${detail})`, en: `kie.ai did not accept the key (${detail})` }) };
    }
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(TIMEOUT) });
    if (res.ok) return { ok: true };
    const j = await res.json().catch(() => ({}));
    const detail = `${res.status}${j.error?.message ? `: ${String(j.error.message).slice(0, 120)}` : ''}`;
    return { ok: false, why: tr({ ru: `Google не принял ключ (${detail})`, en: `Google did not accept the key (${detail})` }) };
  } catch (e) {
    const reason = e.name === 'TimeoutError' ? tr({ ru: 'таймаут', en: 'timeout' }) : e.message;
    return { ok: false, why: tr({ ru: `не удалось проверить — сервис не ответил (${reason}). Попробуйте ещё раз.`, en: `could not check — the service did not respond (${reason}). Please try again.` }) };
  }
}

/**
 * Записать строки NAME=значение в файл ключей (заменяет строку или дописывает, остальные не трогает). У бота
 * пользователя значение — зашифрованным (нет MASTER_KEY — как есть, бот предупредит при запуске).
 */
function writeLines(pairs) {
  let text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  for (const [name, value] of Object.entries(pairs)) {
    // Отдельная программа — без шифрования: файл в папке самого пользователя, мастер-ключа там нет.
    const line = `${name}=${IS_INSTANCE && !IS_STANDALONE ? seal(value, process.env.MASTER_KEY) : value}`;
    const re = new RegExp(`^${name}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, () => line) : `${text.replace(/\s*$/, '')}${text.trim() ? '\n' : ''}${line}\n`;
  }
  fs.writeFileSync(`${envFile}.tmp`, text);
  fs.renameSync(`${envFile}.tmp`, envFile);
}

/**
 * Записать настройки программы (токен, владелец — src/bot/firstrun.js) в файл ключей; в окружение — тоже, чтобы
 * их сразу видел весь бот.
 */
export function saveEnv(pairs) {
  writeLines(pairs);
  for (const [name, value] of Object.entries(pairs)) process.env[name] = String(value);
}

/** Записывает ключ в файл ключей (заменяет строку или дописывает) и сразу включает его. */
export function save(name, key) {
  const k = KEYS[name];
  if (!k) throw new Error(tr({ ru: 'Нет такого ключа', en: 'No such key' }));
  const value = String(key).trim();
  if (!looksLikeKey(value)) throw new Error(tr({ ru: 'Это не похоже на ключ', en: 'This does not look like a key' }));
  writeLines({ [k.env]: value });
  config[k.field] = value;
  process.env[k.env] = value;
}

/**
 * Хранилище R2 из мастера (2026-12-03): четыре значения — в файл ключей, сразу в работу. Проверяет вызывающий
 * (r2.probe) — сюда приходят уже проверенные.
 */
export function saveR2({ account, bucket, key, secret }) {
  writeLines({ R2_ACCOUNT_ID: account, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: key, R2_SECRET_ACCESS_KEY: secret });
  Object.assign(config.r2, { account, bucket, key, secret });
}
