// Код для GitHub (открытый код, владелец 2026-12-12): только то, что в списке ниже, — в dist/github (папка git
// репозитория: .git в ней сохраняется, остальное пересобирается). Ни .env, ни data/, ни внутренних заметок туда не
// попадает. В конце — проверка: ни одного значения из .env и bot.env (ключи, токены, id владельца) в выгрузке.
//   npm run export
// Export for GitHub: copies only the allow-listed files to dist/github (keeps its .git) and checks that no value from
// .env / bot.env ended up there.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'dist', 'github');
const INCLUDE = [
  'src', 'tools', 'docs/release',
  'scripts/run.js', 'scripts/free', 'scripts/build/build.js', 'scripts/build/exe-check.js', 'scripts/build/release.js', 'scripts/build/export.js',
  'package.json', 'package-lock.json', 'README.md', 'LICENSE', '.gitignore', '.env.example',
];

fs.mkdirSync(OUT, { recursive: true });
for (const name of fs.readdirSync(OUT)) if (name !== '.git') fs.rmSync(path.join(OUT, name), { recursive: true, force: true });
for (const rel of INCLUDE) {
  const from = path.join(ROOT, rel);
  if (!fs.existsSync(from)) throw new Error(`Нет ${rel}`);
  fs.cpSync(from, path.join(OUT, rel), { recursive: true });
}

// Проверка: значения из файлов ключей (от 6 знаков) нигде в выгрузке.
const secrets = new Set();
for (const f of [path.join(ROOT, '.env'), path.join(ROOT, 'bot', 'bot.env')]) {
  let vars = {};
  try { vars = parseEnv(fs.readFileSync(f, 'utf8')); } catch { continue; }
  for (const [k, v] of Object.entries(vars)) if (String(v).length >= 6 && !/^(ru|en|reel-swap\/)$/.test(v) && k !== 'R2_PREFIX') secrets.add(String(v));
}
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
  if (e.name === '.git') continue;
  const p = path.join(d, e.name);
  if (e.isDirectory()) walk(p); else files.push(p);
} };
walk(OUT);
const leaks = [];
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  for (const s of secrets) if (text.includes(s)) leaks.push(`${path.relative(OUT, f)}: …${s.slice(-4)}`);
  if (/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/.test(text)) leaks.push(`${path.relative(OUT, f)}: похоже на токен Telegram`);
}
if (leaks.length) {
  console.error(`[export] СТОП: в выгрузке значения из файлов ключей:\n${leaks.join('\n')}`);
  process.exit(1);
}
console.log(`[export] ${path.relative(ROOT, OUT)}: файлов ${files.length}; значений из файлов ключей не найдено (проверено ${secrets.size})`);
