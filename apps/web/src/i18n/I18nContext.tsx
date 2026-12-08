import { createContext, useCallback, useContext, useMemo, useState } from "react";
import {
  detectInitialLocale,
  LOCALE_STORAGE_KEY,
  type LocaleCode,
  SUPPORTED_LOCALES,
  type TranslationKey,
  translate,
} from "./index";

interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (next: LocaleCode) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  supportedLocales: typeof SUPPORTED_LOCALES;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(detectInitialLocale);

  const setLocale = useCallback((next: LocaleCode) => {
    setLocaleState(next);
    try {
      globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, next);
      if (typeof document !== "undefined") {
        document.documentElement.lang = next;
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t, supportedLocales: SUPPORTED_LOCALES }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: "en",
      setLocale: () => {},
      t: (key, params) => translate("en", key, params),
      supportedLocales: SUPPORTED_LOCALES,
    };
  }
  return ctx;
}
