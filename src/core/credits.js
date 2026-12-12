// Кредиты kie.ai для людей (владелец 2026-12-06, этап Д: «балансы и цены — в кредитах»). Внутри бот считает в долларах
// (цены моделей, траты в spend.jsonl), человеку показывает кредиты: 1 кредит = $0.005 (USD_PER_CREDIT, как у kie.ai).
// Деньги не из kie.ai (Claude, Google, Apify) показываются в тех же кредитах по тому же курсу — одна единица везде.
import { lang } from './i18n.js';

export const USD_PER_CREDIT = 0.005;

/** Доллары → кредиты числом: от 20 — целое, меньше — с одним знаком после запятой (1080p стоит 1,5 кредита за секунду). */
export function creditsOf(usd) {
  const n = Number(usd || 0) / USD_PER_CREDIT;
  return Math.abs(n) >= 20 ? Math.round(n) : Math.round(n * 10) / 10;
}

/** «1 806», «8», «1,5» (по-английски «1.5»): разряды — неразрывным пробелом. */
export function creditsNumber(n, l = lang()) {
  const [int, frac] = String(Math.abs(n)).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${n < 0 ? '−' : ''}${grouped}${frac ? `${l === 'en' ? '.' : ','}${frac}` : ''}`;
}

/** Слово после числа: «кредит / кредита / кредитов», дробное — «кредита»; по-английски credit / credits. */
export function creditsWord(n, l = lang()) {
  if (l === 'en') return Math.abs(n) === 1 ? 'credit' : 'credits';
  if (!Number.isInteger(n)) return 'кредита';
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return 'кредитов';
  return b === 1 ? 'кредит' : b >= 2 && b <= 4 ? 'кредита' : 'кредитов';
}

/** Число кредитов со словом: «120 кредитов». n — уже кредиты. */
export const creditsText = (n, l = lang()) => `${creditsNumber(n, l)} ${creditsWord(n, l)}`;

/** Сумма в долларах — кредитами для показа: cred(0.6) → «120 кредитов». */
export const cred = (usd, l = lang()) => creditsText(creditsOf(usd), l);

/** Остаток лимита ключа { left, total } (кредиты): «1 450 из 2 000 кредитов» — по-английски “1 450 of 2 000 credits”. */
export const leftOfText = (limit, l = lang()) => `${creditsNumber(limit.left, l)} ${l === 'en' ? 'of' : 'из'} ${creditsText(limit.total, l)}`;
