// Проверка подключений: всё ли настроено. Ничего не тратит.
//   npm run check
// Telegram (бот жив, кто ему писал — чтобы узнать OWNER_ID), баланс kie.ai,
// R2 (загрузка → чтение по подписанной ссылке без ключей → удаление), yt-dlp и ffmpeg.
import fs from 'node:fs';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import { config } from '../../src/core/config.js';
import { credits, USD_PER_CREDIT } from '../../src/kie/client.js';
import * as r2 from '../../src/core/r2.js';
import { find as findYtdlp } from '../../src/prepare/ytdlp.js';

const ok = (s) => console.log('  ✓ ' + s);
const bad = (s) => { console.log('  ✗ ' + s); process.exitCode = 1; };

async function step(name, fn) {
  console.log(name);
  try { await fn(); } catch (e) { bad(e.message); }
}

await step('Telegram', async () => {
  const tg = (m) => fetch(`https://api.telegram.org/bot${config.telegramToken}/${m}`).then((r) => r.json());
  const me = await tg('getMe');
  if (!me.ok) throw new Error(`getMe: ${me.description}`);
  ok(`бот @${me.result.username} (id ${me.result.id})`);
  const up = await tg('getUpdates?limit=50&allowed_updates=["message"]');
  const chats = new Map();
  for (const u of up.result || []) {
    const c = u.message?.chat;
    if (c?.type === 'private') chats.set(c.id, `${c.first_name || ''} ${c.username ? '@' + c.username : ''}`.trim());
  }
  if (config.ownerId) ok(`OWNER_ID задан: ${config.ownerId}`);
  else if (chats.size) ok('OWNER_ID не задан. Боту писали: ' + [...chats].map(([id, n]) => `${n} → ${id}`).join('; '));
  else ok('OWNER_ID не задан. Отправьте боту /start и запустите проверку ещё раз — здесь появится ваш ID.');
});

await step('kie.ai', async () => {
  const c = await credits();
  ok(`баланс ${c} кредитов ≈ $${(c * USD_PER_CREDIT).toFixed(2)}`);
});

await step('Cloudflare R2', async () => {
  const key = `check/${Date.now()}.txt`;
  const text = `reel-swap-bot check ${new Date().toISOString()}`;
  const link = await r2.putObject(key, Buffer.from(text), 'text/plain');
  ok(`загружено: ${config.r2.bucket}/${r2.fullKey(key)}`);
  const res = await fetch(link); // без ключей — как kie.ai
  const back = await res.text();
  if (!res.ok || back !== text) throw new Error(`подписанная ссылка не открылась: HTTP ${res.status}`);
  ok(`подписанная ссылка открывается без ключей (${link.length} символов)`);
  await r2.deleteObject(key);
  ok('тестовый файл удалён');
});

await step('yt-dlp и ffmpeg', async () => {
  const y = await findYtdlp();
  if (!y) throw new Error('yt-dlp не найден: npm run fetch-yt-dlp');
  ok(`yt-dlp ${y.version}`);
  if (!fs.existsSync(ffmpegPath)) throw new Error('ffmpeg-static не установлен: npm install');
  if (!fs.existsSync(ffprobe.path)) throw new Error('ffprobe-static не установлен: npm install');
  ok('ffmpeg и ffprobe на месте');
});
