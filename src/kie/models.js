// Реестр моделей агентов (анализ видео, описания, промпты): id, названия, цены kie.ai и адреса.
// Порядок лесенок и правила перехода между моделями — src/core/ladders.js.
//
// «google:<модель>» — официальный Google Gemini API (src/google/gemini.js, бесплатный тариф): все смотрят видео.
// Остальные — kie.ai (платно). На kie.ai видео смотрят только Gemini (по ссылке, через общий приём файлов kie.ai);
// GPT-6 Sol видео не смотрит, но фото принимает напрямую (base64) — запас для текстовых задач.

// Лесенка Google — порядок владельца (2026-11-26): сначала обе Flash Lite (по 500 запросов в день на бесплатном
// тарифе, у остальных — по 20), затем остальные.
export const GOOGLE_LADDER = [
  'google:gemini-3.5-flash-lite', 'google:gemini-3.1-flash-lite', 'google:gemini-4-hydrogen',
  'google:gemini-3.8-flash', 'google:gemini-3.6-flash', 'google:gemini-3-flash-preview',
];
// После лимита у первой модели пробуем вторую: у каждой Flash Lite свой дневной лимит (решение владельца 2026-11-26).
export const GOOGLE_LIMIT_SKIP_OK = new Set(['google:gemini-3.5-flash-lite']);

// Цены kie.ai, $ за 1 млн токенов (kie.ai/pricing, 2026-11-26). Порядок лесенки — по сумме вход + выход.
export const KIE_MODELS = {
  'gemini-3-8-flash': { title: 'Gemini 3.8 Flash', video: true, in: 0.225, out: 1.125 },
  'gemini-4-hydrogen': { title: 'Gemini 4 Hydrogen', video: true, in: 0.60, out: 3.00 },
  'gemini-3.1-pro': { title: 'Gemini 3.1 Pro', video: true, in: 0.50, out: 3.50 },
  'gemini-4-argon': { title: 'Gemini 4 Argon', video: true, in: 0.80, out: 4.00 },
  'gemini-4-carbon': { title: 'Gemini 4 Carbon', video: true, in: 0.80, out: 4.00 },
  'gemini-4-neon': { title: 'Gemini 4 Neon', video: true, in: 1.20, out: 6.00 },
  'gpt-6-sol': { title: 'GPT-6 Sol', video: false, in: 0.60, out: 3.00 },
};
const byPrice = (ids) => [...ids].sort((a, b) => (KIE_MODELS[a].in + KIE_MODELS[a].out) - (KIE_MODELS[b].in + KIE_MODELS[b].out));
const kieIds = Object.keys(KIE_MODELS);
// Решение владельца 2026-11-26: сначала модели, которые смотрят видео, дальше — по цене.
export const KIE_VIDEO_LADDER = byPrice(kieIds.filter((m) => KIE_MODELS[m].video));
export const KIE_TEXT_LADDER = [...KIE_VIDEO_LADDER, ...byPrice(kieIds.filter((m) => !KIE_MODELS[m].video))];

const GOOGLE_TITLES = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite', 'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen', 'gemini-3.8-flash': 'Gemini 3.8 Flash', 'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-3-flash-preview': 'Gemini 3 Flash',
};

// «claude:<модель>» — Anthropic API (src/claude/client.js, платно): только тексты, видео не смотрит.
// Решение владельца 2026-11-28: тексты — сначала Claude Sonnet 5.5 (Gemini и kie.ai очень медленные).
export const CLAUDE_LADDER = ['claude:claude-sonnet-5-5'];
const CLAUDE_TITLES = { 'claude-sonnet-5-5': 'Claude Sonnet 5.5' };
export const isClaude = (id) => String(id).startsWith('claude:');
export const claudeModel = (id) => String(id).slice('claude:'.length);

export const isGoogle = (id) => String(id).startsWith('google:');
export const googleModel = (id) => String(id).slice('google:'.length);

/** GPT-модели идут через Responses API (/codex/v1/responses), Gemini — через OpenAI-совместимый чат. */
export const isResponsesModel = (id) => /^gpt-/.test(String(id));

/** Gemini на kie.ai (у них общий приём файлов). */
export const isKieGemini = (id) => !isGoogle(id) && !isClaude(id) && /^gemini-/.test(String(id));

export const titleOf = (id) => (isClaude(id) ? `${CLAUDE_TITLES[claudeModel(id)] || claudeModel(id)} (Anthropic)`
  : isGoogle(id) ? `${GOOGLE_TITLES[googleModel(id)] || googleModel(id)} (Google)` : `${KIE_MODELS[id]?.title || id} (kie.ai)`);
export const shortTitle = (id) => (isClaude(id) ? CLAUDE_TITLES[claudeModel(id)] || claudeModel(id)
  : (isGoogle(id) ? GOOGLE_TITLES[googleModel(id)] || googleModel(id) : KIE_MODELS[id]?.title || id).replace(/^Gemini /, ''));

// У Gemini 3.1 Pro адрес без «-openai» и с точкой — остальные по общему правилу.
const GEMINI_PATHS = { 'gemini-3.1-pro': '/gemini-3.1-pro/v1/chat/completions' };
export const geminiPath = (id) => GEMINI_PATHS[id] || `/${id}-openai/v1/chat/completions`;
