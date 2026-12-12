// Модели картинок на kie.ai (редактирование по референсам). У каждой свои имена полей — приводим к одному виду.
import { kie } from './client.js';
import { tr } from '../core/i18n.js';

// Цены 2026-11-25 (kie.ai/pricing): Seedream 5.5 — $0.0315 за 2K (+$0.0072 за каждую входную картинку);
// Nano Banana 2 — $0.06 за 2K; GPT Image 2.6 Flare — по токенам (смотрим creditsConsumed).

// Seedream 5.5 на kie.ai: промпт 4705 знаков прошёл, 5332 — 422 «text length cannot exceed the maximum limit»
// (в документации лимит не указан, вероятно 5000). Держим запас.
export const PROMPT_LIMIT = 4800;
// Nano Banana 2 на kie.ai: по зеркалу документации — до 20 000 знаков; берём 10 000 с запасом.
const NB_PROMPT_LIMIT = 10000;

export const IMAGE_MODELS = {
  seedream: {
    title: 'Seedream 5.5',
    maxPrompt: PROMPT_LIMIT,
    task: ({ prompt, imageUrls, aspect = '16:9' }) => ({
      model: 'seedream/5-5-image-to-image',
      input: { prompt, image_urls: imageUrls, aspect_ratio: aspect, size: '2K', output_format: 'png', background: 'opaque', nsfw_checker: false },
    }),
  },
  nanobanana: {
    title: 'Nano Banana 2',
    maxPrompt: NB_PROMPT_LIMIT,
    task: ({ prompt, imageUrls, aspect = '16:9' }) => ({
      model: 'nano-banana-2',
      input: { prompt, image_input: imageUrls, aspect_ratio: aspect, resolution: '2K', output_format: 'png' },
    }),
  },
  gpt: {
    title: 'GPT Image 2.6',
    task: ({ prompt, imageUrls, aspect = '16:9' }) => ({
      model: 'gpt-image-2-6/flare-image-to-image',
      input: { prompt, input_urls: imageUrls, aspect_ratio: aspect, resolution: '2K', quality: 'high', background: 'opaque', output_format: 'png' },
    }),
  },
};

// Пропорции, которые понимает модель, — для фотосессии берём ближайшую к фото-референсу.
const NB_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
// Seedream 5.5 на kie.ai (документация, 2026-11-29): без 4:5 и 5:4.
export const SEEDREAM_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9'];
export function closestAspect(width, height, list = NB_ASPECTS) {
  const r = width / height;
  return list.reduce((best, a) => {
    const [w, h] = a.split(':').map(Number);
    return Math.abs(Math.log(w / h / r)) < Math.abs(Math.log(best.r / r)) ? { a, r: w / h } : best;
  }, { a: '1:1', r: 1 }).a;
}

/** Создаёт задачу генерации картинки. Возвращает taskId; результат — через seedance.wait (общий recordInfo). */
export async function generateImage(key, args) {
  const m = IMAGE_MODELS[key];
  if (!m) throw new Error(tr({ ru: `Неизвестная модель картинок: ${key}`, en: `Unknown image model: ${key}` }));
  if (m.maxPrompt && args.prompt.length > m.maxPrompt) {
    throw new Error(tr({
      ru: `промпт для ${m.title} слишком длинный (${args.prompt.length} знаков, можно до ${m.maxPrompt}) — сократите описание изменений`,
      en: `the prompt for ${m.title} is too long (${args.prompt.length} characters, up to ${m.maxPrompt} allowed) — shorten the description of the changes`,
    }));
  }
  const j = await kie('POST', '/api/v1/jobs/createTask', m.task(args));
  return j.data.taskId;
}

/**
 * Несколько вариантов промпта, от полного к короткому: если kie (или наша проверка) отвечает, что текст слишком
 * длинный, берётся следующий. Такой отказ бесплатный. Возвращает { taskId, prompt } — какой вариант ушёл.
 */
export async function generateImageFit(key, { prompts, ...args }) {
  for (const [i, prompt] of prompts.entries()) {
    try {
      return { taskId: await generateImage(key, { ...args, prompt }), prompt };
    } catch (e) {
      if (i === prompts.length - 1 || !/text length|слишком длинный|is too long/i.test(e.message)) throw e;
      console.warn(`[images] ${IMAGE_MODELS[key].title}: промпт ${prompt.length} знаков не принят, пробую короче`);
    }
  }
}
