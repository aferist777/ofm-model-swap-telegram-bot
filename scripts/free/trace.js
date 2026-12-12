// BOT_TRACE=<папка> (владелец 2026-12-06: «страница со всеми сообщениями бота… чтобы видеть, что за чем идёт»): прогон
// проверки записывает по шагам, что делает пользователь (текст, нажатая кнопка) и что отвечает бот (тексты, подписи,
// кнопки, всплывающие уведомления), — <папка>/<скрипт>.json. Раздел шага — заголовок «// ── … ──» над ним в скрипте.
// Без BOT_TRACE ничего не делает.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = process.env.BOT_TRACE || '';

/** Трассировщик для скрипта проверки (его import.meta.url). */
export function tracer(scriptUrl) {
  if (!DIR) return { step() {}, update() {}, call() {}, screen() {}, save() {} };
  const file = fileURLToPath(scriptUrl);
  const name = path.basename(file, '.js');
  const heads = fs.readFileSync(file, 'utf8').split('\n')
    .map((l, i) => [i + 1, (l.match(/^\s*\/\/ ── (.+?) ──/) || [])[1]]).filter(([, h]) => h);
  // Строка вызова в самом скрипте: самый внешний кадр стека в этом файле (шаги вызываются с верхнего уровня).
  const lineHere = () => {
    const lines = String(new Error().stack).split('\n').filter((l) => l.includes(path.basename(file)))
      .map((l) => Number((l.match(/\.js:(\d+):\d+\)?\s*$/) || [])[1])).filter(Boolean);
    return lines.at(-1) || 0;
  };
  const sectionAt = (line) => heads.filter(([n]) => n < line).at(-1)?.[1] || 'Начало';
  const events = [];
  let cur = null;
  const begin = (title, kind = 'step') => {
    const line = lineHere();
    cur = { kind, title, section: sectionAt(line), line, input: [], out: [] };
    events.push(cur);
  };
  const ensure = () => { if (!cur) begin('(до первого шага)', 'misc'); return cur; };
  const kb = (m) => (m?.inline_keyboard || []).map((r) => r.map((b) => ({ t: b.text, d: b.callback_data || null, u: b.url || null, s: b.style || null })));
  const where = (p) => {
    const id = Number(p?.chat_id);
    if (!id) return '';
    if (id > 0) return 'личный чат';
    return p.message_thread_id ? `группа · тема ${p.message_thread_id}` : 'группа · General';
  };
  return {
    step(title) { begin(title); },
    /** Действие пользователя (update из прогона). */
    update(u) {
      const e = ensure();
      if (u.callback_query) e.input.push({ type: 'press', data: u.callback_query.data });
      else if (u.message) {
        const m = u.message;
        e.input.push({ type: 'message', text: m.text || m.caption || null, media: m.photo ? 'фото' : m.video ? 'видео' : m.document ? 'файл' : null,
          where: m.chat?.type === 'private' ? 'личный чат' : m.message_thread_id ? `группа · тема ${m.message_thread_id}` : 'группа · General',
          forwarded: !!(m.forward_origin || m.forward_from_chat), reply: !!m.reply_to_message });
      } else if (u.my_chat_member) e.input.push({ type: 'member', status: u.my_chat_member.new_chat_member?.status });
    },
    /** Запрос бота к Telegram. */
    call(method, p) {
      const texts = [];
      if (p?.text) texts.push(p.text);
      if (p?.caption) texts.push(p.caption);
      for (const m of [].concat(p?.media || [])) if (m?.caption) texts.push(m.caption);
      const keyboard = kb(p?.reply_markup);
      if (method === 'answerCallbackQuery') {
        if (p?.text) ensure().out.push({ method, text: p.text, alert: !!p.show_alert });
        return;
      }
      if (method === 'createForumTopic') { ensure().out.push({ method, text: p.name }); return; }
      if (!texts.length && !keyboard.length) return;
      ensure().out.push({ method, where: where(p), text: texts.join('\n\n— подпись —\n') || null, kb: keyboard, media: /Photo|Video|Document|Animation|MediaGroup|Media$/.test(method) ? method : null });
    },
    /** Экран без Telegram (check-views): название, текст, кнопки. */
    screen(title, v, caption = false) {
      const line = lineHere();
      events.push({ kind: 'screen', title, section: sectionAt(line), line, input: [],
        out: [{ method: caption ? 'caption' : 'screen', text: (caption ? v.caption : v.text) || '', kb: kb(v.kb) }] });
    },
    save() {
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, `${name}.json`), JSON.stringify(events, null, 1));
      console.log(`[trace] ${name}: ${events.length} шагов → ${path.join(DIR, `${name}.json`)}`);
    },
  };
}
