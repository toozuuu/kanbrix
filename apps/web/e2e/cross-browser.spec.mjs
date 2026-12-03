import { expect, test } from "@playwright/test";

test.describe("Cross-browser UI/UX smoke checks", () => {
  test("landing page has no horizontal overflow and interactive demo works", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const appleTouchIcon = page.locator('link[rel="apple-touch-icon"]');
    await expect(appleTouchIcon).toHaveAttribute("href", /apple-touch-icon\.png/);

    // Verify interactive FAQ <details> works cleanly across Chromium, Firefox, and WebKit
    const firstSummary = page.locator(".launch-faq-item summary").first();
    await firstSummary.click();
    await expect(page.locator(".launch-faq-item").first()).toHaveAttribute("open", "");
  });

  test("dark color scheme applies .dark class and updates theme-color meta", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");

    const isDark = await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    );
    expect(isDark).toBe(true);

    const themeColor = await page
      .locator('meta[name="theme-color"]')
      .first()
      .getAttribute("content");
    expect(themeColor).toBe("#12161c");
  });

  test("login page fits viewport without horizontal overflow", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /sign in/i })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
