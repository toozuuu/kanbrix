import ar from "./locales/ar.json";
import de from "./locales/de.json";
import en from "./locales/en.json";
import es from "./locales/es.json";
import fr from "./locales/fr.json";
import ja from "./locales/ja.json";
import si from "./locales/si.json";

export type TranslationKey = keyof typeof en;
export type LocaleCode = "en" | "es" | "fr" | "de" | "ja" | "ar" | "si";

const LOCALES: Record<LocaleCode, Partial<Record<TranslationKey, string>>> = {
  en,
  es,
  fr,
  de,
  ja,
  ar,
  si,
};

export const SUPPORTED_LOCALES: ReadonlyArray<{
  code: LocaleCode;
  label: string;
  dir: "ltr" | "rtl";
}> = [
  { code: "en", label: "English", dir: "ltr" },
  { code: "es", label: "Español", dir: "ltr" },
  { code: "fr", label: "Français", dir: "ltr" },
  { code: "de", label: "Deutsch", dir: "ltr" },
  { code: "ja", label: "日本語", dir: "ltr" },
  { code: "ar", label: "العربية (RTL)", dir: "rtl" },
  { code: "si", label: "සිංහල", dir: "ltr" },
];

export const LOCALE_STORAGE_KEY = "kanbrix.locale";

export function isSupportedLocale(value: string | null | undefined): value is LocaleCode {
  return (
    value === "en" ||
    value === "es" ||
    value === "fr" ||
    value === "de" ||
    value === "ja" ||
    value === "ar" ||
    value === "si"
  );
}

export function localeDirection(locale: LocaleCode): "ltr" | "rtl" {
  return SUPPORTED_LOCALES.find((l) => l.code === locale)?.dir ?? "ltr";
}

export function detectInitialLocale(): LocaleCode {
  try {
    const stored = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY);
    if (isSupportedLocale(stored)) return stored;
  } catch {
    // Ignore storage errors in restricted environments.
  }
  const browserLangs = [
    ...(globalThis.navigator?.languages ?? []),
    ...(globalThis.navigator?.language ? [globalThis.navigator.language] : []),
  ];
  for (const candidate of browserLangs) {
    const base = candidate.slice(0, 2).toLowerCase();
    if (isSupportedLocale(base)) return base;
  }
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
