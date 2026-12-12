// Цены моделей для конкретного видео и рекомендация, какую выбрать.
import { MODELS, estimate, outputSeconds } from '../../kie/seedance.js';
import { tr } from '../../core/i18n.js';

/** Варианты меню: цена, доступность и почему недоступно. */
export function options(duration) {
  return Object.entries(MODELS).filter(([, m]) => !m.retired).map(([key, m]) => {
    const available = duration <= m.maxSeconds + 0.5;
    return {
      key, title: m.title, usd: estimate(key, duration), edit: m.edit,
      billable: duration + outputSeconds(key, duration),
      available, reason: available ? '' : tr({ ru: `видео длиннее ${m.maxSeconds} с`, en: `video is longer than ${m.maxSeconds} s` }),
    };
  });
}

/**
 * Рекомендация по ТЗ:
 *  - сложная сцена или много движения → 2.5;
 *  - остальное → 2.5 Flash (2.0 Fast убран 2026-11-29 — см. src/kie/seedance.js).
 */
export function recommend(analysis, swapsCount) {
  const complex = analysis.motion_level === 'high' || analysis.scene_complexity === 'high';
  if (complex) return { key: 'pro', why: tr({ ru: 'сложная сцена или много движения', en: 'a complex scene or lots of motion' }) };
  if (swapsCount >= 2) return { key: 'flash', why: tr({ ru: `замен несколько (${swapsCount}), сцена не слишком сложная`, en: `several swaps (${swapsCount}), the scene is not too complex` }) };
  return { key: 'flash', why: tr({ ru: 'сцена не слишком сложная', en: 'the scene is not too complex' }) };
}
