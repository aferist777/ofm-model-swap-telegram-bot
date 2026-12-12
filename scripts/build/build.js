// Сборка программы в один файл (план, раздел 12, этап 3) — Node SEA, официальный способ Node «один исполняемый файл».
//   npm run build            — Windows и Linux
//   npm run build -- win     — только Windows
//   npm run build -- linux   — только Linux
// Шаги: esbuild собирает src/bot/index.js в один файл (CommonJS, сжатый) → node --experimental-sea-config делает
// blob → postject вшивает его в копию Node (Windows — этот node.exe; Linux — Node той же версии с nodejs.org, сверка
// SHA-256 по SHASUMS256.txt) → рядом vendor/: ffmpeg, ffprobe, yt-dlp (внутри exe их не запустить) → архив: Windows —
// zip, Linux — tar.gz с правами на запуск.
// Результат — dist/: reels-bot-<версия>-win-x64/ (+ .zip) и reels-bot-<версия>-linux-x64/ (+ .tar.gz). Обновление у
// пользователя — заменить только reels-bot(.exe): vendor/, data/ и bot.env рядом остаются.
// Скачанное (Node и ffmpeg для Linux) — в tmp/build-cache/; второй раз не качается. Linux-сборку на Windows не
// запустить (нет WSL) — её проверяют на сервере: ./reels-bot --check.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const { inject } = require('postject');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = 'reels-bot';
// Страница проекта на GitHub (открытый код, владелец 2026-12-12) — package.json → homepage; в инструкциях — ссылки на
// releases. Не задана — заглушка, сборка предупреждает.
const REPO = String(PKG.homepage || '').replace(/\/+$/, '') || 'https://github.com/<владелец>/<репозиторий>';
if (!PKG.homepage) console.warn('[build] package.json: нет homepage (страница проекта на GitHub) — в инструкциях заглушка');
const NODE_VERSION = process.versions.node; // Linux-основа — та же версия Node, что делает blob
const FFMPEG_RELEASE = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'ffmpeg-static', 'package.json'), 'utf8'))['ffmpeg-static']['binary-release-tag'];
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const DIST = path.join(ROOT, 'dist');
const WORK = path.join(DIST, 'build');
const CACHE = path.join(ROOT, 'tmp', 'build-cache');
const SYS_TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

const want = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const targets = want.length ? want : ['win', 'linux'];
for (const t of targets) if (!['win', 'linux'].includes(t)) throw new Error(`Неизвестная цель: ${t} (win, linux)`);
if (targets.includes('win') && process.platform !== 'win32') throw new Error('Windows-сборка — с Windows (основа — этот node.exe)');

