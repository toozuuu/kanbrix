import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider, useTheme } from "./ThemeContext";

function ThemeHarness() {
  const { theme, setTheme, fontScale, setFontScale } = useTheme();
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="scale">{fontScale}</span>
      <button type="button" onClick={() => setTheme("dark")}>Set dark</button>
      <button type="button" onClick={() => setTheme("light")}>Set light</button>
      <button type="button" onClick={() => setFontScale("large")}>Set large</button>
    </div>
  );
}

describe("ThemeContext", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
    delete document.documentElement.dataset.fontScale;
  });

  it("applies and persists theme and font scale changes", () => {
    render(
      <ThemeProvider defaultTheme="light">
        <ThemeHarness />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("theme")).toHaveTextContent("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);

    fireEvent.click(screen.getByText("Set dark"));
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("kanbrix-theme")).toBe("dark");

    fireEvent.click(screen.getByText("Set large"));
    expect(screen.getByTestId("scale")).toHaveTextContent("large");
    expect(document.documentElement.dataset.fontScale).toBe("large");
    expect(localStorage.getItem("kanbrix-font-scale")).toBe("large");
  });

  it("migrates legacy rusttrack-theme storage key", () => {
    localStorage.setItem("rusttrack-theme", "dark");
    render(
      <ThemeProvider defaultTheme="light">
        <ThemeHarness />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(localStorage.getItem("kanbrix-theme")).toBe("dark");
    expect(localStorage.getItem("rusttrack-theme")).toBeNull();
  });
});
