// Агент-аналитик: смотрит само видео (со звуком) и описывает его. Модели — лесенка 'video' (src/core/ladders.js):
// только те, что смотрят видео. Плюс чат с Gemini на kie.ai (OpenAI-совместимый, потоком) для остальных агентов.
import { kieStream, USD_PER_CREDIT } from './client.js';
import { geminiPath, isGoogle, googleModel } from './models.js';
import { run } from '../core/ladders.js';
import { generateWithVideo } from '../google/gemini.js';
import { config } from '../core/config.js';
import { tr, lang } from '../core/i18n.js';

// kie.ai отвечает 500 на часть запросов с видео, если их несколько одновременно (замер 2026-11-25:
// 11 из 12 параллельных упали, те же запросы по одному прошли). Поэтому запросы к Gemini идут по одному,
// а на 5xx и обрывы — повторы с паузой (по умолчанию до двух; в лесенке — один, дальше следующая модель).
const RETRY_PAUSES = [3000, 10000];
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

/** Один запрос к Gemini (OpenAI-совместимый чат, потоком). Возвращает текст ответа, расход и время. */
export function chat(model, messages, { schema, reasoning = 'high', timeout = 5 * 60 * 1000, retries = 2 } = {}) {
  return serial(() => chatNow(model, messages, { schema, reasoning, timeout, retries }));
}

async function chatNow(model, messages, { schema, reasoning, timeout, retries }) {
  const started = Date.now();
  const body = { messages, reasoning_effort: reasoning };
  if (schema) body.response_format = { type: 'json_schema', json_schema: { name: schema.name, strict: true, schema: schema.schema } };
  let j;
  for (let attempt = 0; ; attempt++) {
    try { j = await kieStream(geminiPath(model), body, { timeout }); break; }
    catch (e) {
      // 5xx от kie.ai или обрыв соединения. Таймаут не повторяем.
      const retryable = Number(e.code) >= 500 || /fetch failed|ECONNRESET|socket|EPIPE/i.test(`${e.message} ${e.cause?.code || ''}`);
      if (!retryable || attempt >= Math.min(retries, RETRY_PAUSES.length)) throw e;
      await new Promise((r) => setTimeout(r, RETRY_PAUSES[attempt]));
    }
  }
  const content = j.choices?.[0]?.message?.content ?? '';
  const credits = Number(j.credits_consumed || 0);
  return { model, content, usage: j.usage || {}, credits, usd: credits * USD_PER_CREDIT, ms: Date.now() - started };
}

// ── агент-аналитик ─────────────────────────────────────────────────────────

const str = { type: 'string' };
const level = { type: 'string', enum: ['low', 'medium', 'high'] };

export const ANALYSIS_SCHEMA = {
  name: 'reel_analysis',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      video_ok: { type: 'boolean' },
      summary_short: str,
      description_full: str,
      characters: {
        type: 'array',
        minItems: 1,
        maxItems: 3,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'integer' }, label: str, appearance: str, position: str, screen_time: str, actions: str,
            label_en: str, appearance_en: str, outfit_en: str, build_en: str, position_en: str,
          },
          required: ['id', 'label', 'appearance', 'position', 'screen_time', 'actions', 'label_en', 'appearance_en', 'outfit_en', 'build_en', 'position_en'],
        },
      },
      motion_level: level,
      scene_complexity: level,
      camera: str,
      audio: str,
      // Техническая часть на английском — из неё промптер собирает промпт для Seedance.
      scene: {
        type: 'object',
        additionalProperties: false,
        properties: { format_en: str, viewpoint_en: str, frame_layout_en: str, location_en: str, lighting_en: str, on_screen_text_en: str },
        required: ['format_en', 'viewpoint_en', 'frame_layout_en', 'location_en', 'lighting_en', 'on_screen_text_en'],
      },
      timeline: {
        type: 'array',
        items: { type: 'object', additionalProperties: false, properties: { t: str, action_en: str }, required: ['t', 'action_en'] },
      },
    },
    required: ['video_ok', 'summary_short', 'description_full', 'characters', 'motion_level', 'scene_complexity', 'camera', 'audio', 'scene', 'timeline'],
  },
};

