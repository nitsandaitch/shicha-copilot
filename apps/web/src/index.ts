import { BRAND_CONFIG, getDirection, type SupportedLocale } from '@shicha/shared';

export interface DashboardShellMeta {
  readonly title: string;
  readonly lang: SupportedLocale;
  readonly dir: 'rtl' | 'ltr';
}

export function getDashboardShellMeta(
  locale: SupportedLocale = BRAND_CONFIG.defaultLocale
): DashboardShellMeta {
  const name =
    locale === 'he' ? BRAND_CONFIG.productNameHe : BRAND_CONFIG.productNameEn;
  const tagline =
    locale === 'he' ? BRAND_CONFIG.taglineHe : BRAND_CONFIG.taglineEn;

  return {
    title: `${name} — ${tagline}`,
    lang: locale,
    dir: getDirection(locale)
  };
}

export * from './api/knowledgeApi.js';
export * from './api/dashboardApi.js';
export * from './components/RagPlayground.js';
export * from './components/DashboardApp.js';
