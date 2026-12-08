export type SupportedLocale = 'he' | 'en';

export const TRANSLATIONS = {
  he: {
    'app.speaker.rep': 'אני',
    'app.speaker.customer': 'לקוח',
    'app.status.listening': 'מאזין לשיחה',
    'app.status.paused': 'מושהה',
    'app.status.idle': 'בהמתנה',
    'app.screenshare.win.hidden': 'מוסתר משיתוף מסך: כן',
    'app.screenshare.mac.best_effort':
      'מוסתר משיתוף מסך: מאמץ מיטבי (ב-macOS 15+ ייתכן שהחלון יהיה גלוי)',
    'app.guardrail.ungrounded': 'לא מופיע בחומר — אמת לפני התחייבות',
    'app.consent.banner':
      'שיחה זו עשויה להיות מתומללת בעזרת מערכת AI לצורך שירות ובקרת איכות (אודיו אינו נשמר).'
  },
  en: {
    'app.speaker.rep': 'Me',
    'app.speaker.customer': 'Customer',
    'app.status.listening': 'Listening',
    'app.status.paused': 'Paused',
    'app.status.idle': 'Idle',
    'app.screenshare.win.hidden': 'Hidden from screen share: Yes',
    'app.screenshare.mac.best_effort':
      'Hidden from screen share: Best-effort (may be visible on macOS 15+)',
    'app.guardrail.ungrounded': 'Not covered in company docs — verify before committing',
    'app.consent.banner':
      'This call may be transcribed in real time with AI for service and quality assurance (audio is never stored).'
  }
} as const;

export type TranslationKey = keyof (typeof TRANSLATIONS)['he'];

export function getDirection(locale: SupportedLocale): 'rtl' | 'ltr' {
  return locale === 'he' ? 'rtl' : 'ltr';
}

export function t(locale: SupportedLocale, key: TranslationKey): string {
  return TRANSLATIONS[locale][key] ?? TRANSLATIONS.he[key];
}
