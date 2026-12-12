// Один запрос «текст + картинки → JSON» к любой модели лесенки 'text': Claude (Anthropic API), Google Gemini API
// напрямую или kie.ai (Gemini через OpenAI-совместимый чат, GPT через Responses API). Нужен, чтобы описания и промпты
// не вставали, когда одна из моделей медленная, исчерпана или перегружена.
// Видео сюда не ходит: анализ рилса — только модели, которые смотрят само видео (src/kie/gemini.js analyzeVideo).
import { chat } from './gemini.js';
import { respond, textPart, imagePart, imageAsDataUrl } from './responses.js';
import { isGoogle, googleModel, isResponsesModel, isClaude } from './models.js';
import { generate, imagePartFromUrl } from '../google/gemini.js';
import * as claude from '../claude/client.js';

/** Картинки для разных провайдеров готовятся лениво и один раз на всю лесенку. */
export function imageSet(urls) {
  const list = [].concat(urls || []);
  let google; let data; let anthropic;
  return {
    urls: list,
    google: () => (google ||= Promise.all(list.map(imagePartFromUrl))),
    dataUrls: () => (data ||= Promise.all(list.map(imageAsDataUrl))),
    claude: () => (anthropic ||= Promise.all(list.map(claude.imageBlock))),
  };
}

/**
 * @param model   id из лесенки: «claude:…», «google:…», «gpt-…» или чат-модель kie.ai
 * @param schema  { name, schema } — строгий JSON-ответ
 * @param thinking low | medium | high
 * @returns { content, usd, ms }
 */
export async function askModel(model, { system, text, images, schema, thinking = 'high' }) {
  const imgs = images || imageSet([]);
  if (isClaude(model)) {
    const r = await claude.ask({ system, text, images: await imgs.claude(), schema: schema.schema, thinking });
    return { content: r.content, usd: r.usd, ms: r.ms };
  }
  if (isGoogle(model)) {
    const r = await generate(googleModel(model), { system, text, images: await imgs.google(), schema: schema.schema, thinking });
    return { content: r.content, usd: 0, ms: r.ms };
  }
  if (isResponsesModel(model)) {
    const r = await respond(model, [textPart(`${system}\n\n---\n\n${text}`), ...(await imgs.dataUrls()).map(imagePart)], { schema, effort: thinking });
    return { content: r.content, usd: r.usd || 0, ms: r.ms };
  }
  const content = [{ type: 'text', text }, ...imgs.urls.map((url) => ({ type: 'image_url', image_url: { url } }))];
  const r = await chat(model, [{ role: 'system', content: system }, { role: 'user', content }], { schema, reasoning: thinking, retries: 1 });
  return { content: r.content, usd: r.usd || 0, ms: r.ms };
}