export const ANALYSIS_PROMPT = `Ты — видеоаналитик. Посмотри видео целиком, со звуком, и опиши его для последующей замены персонажей нейросетью Seedance.

Ответь строго по JSON-схеме, всё на русском:
- video_ok: true, только если ты действительно видишь содержимое видео. Если файл не открылся или не загрузился — false, а остальные поля заполни словом «нет» и одним персонажем-заглушкой. Ничего не выдумывай.
- summary_short: 2–3 предложения — что происходит в видео, для пользователя в Telegram.
- description_full: подробное хронологическое описание с таймкодами (0:00–0:03 …): место и обстановка, свет, ракурс и движение камеры, монтажные склейки, что делает каждый персонаж, жесты, мимика, взаимодействия, предметы в руках, текст на экране, звук и речь. Пиши так, чтобы по описанию можно было восстановить видео. Не меньше 250 слов.
- characters: главные персонажи, от 1 до 3, по убыванию важности. Если в кадре один человек (или одно существо) — только он. Массовку и фон не включай.
  - id: 1, 2, 3.
  - label: до 5 слов, по которым персонажа легко отличить от остальных (например, «девушка в красном худи»).
  - appearance: пол, примерный возраст, телосложение, причёска, одежда, обувь, аксессуары.
  - position: где находится в кадре и как перемещается.
  - screen_time: когда появляется в кадре (таймкоды).
  - actions: что делает от начала до конца.
- motion_level: low — почти статично (говорит в камеру, мало жестов); medium — обычное движение (ходьба, жесты, повороты); high — быстрое или сложное движение (танец, бег, драка, спорт, быстрая камера).
- scene_complexity: low — один персонаж, простой фон, нет перекрытий; medium — 2 персонажа или заметное движение камеры; high — 3+ персонажа, перекрытия, взаимодействие телами, частые склейки, сложный свет.
- camera: как снято (статично, с рук, панорамы, зум, склейки).
- audio: что слышно (речь и о чём, музыка, звуки).

Для каждого персонажа дополнительно, НА АНГЛИЙСКОМ (это пойдёт в промпт видеомодели):
  - label_en: короткая метка по одежде и месту в кадре («the woman in the printed blouse, standing left»).
  - appearance_en: внешность — пол, возраст, лицо, волосы, кожа.
  - outfit_en: одежда, обувь и аксессуары с головы до ног — цвета, ткань, крой, принты.
  - build_en: телосложение и пропорции (рост, плечи, талия, бёдра, полнота).
  - position_en: где в кадре (по зонам) и как перемещается.

scene — техническое описание НА АНГЛИЙСКОМ, конкретно, как для съёмочной группы:
  - format_en: длительность, вертикаль/горизонталь, одна сцена или склейки (с таймкодами склеек), стиль съёмки (телефон с рук, фронтальная камера, камера наблюдения, экшн-камера…), качество картинки, скорость (реальная/замедленная).
  - viewpoint_en: где находится камера (высота, угол, расстояние), как закреплена и как движется; что видно в кадре и с какой стороны.
  - frame_layout_en: раскладка кадра по зонам — что занимает верх, низ, лево, право, центр (с примерными долями: «top 20%», «left third»), где стоит каждый персонаж и в каком ракурсе (анфас, профиль, спиной), до какого места виден (в полный рост, по пояс).
  - location_en: место, фон, предметы, другие люди на фоне.
  - lighting_en: свет — время суток, источники, направление, тени, цвет.
  - on_screen_text_en: надписи на экране дословно и где они, или «none».

timeline — ПОСЕКУНДНО, на английском, от 0:00 до конца видео без пропусков: t = «0:00–0:01», «0:01–0:02»…; action_en — что делает каждый персонаж (по label_en): руки, голова, взгляд, мимика, корпус, ноги, перемещение; что делает камера; что меняется в кадре. Конкретные движения, без оценок.`;

// Бот на английском: пользователь видит описание, метки и пр. — просим писать их по-английски (русский путь — без изменений).
const EN_OUTPUT = '\n\nOUTPUT LANGUAGE OVERRIDE: the user reads English. Every field that the instructions above ask to write in Russian '
  + '(summary_short, description_full, label, appearance, position, screen_time, actions, camera, audio) must be written in English instead. '
  + 'The *_en fields and scene/timeline stay in English as before.';
/** Системный промпт анализа на языке места: русский — как есть, английский — с указанием писать поля для пользователя по-английски. */
export const analysisPrompt = () => (lang() === 'en' ? ANALYSIS_PROMPT + EN_OUTPUT : ANALYSIS_PROMPT);

/** Разбирает и проверяет ответ: JSON, модель видела видео, есть персонажи. Иначе — ошибка (→ следующая модель). */
function parseAnalysis(model, content) {
  let a;
  try { a = JSON.parse(content); } catch { throw new Error(tr({ ru: `ответ не JSON: ${String(content).slice(0, 160)}`, en: `the response is not JSON: ${String(content).slice(0, 160)}` })); }
  // «failed to open» — по этому тексту лесенка (src/core/ladders.js) узнаёт, что видео не открылось.
  if (a.video_ok === false) throw new Error(tr({ ru: 'модель не смогла открыть видео', en: 'the model failed to open the video' }));
  if (!Array.isArray(a.timeline) || a.timeline.length < 2) throw new Error(tr({ ru: 'нет посекундной раскладки', en: 'no second-by-second breakdown' }));
  if (!Array.isArray(a.characters) || !a.characters.length) throw new Error(tr({ ru: 'в ответе нет персонажей', en: 'no characters in the response' }));
  return a;
}

async function analyzeWithGemini(model, videoUrl) {
  const r = await chat(model, [
    { role: 'system', content: analysisPrompt() },
    { role: 'user', content: [{ type: 'text', text: 'Проанализируй это видео.' }, { type: 'image_url', image_url: { url: videoUrl } }] },
  ], { schema: ANALYSIS_SCHEMA, reasoning: 'high', retries: 1 });
  return { ...r, analysis: parseAnalysis(model, r.content) };
}

async function analyzeWithGoogle(model, file) {
  if (!config.googleKey) throw new Error(tr({ ru: 'не задан GOOGLE_API_KEY', en: 'GOOGLE_API_KEY is not set' }));
  const r = await generateWithVideo(model, { system: analysisPrompt(), text: 'Проанализируй это видео.', videoFile: file, schema: ANALYSIS_SCHEMA.schema });
  return { ...r, usd: 0, analysis: parseAnalysis(model, r.content) }; // бесплатный тариф Google — $0
}

/**
 * Анализ видео по лесенке 'video': каждая модель смотрит само видео — модели kie.ai по ссылке,
 * «google:…» — локальный файл уходит в Google Gemini API.
 * @param reel { videoUrl, file }
 * @returns { analysis, model, title, usd, ms, failed }
 */
export function analyzeVideo(reel, { onFallback } = {}) {
  return run('video', (m) => (isGoogle(m) ? analyzeWithGoogle(googleModel(m), reel.file) : analyzeWithGemini(m, reel.videoUrl)),
    { onFallback, what: tr({ ru: 'анализ видео', en: 'video analysis' }) });
}
