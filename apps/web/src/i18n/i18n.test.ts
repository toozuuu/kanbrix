import { describe, expect, it } from "vitest";
import { isSupportedLocale, localeDirection, SUPPORTED_LOCALES, translate } from "./index";

describe("i18n", () => {
  it("resolves English keys and interpolates parameters", () => {
    expect(translate("en", "common.save")).toBe("Save");
    expect(translate("en", "auth.continueWith", { provider: "GitHub" })).toBe(
      "Continue with GitHub",
    );
  });

  it("translates built-in multi-language packs and sets RTL for Arabic", () => {
    expect(SUPPORTED_LOCALES.length).toBeGreaterThanOrEqual(7);
    expect(translate("es", "common.save")).toBe("Guardar");
    expect(translate("fr", "nav.projects")).toBe("Projets");
    expect(translate("de", "nav.settings")).toBe("Einstellungen");
    expect(translate("ja", "nav.board")).toBe("ボード");
    expect(translate("ar", "nav.dashboard")).toBe("لوحة التحكم");
    expect(translate("si", "nav.dashboard")).toBe("උපකරණ පුවරුව");
    expect(localeDirection("ar")).toBe("rtl");
    expect(localeDirection("en")).toBe("ltr");
  });

  it("preserves unknown interpolation placeholders", () => {
    expect(translate("en", "auth.continueWith", {})).toBe("Continue with {{provider}}");
  });

  it("validates supported locales", () => {
    expect(isSupportedLocale("en")).toBe(true);
    expect(isSupportedLocale("es")).toBe(true);
    expect(isSupportedLocale("ar")).toBe(true);
    expect(isSupportedLocale("si")).toBe(true);
    expect(isSupportedLocale("xx")).toBe(false);
    expect(isSupportedLocale(null)).toBe(false);
  });
});
