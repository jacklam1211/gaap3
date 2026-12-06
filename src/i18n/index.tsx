import React, { createContext, useContext, useMemo, useState } from 'react';
import type { Locale } from '@shared/types';
import { en, type TranslationDict } from './en';
import { zhTW } from './zh-TW';

const LOCALE_STORAGE_KEY = 'lets_party_locale';

function detectDefaultLocale(): Locale {
  const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
  if (saved === 'en' || saved === 'zh-TW') return saved;
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')) {
    return 'zh-TW';
  }
  return 'en';
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (key: keyof TranslationDict, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectDefaultLocale);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  };

  const toggleLocale = () => {
    setLocale(locale === 'en' ? 'zh-TW' : 'en');
  };

  const value = useMemo<I18nContextValue>(() => {
    const dict = locale === 'zh-TW' ? zhTW : en;
    return {
      locale,
      setLocale,
      toggleLocale,
      t: (key, vars) => {
        let text = dict[key] ?? en[key] ?? String(key);
        if (vars) {
          for (const [k, v] of Object.entries(vars)) {
            text = text.replaceAll(`{${k}}`, String(v));
          }
        }
        return text;
      },
    };
  }, [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
