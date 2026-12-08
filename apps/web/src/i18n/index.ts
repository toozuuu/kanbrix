import en from "./locales/en.json";

export type TranslationKey = keyof typeof en;
export type LocaleCode = "en";

const LOCALES: Record<LocaleCode, Partial<Record<TranslationKey, string>>> = {
  en,
};

export const SUPPORTED_LOCALES: ReadonlyArray<{ code: LocaleCode; label: string }> = [
  { code: "en", label: "English" },
];

export const LOCALE_STORAGE_KEY = "kanbrix.locale";

export function isSupportedLocale(value: string | null | undefined): value is LocaleCode {
  return value === "en";
}

export function detectInitialLocale(): LocaleCode {
  try {
    const stored = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY);
    if (isSupportedLocale(stored)) return stored;
  } catch {
    // Ignore storage errors in restricted environments.
  }
  const navLang = globalThis.navigator?.language?.slice(0, 2).toLowerCase();
  if (isSupportedLocale(navLang)) return navLang;
  return "en";
}

export function translate(
  locale: LocaleCode,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = LOCALES[locale] ?? en;
  const template = dict[key] ?? en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    name in params ? String(params[name]) : `{{${name}}}`,
  );
}
