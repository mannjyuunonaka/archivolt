import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ALL_MESSAGES, type TranslationKey } from './messages/index.ts';

export type AppLocale = 'en' | 'ja';
export type { TranslationKey };

export const LOCALE_STORAGE_KEY = 'archivolt_locale_v1';
export const LOCALE_COOKIE_NAME = 'archivolt_lang';
export const LOCALE_CHANGED_EVENT = 'archivolt:locale-changed';

type LocaleListener = () => void;

export function detectInitialLocale(): AppLocale {
  if (typeof window === 'undefined') {
    return 'en';
  }
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'ja' || stored === 'en') {
      return stored;
    }
  } catch {
    // ignore storage errors
  }

  const navLang =
    (typeof navigator !== 'undefined' && (navigator.languages?.[0] || navigator.language)) || '';
  return navLang.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

let currentLocale: AppLocale = detectInitialLocale();
const listeners = new Set<LocaleListener>();

export function syncDocumentAndCookie(locale: AppLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  try {
    document.cookie = `${LOCALE_COOKIE_NAME}=${locale}; Path=/; SameSite=Lax; Max-Age=31536000`;
  } catch {
    // ignore cookie write failure in restricted contexts
  }
}

export function getCurrentLocale(): AppLocale {
  return currentLocale;
}

export function subscribeLocale(listener: LocaleListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLocale(next: AppLocale): void {
  const normalized: AppLocale = next === 'ja' ? 'ja' : 'en';
  const changed = normalized !== currentLocale;
  currentLocale = normalized;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
    } catch {
      // ignore storage quota errors
    }
    syncDocumentAndCookie(normalized);
    if (changed) {
      window.dispatchEvent(new CustomEvent<AppLocale>(LOCALE_CHANGED_EVENT, { detail: normalized }));
    }
  }

  if (changed) {
    for (const listener of listeners) {
      listener();
    }
  }
}

export function formatMessage(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return String(params[key]);
    }
    return match;
  });
}

export function t(
  key: TranslationKey,
  params?: Record<string, string | number>,
  localeOverride?: AppLocale
): string {
  const entry = ALL_MESSAGES[key];
  const loc = localeOverride ?? currentLocale;
  const template = entry ? entry[loc] : String(key);
  return formatMessage(template, params);
}

export function getIntlLocale(locale?: AppLocale): 'ja-JP' | 'en-US' {
  return (locale ?? currentLocale) === 'ja' ? 'ja-JP' : 'en-US';
}

export function formatDateTime(
  value: string | number | Date,
  locale?: AppLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(getIntlLocale(locale), options);
}

export function formatNumber(value: number, locale?: AppLocale): string {
  return value.toLocaleString(getIntlLocale(locale));
}

export interface I18nContextValue {
  locale: AppLocale;
  intlLocale: 'ja-JP' | 'en-US';
  setLocale: (next: AppLocale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<AppLocale>(() => {
    const initial = getCurrentLocale();
    return initial;
  });

  useEffect(() => {
    syncDocumentAndCookie(currentLocale);

    const unsubscribe = subscribeLocale(() => {
      setLocaleState(getCurrentLocale());
    });

    const handleStorage = (e: StorageEvent) => {
      if (e.key === LOCALE_STORAGE_KEY && (e.newValue === 'en' || e.newValue === 'ja')) {
        if (e.newValue !== currentLocale) {
          currentLocale = e.newValue;
          syncDocumentAndCookie(currentLocale);
          setLocaleState(currentLocale);
          for (const listener of listeners) {
            listener();
          }
        }
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const handleSetLocale = useCallback((next: AppLocale) => {
    setLocale(next);
  }, []);

  const handleToggleLocale = useCallback(() => {
    setLocale(getCurrentLocale() === 'ja' ? 'en' : 'ja');
  }, []);

  const translate = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => t(key, params, locale),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      intlLocale: getIntlLocale(locale),
      setLocale: handleSetLocale,
      toggleLocale: handleToggleLocale,
      t: translate,
    }),
    [locale, handleSetLocale, handleToggleLocale, translate]
  );

  return React.createElement(I18nContext.Provider, { value }, children);
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx) return ctx;
  const fallbackLocale = getCurrentLocale();
  return {
    locale: fallbackLocale,
    intlLocale: getIntlLocale(fallbackLocale),
    setLocale,
    toggleLocale: () => setLocale(getCurrentLocale() === 'ja' ? 'en' : 'ja'),
    t: (key, params) => t(key, params, fallbackLocale),
  };
}
