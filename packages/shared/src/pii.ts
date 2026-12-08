/**
 * זיהוי והסתרת מידע אישי רגיש (PII) בתמלול עברי לפני שליחה ל-LLM ולפני שמירה
 * בהתאם לסעיפים 6.4.6 ו-10.3 (תיקון 13 לחוק הגנת הפרטיות).
 */

const CREDIT_CARD_REGEX = /\b(?:\d{4}[-\s]?){3}\d{4}\b/g;
const ISRAELI_IBAN_REGEX = /\bIL\d{2}[-\s]?(?:\d{4}[-\s]?){4}\d{3}\b/gi;
const ISRAELI_PHONE_REGEX = /\b(?:05\d|0[23489])[-\s]?\d{3}[-\s]?\d{4}\b/g;
const NINE_DIGIT_ID_REGEX = /\b\d{9}\b/g;

/** בדיקת ספרת ביקורת של תעודת זהות ישראלית (אלגוריתם Luhn מותאם 9 ספרות) */
export function isValidIsraeliId(digits: string): boolean {
  if (!/^\d{9}$/.test(digits)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const num = Number(digits[i]) * ((i % 2) + 1);
    sum += num > 9 ? num - 9 : num;
  }
  return sum % 10 === 0;
}

export function redactHebrewPII(input: string): string {
  return input
    .replace(CREDIT_CARD_REGEX, '[אשראי הוסתר]')
    .replace(ISRAELI_IBAN_REGEX, '[IBAN הוסתר]')
    .replace(ISRAELI_PHONE_REGEX, '[טלפון הוסתר]')
    .replace(NINE_DIGIT_ID_REGEX, (match) =>
      isValidIsraeliId(match) ? '[ת״ז הוסתרה]' : match
    );
}
