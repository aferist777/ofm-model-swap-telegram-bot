// Агент-промптер: собирает подробный промпт для Seedance (образец владельца — src/prompts/seedance.js)
// из структурированного анализа видео и фотороботов новых персонажей из базы.
// Модели — лесенка 'text' (src/core/ladders.js): Claude Sonnet 5.5, Google Gemini API, затем kie.ai — как включено
// в «Настройках»; один запрос к любой из них — askModel (src/kie/llm.js).
import { run } from '../core/ladders.js';
import { askModel, imageSet } from './llm.js';
import { seedanceSystem, seedanceUserText, checkSeedancePrompt } from '../prompts/seedance.js';
import { tr } from '../core/i18n.js';

// Бот на английском: «notes» (предупреждение пользователю) — по-английски (seedanceSystem); русский путь — без изменений.

const SCHEMA = {
  name: 'seedance_prompt',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: { images_ok: { type: 'boolean' }, prompt: { type: 'string' }, notes: { type: 'string' } },
    required: ['images_ok', 'prompt', 'notes'],
  },
};

/** Разбор ответа: JSON, фото видны, промпт собран по шаблону. Иначе — ошибка (→ следующая модель лесенки). */
function parsePrompt(content) {
  let out;
  try { out = JSON.parse(content); } catch { throw new Error(tr({ ru: `ответ не JSON: ${String(content).slice(0, 160)}`, en: `the response is not JSON: ${String(content).slice(0, 160)}` })); }
  // «failed to open» — по этому тексту лесенка (src/core/ladders.js) узнаёт, что картинки не открылись.
  if (out.images_ok === false) throw new Error(tr({ ru: 'модель не смогла открыть фото персонажей', en: 'the model failed to open the character photos' }));
  const prompt = String(out.prompt || '').trim();
  checkSeedancePrompt(prompt);
  return { prompt, notes: out.notes };
}

/**
 * Промпт по лесенке 'text'.
 * @param analysis   ответ аналитика (scene, timeline, characters с *_en)
 * @param swaps      [{ characterId, imageUrls, outfit: 'video'|'mine', identityText, outfitText, name, sheet }] — картинки всех
 *                   замен подряд = @Image1..N (у листов v3 — две на человека: портреты и в рост)
 * @param editMode   true — правка видео (edit), false — пересоздание (reference; с 2026-11-28 у всех моделей)
 * @param duration   длина видео, с
 * @returns { prompt, notes, model, title, usd, ms, failed }
 */
export async function writePrompt({ analysis, swaps, editMode, duration, onFallback }) {
  const text = seedanceUserText({ analysis, swaps, editMode, duration });
  const images = imageSet(swaps.flatMap((s) => s.imageUrls || [s.imageUrl])); // листы персонажей — один раз на всю лесенку
  return run('text', async (model) => {
    const r = await askModel(model, { system: seedanceSystem(), text, images, schema: SCHEMA, thinking: 'high' });
    return { ...parsePrompt(r.content), usd: r.usd, ms: r.ms };
  }, { onFallback, what: tr({ ru: 'промпт', en: 'prompt' }) });
}
