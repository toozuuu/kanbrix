import { describe, expect, it } from "vitest";
import { isSupportedLocale, translate } from "./index";

describe("i18n", () => {
  it("resolves English keys and interpolates parameters", () => {
    expect(translate("en", "common.save")).toBe("Save");
    expect(translate("en", "auth.continueWith", { provider: "GitHub" })).toBe(
      "Continue with GitHub",
    );
  });

  it("preserves unknown interpolation placeholders", () => {
    expect(translate("en", "auth.continueWith", {})).toBe("Continue with {{provider}}");
  });

  it("validates supported locales", () => {
    expect(isSupportedLocale("en")).toBe(true);
    expect(isSupportedLocale("xx")).toBe(false);
    expect(isSupportedLocale(null)).toBe(false);
  });
});
