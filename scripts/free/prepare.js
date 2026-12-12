// Подготовка рилса без бота (для проверочных скриптов). Ничего не тратит.
//   npm run prepare-reel -- <ссылка на рилс | путь к файлу>
// Скачивает, проверяет длину (4–30 с), пережимает под Seedance, загружает (src/core/files.js: kie.ai; R2 — только запасной путь, если прописан в .env). Результат — tmp/tests/reels/<id>/reel.json.
import fs from 'node:fs';
import { prepareReel, newId } from '../../src/prepare/index.js';
import { testDir } from '../../src/core/paths.js';

const arg = process.argv[2];
if (!arg) { console.log('Использование: npm run prepare-reel -- <ссылка | файл>'); process.exit(1); }

const steps = { download: 'скачиваю', check: 'проверяю длину', transcode: 'пережимаю', upload: 'загружаю в R2' };
const id = newId();
try {
  const t = Date.now();
  const reel = await prepareReel(/^https?:\/\//i.test(arg) ? { url: arg } : { file: arg }, { id, dir: testDir('reels', id), onStep: (s) => console.log('· ' + steps[s]) });
  console.log(`\nГотово за ${((Date.now() - t) / 1000).toFixed(1)} с`);
  console.log(`  id:       ${reel.id}`);
  if (reel.source.author) console.log(`  автор:    ${reel.source.author}`);
  console.log(`  длина:    ${reel.duration.toFixed(1)} с`);
  console.log(`  кадр:     ${reel.width}×${reel.height} (${reel.width * reel.height} пикселей)`);
  console.log(`  звук:     ${reel.hasAudio ? 'есть' : 'нет'}`);
  console.log(`  файл:     ${reel.r2Key}`);
  console.log(`  размер:   ${(fs.statSync(`${reel.dir}/ref.mp4`).size / 1048576).toFixed(1)} МБ`);
} catch (e) {
  console.error(`\n✗ ${e.message}`);
  process.exitCode = 1;
}
