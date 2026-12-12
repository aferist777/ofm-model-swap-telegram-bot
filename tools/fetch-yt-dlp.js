// Кладёт закреплённую ночную сборку yt-dlp в vendor/yt-dlp/.
// Закреплённая версия и SHA-256 из SHA2-256SUMS релиза.
// Копия с верной суммой не трогается. Дальше src/prepare/ytdlp.js сам держит актуальную копию в cache/yt-dlp/.
//   node tools/fetch-yt-dlp.js [win32|linux|darwin]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const REPO = 'yt-dlp/yt-dlp-nightly-builds';
const VERSION = '2026.10.10.233141';
const BUILDS = {
  win32: { file: 'yt-dlp.exe', sha256: 'e7cafc44db8aa433da8dd78303b9157f2c1dd509c4cbfcd8418081b7e1d26a7a' },
  darwin: { file: 'yt-dlp_macos', sha256: 'c8ee97b3f6aa0fb5cbc3f56d772c0d79dc2c5d3d60f3bf0b240d5dd0d461fd25' },
  linux: { file: 'yt-dlp_linux', sha256: '60606cef1a65d70f6639a85b45ebb7acf08dbb81831e134dd93939e23ca2b792' },
};
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'yt-dlp');

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

// Платформа — аргументом (сборка exe под Linux с Windows: node tools/fetch-yt-dlp.js linux), иначе — эта.
const platform = process.argv[2] || process.platform;
const build = BUILDS[platform];
if (!build) throw new Error(`для ${platform} сборка yt-dlp не закреплена`);
const dest = path.join(DIR, build.file);

if (fs.existsSync(dest) && await sha256(dest) === build.sha256) {
  console.log(`[yt-dlp] ${VERSION} уже в vendor/yt-dlp`);
} else {
  const url = `https://github.com/${REPO}/releases/download/${VERSION}/${build.file}`;
  console.log(`[yt-dlp] скачиваю ${build.file} ${VERSION} ...`);
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!res.ok) throw new Error(`${url} ответил ${res.status}`);
  fs.mkdirSync(DIR, { recursive: true });
  const part = dest + '.part';
  const hash = crypto.createHash('sha256');
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } },
    fs.createWriteStream(part),
  );
  const got = hash.digest('hex');
  if (got !== build.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error(`${build.file}: контрольная сумма не совпала (${got})`);
  }
  fs.renameSync(part, dest);
  if (platform !== 'win32') fs.chmodSync(dest, 0o755);
  console.log(`[yt-dlp] ${VERSION} в vendor/yt-dlp`);
}
