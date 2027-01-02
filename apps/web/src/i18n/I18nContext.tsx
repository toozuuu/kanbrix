import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { isBrowserTranslated } from "../lib/browserTranslateSafe";
import {
  detectInitialLocale,
  LOCALE_STORAGE_KEY,
  type LocaleCode,
  localeDirection,
  SUPPORTED_LOCALES,
  type TranslationKey,
  translate,
} from "./index";

interface I18nContextValue {
  locale: LocaleCode;
  dir: "ltr" | "rtl";
  setLocale: (next: LocaleCode) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  supportedLocales: typeof SUPPORTED_LOCALES;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(detectInitialLocale);
  const dir = localeDirection(locale);

  useEffect(() => {
    if (typeof document !== "undefined" && !isBrowserTranslated()) {
      document.documentElement.lang = locale;
      document.documentElement.dir = dir;
    }
  }, [locale, dir]);

  const setLocale = useCallback((next: LocaleCode) => {
    setLocaleState(next);
    try {
      globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, next);
      if (typeof document !== "undefined") {
        document.documentElement.lang = next;
        document.documentElement.dir = localeDirection(next);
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
    () => ({ locale, dir, setLocale, t, supportedLocales: SUPPORTED_LOCALES }),
    [locale, dir, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: "en",
      dir: "ltr",
      setLocale: () => {},
      t: (key, params) => translate("en", key, params),
      supportedLocales: SUPPORTED_LOCALES,
    };
  }
  return ctx;
}
