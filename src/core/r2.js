// Cloudflare R2 по S3 API: подпись SigV4 вручную, без AWS SDK.
// Порт lib/r2.js из ugc-app-local, переписанный на fetch, чтобы код подходил и для Cloudflare Workers.
//
// Два вида адресов:
//  - <account>.r2.cloudflarestorage.com — для нас, каждый запрос подписан;
//  - подписанная ссылка (presigned GET) — для kie.ai: подпись лежит в query, ссылку может открыть кто угодно,
//    пока она не истекла. Бакет при этом остаётся закрытым.
import crypto from 'node:crypto';
import { config } from './config.js';
import { tr } from './i18n.js';

const REGION = 'auto';
const SERVICE = 's3';
const ALGO = 'AWS4-HMAC-SHA256';
export const LINK_TTL = 24 * 60 * 60;

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s, 'utf8').digest();
// RFC 3986: encodeURIComponent оставляет эти пять символов, а подпись S3 их кодирует.
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p) => String(p).split('/').map(enc).join('/');

function cfg() {
  const c = config.r2;
  if (!ready(c)) throw new Error(tr({ ru: 'хранилище R2 не настроено — владельцу бота: /setup в личном чате с ботом', en: 'R2 storage is not set up — bot owner: run /setup in a private chat with the bot' }));
  return c;
}

/** Заданы ли все четыре значения R2 (аккаунт, ключ, секрет, бакет). */
export const ready = (c = config.r2) => !!(c.account && c.key && c.secret && c.bucket);

/** Полный ключ объекта с префиксом бота. */
export const fullKey = (key) => config.r2.prefix + String(key).replace(/^\/+/, '');

function stamp() {
  const iso = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''); // 20261125T104500Z
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function signature(secret, dateStamp, toSign) {
  const k = hmac(hmac(hmac(hmac('AWS4' + secret, dateStamp), REGION), SERVICE), 'aws4_request');
  return crypto.createHmac('sha256', k).update(toSign, 'utf8').digest('hex');
}

const host = (c) => `${c.account}.r2.cloudflarestorage.com`;
const uriOf = (c, key) => `/${enc(c.bucket)}/${encPath((c.prefix ?? '') + String(key).replace(/^\/+/, ''))}`;

/** Заголовки подписанного запроса. `payloadHash` — sha256 тела или sha256('') для запросов без тела. */
function signedHeaders(c, method, uri, payloadHash, extra = {}, query = '') {
  const { amzDate, dateStamp } = stamp();
  const scope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const headers = { host: host(c), 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate, ...extra };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${String(headers[n]).trim()}\n`).join('');
  const signed = names.join(';');
  const canonical = [method, uri, query, canonicalHeaders, signed, payloadHash].join('\n');
  const toSign = [ALGO, amzDate, scope, sha256(canonical)].join('\n');
  const sig = signature(c.secret, dateStamp, toSign);
  const { host: _h, ...rest } = headers; // host fetch ставит сам
  return { ...rest, Authorization: `${ALGO} Credential=${c.key}/${scope}, SignedHeaders=${signed}, Signature=${sig}` };
}

async function check(res, what) {
  if (res.ok) return res;
  const text = await res.text().catch(() => '');
  const code = (text.match(/<Code>([^<]*)<\/Code>/) || [])[1] || '';
  throw new Error(`R2 ${what}: HTTP ${res.status} ${code}`.trim());
}

/** Подписанная ссылка на чтение: её можно отдать kie.ai. c — другие значения R2 (проверка в мастере, probe). */
export function linkFor(key, ttlSeconds = LINK_TTL, c = cfg()) {
  const h = host(c);
  const uri = uriOf(c, key);
  const { amzDate, dateStamp } = stamp();
  const scope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  // Параметры строго по алфавиту: так определена каноническая строка запроса.
  const query = [
    ['X-Amz-Algorithm', ALGO],
    ['X-Amz-Credential', `${c.key}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(Math.min(7 * 24 * 3600, Math.max(60, Number(ttlSeconds))))],
    ['X-Amz-SignedHeaders', 'host'],
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
  const canonical = ['GET', uri, query, `host:${h}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = [ALGO, amzDate, scope, sha256(canonical)].join('\n');
  return `https://${h}${uri}?${query}&X-Amz-Signature=${signature(c.secret, dateStamp, toSign)}`;
}

/** Кладёт объект (Buffer) и возвращает подписанную ссылку на него. До 200 МБ. */
export async function putObject(key, body, contentType = 'application/octet-stream') {
  const c = cfg();
  if (!Buffer.isBuffer(body)) body = Buffer.from(body);
  if (body.length > 200 * 1024 * 1024) throw new Error(tr({ ru: 'R2: файл больше 200 МБ', en: 'R2: the file is larger than 200 MB' }));
  const uri = uriOf(c, key);
  const headers = signedHeaders(c, 'PUT', uri, sha256(body), { 'content-type': contentType });
  const res = await fetch(`https://${host(c)}${uri}`, {
    method: 'PUT', headers, body, // content-length fetch ставит сам по длине Buffer
    signal: AbortSignal.timeout(120000 + Math.ceil(body.length / 1048576) * 2000),
  });
  await check(res, tr({ ru: `загрузка ${key}`, en: `upload ${key}` }));
  return linkFor(key);
}

