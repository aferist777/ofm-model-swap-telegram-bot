// Выпуск на GitHub (открытый код, владелец 2026-12-12): архивы из dist/ (Windows .zip, Linux .tar.gz) — в Releases
// репозитория из package.json → homepage, тег v<версия>. Нужен GitHub CLI (gh), вход — gh auth login.
// Перед выпуском: поднять version в package.json → npm run build → npm run exe-check → залить код (npm run export).
//   npm run release            — выпустить
//   npm run release -- --dry   — только показать, что будет выпущено
//   npm run release -- --edit  — обновить описание уже выпущенной версии
// Release on GitHub: uploads dist/ archives to the repo from package.json "homepage" with tag v<version> (needs gh).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const ver = PKG.version;
const repo = /github\.com\/([^/]+\/[^/#?]+)/.exec(String(PKG.homepage || ''))?.[1]?.replace(/\.git$/, '');
if (!repo) throw new Error('package.json: homepage — страница проекта на GitHub (https://github.com/<владелец>/<репозиторий>)');
const DIST = path.join(ROOT, 'dist');
const assets = [`reels-bot-${ver}-win-x64.zip`, `reels-bot-${ver}-linux-x64.tar.gz`].map((f) => path.join(DIST, f));
for (const f of assets) if (!fs.existsSync(f)) throw new Error(`Нет ${path.relative(ROOT, f)} — сначала npm run build (версия ${ver})`);

const notes = [
  'Self-hosted Telegram bot for AI character swap in Instagram Reels: your own AI character replaces the person in a reel, keeping the motion and facial expressions (Seedance via kie.ai). Character library, outfits, photo studio, image-to-video, 1080p.',
  '',
  '### Install',
  `- **Windows** — \`reels-bot-${ver}-win-x64.zip\`: unpack, run \`reels-bot.exe\`, paste your bot token from \`@BotFather\`.`,
  `- **Linux** — \`reels-bot-${ver}-linux-x64.tar.gz\`: see \`README.txt\` inside the archive.`,
  '- Open your bot in Telegram and tap **Start** — you become the owner. Add the bot as an admin to a group with Topics — it sets itself up and asks for a kie.ai key.',
  '- `AI-SETUP.md` inside the archive is a step-by-step guide for an AI assistant that helps with installation.',
  `- Full guide (Windows, Linux server, updating, troubleshooting): https://github.com/${repo}#installation`,
  '',
  '### Установка',
  `- **Windows** — \`reels-bot-${ver}-win-x64.zip\`: распакуйте, запустите \`reels-bot.exe\`, вставьте токен бота из \`@BotFather\`.`,
  `- **Linux** — \`reels-bot-${ver}-linux-x64.tar.gz\`: инструкция — \`README.txt\` внутри архива.`,
  '- Откройте своего бота в Telegram и нажмите «Старт» — вы хозяин. Добавьте бота админом в группу с темами — он развернётся сам и попросит ключ kie.ai.',
  '- `AI-SETUP.md` внутри архива — пошаговая инструкция для нейросети, которая поможет с установкой.',
  `- Подробно (Windows, сервер с Linux, обновление, ошибки): https://github.com/${repo}#русский`,
].join('\n');

const args = ['release', 'create', `v${ver}`, ...assets, '--repo', repo, '--title', `v${ver} — self-hosted AI character swap bot for Telegram`, '--notes', notes];
console.log(`[release] ${repo} · v${ver}\n${assets.map((f) => `  ${path.basename(f)} · ${(fs.statSync(f).size / 1048576).toFixed(1)} МБ`).join('\n')}`);
if (process.argv.includes('--dry')) process.exit(0);
// --edit — только обновить название и описание уже выпущенной версии (архивы не трогает).
if (process.argv.includes('--edit')) { execFileSync('gh', ['release', 'edit', `v${ver}`, '--repo', repo, '--title', args[args.indexOf('--title') + 1], '--notes', notes], { stdio: 'inherit' }); process.exit(0); }
execFileSync('gh', args, { stdio: 'inherit' });
console.log(`[release] готово: https://github.com/${repo}/releases/tag/v${ver}`);