const log = (s) => console.log(`[build] ${s}`);
const mb = (f) => `${(fs.statSync(f).size / 1048576).toFixed(1)} МБ`;
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function download(url, dest) {
  log(`скачиваю ${url}`);
  const res = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok) throw new Error(`${url} ответил ${res.status}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(`${dest}.part`));
  fs.renameSync(`${dest}.part`, dest);
}

// ── 1. код в один файл и blob ─────────────────────────────────────────────
/** entry — точка входа. */
async function makeBlob(entry = path.join(ROOT, 'src', 'bot', 'index.js')) {
  const work = WORK;
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const bundle = path.join(work, 'bot.cjs');
  await esbuild.build({
    entryPoints: [entry],
    bundle: true, platform: 'node', format: 'cjs', target: `node${NODE_VERSION.split('.')[0]}`, outfile: bundle,
    minify: true, legalComments: 'none', logLevel: 'warning',
    // Имена классов сохранить: node-fetch (Telegram-запросы grammy) узнаёт AbortSignal по имени класса — без этого
    // каждый запрос падает как «Network request failed» (2026-12-05).
    keepNames: true,
    // в exe исходника нет — src/core/config.js берёт папку exe; у основного бота — свой режим настроек
    define: { 'import.meta.url': 'undefined' },
    banner: { js: 'process.noDeprecation = true;' }, // предупреждения Node о зависимостях пользователю ни к чему
  });
  log(`код в один файл: ${mb(bundle)}`);
  const cfg = path.join(work, 'sea-config.json');
  const blob = path.join(work, 'sea-prep.blob');
  fs.writeFileSync(cfg, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false }));
  execFileSync(process.execPath, ['--experimental-sea-config', cfg], { stdio: 'inherit' });
  return fs.readFileSync(blob);
}

async function makeExe(base, out, blob) {
  fs.copyFileSync(base, out);
  await inject(out, 'NODE_SEA_BLOB', blob, { sentinelFuse: FUSE });
  log(`${path.relative(ROOT, out)}: ${mb(out)}`);
}

// ── 2. Linux: Node и ffmpeg с проверкой ───────────────────────────────────
async function linuxNode() {
  const dir = `node-v${NODE_VERSION}-linux-x64`;
  const out = path.join(CACHE, `${dir}-node`);
  if (fs.existsSync(out)) return out;
  const tgz = path.join(CACHE, `${dir}.tar.gz`);
  if (!fs.existsSync(tgz)) await download(`https://nodejs.org/dist/v${NODE_VERSION}/${dir}.tar.gz`, tgz);
  const sums = await (await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt`, { signal: AbortSignal.timeout(60_000) })).text();
  const want256 = sums.split('\n').find((l) => l.trim().endsWith(`${dir}.tar.gz`))?.split(/\s+/)[0];
  const got = sha256(tgz);
  if (!want256 || want256 !== got) { fs.rmSync(tgz, { force: true }); throw new Error(`${dir}.tar.gz: SHA-256 не совпал с nodejs.org`); }
  const x = path.join(CACHE, `${dir}-x`);
  fs.rmSync(x, { recursive: true, force: true });
  fs.mkdirSync(x, { recursive: true });
  execFileSync(SYS_TAR, ['-xzf', tgz, '-C', x, `${dir}/bin/node`], { stdio: 'inherit' });
  fs.renameSync(path.join(x, dir, 'bin', 'node'), out);
  fs.rmSync(x, { recursive: true, force: true });
  log(`Node ${NODE_VERSION} для Linux: SHA-256 сверен`);
  return out;
}

async function linuxFfmpeg() {
  const out = path.join(CACHE, `ffmpeg-${FFMPEG_RELEASE}-linux-x64`);
  const sumFile = `${out}.sha256`;
  if (!fs.existsSync(out)) {
    const gz = `${out}.gz`;
    await download(`https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE}/ffmpeg-linux-x64.gz`, gz);
    await pipeline(fs.createReadStream(gz), zlib.createGunzip(), fs.createWriteStream(out));
    fs.rmSync(gz, { force: true });
  }
  // У релизов ffmpeg-static нет сумм: запоминаем сумму первого скачивания и дальше сверяем с ней.
  const got = sha256(out);
  if (fs.existsSync(sumFile) && fs.readFileSync(sumFile, 'utf8').trim() !== got) throw new Error('ffmpeg для Linux изменился с прошлой сборки — проверьте tmp/build-cache');
  fs.writeFileSync(sumFile, got);
  log(`ffmpeg ${FFMPEG_RELEASE} для Linux: SHA-256 ${got.slice(0, 16)}…`);
  return out;
}

function ytdlp(platform, file) {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'fetch-yt-dlp.js'), platform], { stdio: 'inherit' });
  return path.join(ROOT, 'vendor', 'yt-dlp', file);
}

// ── 3. архивы ─────────────────────────────────────────────────────────────
/** tar.gz с правами: исполняемые — 0755, остальное — 0644 (tar на Windows прав не знает). */
async function tarGz(srcDir, outFile, isExec) {
  const entries = [];
  const walk = (dir, rel) => {
    entries.push({ rel: `${rel}/`, dir: true });
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, `${rel}/${e.name}`); else entries.push({ rel: `${rel}/${e.name}`, file: p });
    }
  };
  walk(srcDir, path.basename(srcDir));
  const header = (name, size, mode, type) => {
    const h = Buffer.alloc(512);
    let n = name;
    let prefix = '';
    if (Buffer.byteLength(n) > 100) { const i = n.lastIndexOf('/', n.length - 2); prefix = n.slice(0, i); n = n.slice(i + 1); }
    h.write(n, 0, 100);
    h.write(`${mode.toString(8).padStart(7, '0')}\0`, 100);
    h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    h.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0', 257); h.write('00', 263);
    h.write(prefix, 345, 155);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return h;
  };
  async function* stream() {
    for (const e of entries) {
      if (e.dir) { yield header(e.rel, 0, 0o755, '5'); continue; }
      const size = fs.statSync(e.file).size;
      yield header(e.rel, size, isExec(e.rel) ? 0o755 : 0o644, '0');
      for await (const c of fs.createReadStream(e.file)) yield c;
      if (size % 512) yield Buffer.alloc(512 - (size % 512));
    }
    yield Buffer.alloc(1024);
  }
  await pipeline(Readable.from(stream()), zlib.createGzip({ level: 9 }), fs.createWriteStream(outFile));
  log(`${path.relative(ROOT, outFile)}: ${mb(outFile)}`);
}

/**
 * Текст из docs/release/ в папку сборки (dest) — с версией и именем папки; для Windows README — переводы строк CRLF и
 * BOM (Блокнот). AI-SETUP.md — файл для нейросети (этап 5), как есть.
 */
function readme(src, dir, crlf, dest = 'README.txt') {
  let text = fs.readFileSync(path.join(ROOT, 'docs', 'release', src), 'utf8')
    .replaceAll('{{VERSION}}', PKG.version || '0.0.0').replaceAll('{{DIR}}', path.basename(dir)).replaceAll('{{REPO}}', REPO).split('\r\n').join('\n');
  if (crlf) text = String.fromCharCode(0xFEFF) + text.split('\n').join('\r\n'); // BOM: старый Блокнот иначе не узнаёт UTF-8
  fs.writeFileSync(path.join(dir, dest), text);
}

function zip(srcDir, outFile) {
  fs.rmSync(outFile, { force: true });
  execFileSync(SYS_TAR, ['-a', '-cf', outFile, '-C', path.dirname(srcDir), path.basename(srcDir)], { stdio: 'inherit' });
  log(`${path.relative(ROOT, outFile)}: ${mb(outFile)}`);
}

// ── сборка ────────────────────────────────────────────────────────────────
const blob = targets.some((t) => t === 'win' || t === 'linux') ? await makeBlob() : null;
const ver = PKG.version || '0.0.0';
fs.mkdirSync(CACHE, { recursive: true });

if (targets.includes('win')) {
  const dir = path.join(DIST, `${NAME}-${ver}-win-x64`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'vendor', 'yt-dlp'), { recursive: true });
  await makeExe(process.execPath, path.join(dir, `${NAME}.exe`), blob);
  fs.copyFileSync(path.join(ROOT, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'), path.join(dir, 'vendor', 'ffmpeg.exe'));
  fs.copyFileSync(path.join(ROOT, 'node_modules', 'ffprobe-static', 'bin', 'win32', 'x64', 'ffprobe.exe'), path.join(dir, 'vendor', 'ffprobe.exe'));
  fs.copyFileSync(ytdlp('win32', 'yt-dlp.exe'), path.join(dir, 'vendor', 'yt-dlp', 'yt-dlp.exe'));
  readme('README-win.txt', dir, true);
  readme('AI-SETUP.md', dir, false, 'AI-SETUP.md');
  zip(dir, `${dir}.zip`);
}

if (targets.includes('linux')) {
  const dir = path.join(DIST, `${NAME}-${ver}-linux-x64`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'vendor', 'yt-dlp'), { recursive: true });
  await makeExe(await linuxNode(), path.join(dir, NAME), blob);
  fs.copyFileSync(await linuxFfmpeg(), path.join(dir, 'vendor', 'ffmpeg'));
  fs.copyFileSync(path.join(ROOT, 'node_modules', 'ffprobe-static', 'bin', 'linux', 'x64', 'ffprobe'), path.join(dir, 'vendor', 'ffprobe'));
  fs.copyFileSync(ytdlp('linux', 'yt-dlp_linux'), path.join(dir, 'vendor', 'yt-dlp', 'yt-dlp_linux'));
  readme('README-linux.txt', dir, false);
  readme('AI-SETUP.md', dir, false, 'AI-SETUP.md');
  const exec = new Set([`${path.basename(dir)}/${NAME}`, `${path.basename(dir)}/vendor/ffmpeg`, `${path.basename(dir)}/vendor/ffprobe`, `${path.basename(dir)}/vendor/yt-dlp/yt-dlp_linux`]);
  await tarGz(dir, `${dir}.tar.gz`, (rel) => exec.has(rel));
}

log('готово');