/**
 * Проверка значений R2 из мастера настройки (решение владельца 2026-12-03: «пробной записью и удалением файла»): записать
 * маленький файл setup-check/<время>.txt, прочитать его по подписанной ссылке (так его будет читать kie.ai) и удалить —
 * удаляется только этот, только что записанный, файл. c — { account, key, secret, bucket, prefix? }.
 * { ok: true } или { ok: false, why } (why — для человека, без значений ключей).
 */
export async function probe(c) {
  const conf = { prefix: config.r2.prefix || 'reel-swap/', ...c };
  const key = `setup-check/${Date.now()}.txt`;
  const uri = uriOf(conf, key);
  const body = Buffer.from('reel-swap setup check');
  let stage = 'put';
  try {
    const put = await fetch(`https://${host(conf)}${uri}`, {
      method: 'PUT', headers: signedHeaders(conf, 'PUT', uri, sha256(body), { 'content-type': 'text/plain' }), body, signal: AbortSignal.timeout(30000),
    });
    await check(put, 'запись');
    stage = 'get';
    const got = await fetch(linkFor(key, 600, conf), { signal: AbortSignal.timeout(30000) });
    await check(got, 'чтение по ссылке');
    if ((await got.text()) !== body.toString()) return { ok: false, why: 'файл записался, но по ссылке читается не он' };
    stage = 'delete';
    const del = await fetch(`https://${host(conf)}${uri}`, { method: 'DELETE', headers: signedHeaders(conf, 'DELETE', uri, sha256('')), signal: AbortSignal.timeout(30000) });
    await check(del, 'удаление');
    return { ok: true };
  } catch (e) {
    return { ok: false, stage, why: r2Why(e) };
  }
}

/** Ошибка R2 — по-человечески (коды S3). Только по-русски: мастер настройки узнаёт значение по словам «Account ID» и «бакет». */
function r2Why(e) {
  const m = String(e?.message || e);
  const net = e?.cause?.code || '';
  if (/ENOTFOUND|EAI_AGAIN/.test(net)) return 'адрес хранилища не найден — проверьте Account ID';
  if (/InvalidAccessKeyId/.test(m)) return 'Access Key ID не подходит';
  if (/SignatureDoesNotMatch/.test(m)) return 'Secret Access Key не подходит к этому Access Key ID';
  if (/NoSuchBucket/.test(m)) return 'нет такого бакета — проверьте имя';
  if (/AccessDenied|HTTP 403/.test(m)) return 'у ключа нет прав на этот бакет — нужны права «Object Read & Write»';
  if (/HTTP 401/.test(m)) return 'ключ не принят (401)';
  if (e?.name === 'TimeoutError') return 'хранилище не ответило вовремя — попробуйте ещё раз';
  return m.replace(/^R2 /, '').slice(0, 160) || 'неизвестная ошибка';
}

/**
 * Список объектов бота (под префиксом R2_PREFIX): [{ key, size }], key — без префикса. Только чтение — для разовой
 * уборки старого (владелец 2026-12-06: «на cloudflare ничего не храним»; удалять — только после его «да»).
 */
export async function listObjects() {
  const c = cfg();
  const out = [];
  let token = '';
  for (let page = 0; page < 1000; page++) {
    const params = [['list-type', '2'], ['max-keys', '1000'], ['prefix', c.prefix || ''], ...(token ? [['continuation-token', token]] : [])]
      .sort(([a], [b]) => (a < b ? -1 : 1));
    const query = params.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
    const uri = `/${enc(c.bucket)}`;
    const res = await fetch(`https://${host(c)}${uri}?${query}`, { headers: signedHeaders(c, 'GET', uri, sha256(''), {}, query), signal: AbortSignal.timeout(30000) });
    await check(res, tr({ ru: 'список объектов', en: 'object list' }));
    const xml = await res.text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = (m[1].match(/<Key>([^<]*)<\/Key>/) || [])[1] || '';
      out.push({ key: key.startsWith(c.prefix || '') ? key.slice((c.prefix || '').length) : key, size: Number((m[1].match(/<Size>(\d+)<\/Size>/) || [])[1] || 0) });
    }
    token = (xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/) || [])[1] || '';
    if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || !token) break;
  }
  return out;
}

/** Удаляет объект: транзит и ссылки «скачать» по сроку (src/core/files.js), старая копия удалённого рилса или персонажа. */
export async function deleteObject(key) {
  const c = cfg();
  const uri = uriOf(c, key);
  const res = await fetch(`https://${host(c)}${uri}`, { method: 'DELETE', headers: signedHeaders(c, 'DELETE', uri, sha256('')), signal: AbortSignal.timeout(30000) });
  await check(res, tr({ ru: `удаление ${key}`, en: `delete ${key}` }));
}
