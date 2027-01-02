import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installBrowserTranslateSafety } from "./browserTranslateSafe";

function TranslatableDemo() {
  const [step, setStep] = useState<"a" | "b" | "c">("a");
  return (
    <div>
      <button type="button" onClick={() => setStep(step === "a" ? "b" : step === "b" ? "c" : "a")}>
        Switch
      </button>
      <p data-testid="dynamic">
        {step === "a" && "Open tickets"}
        {step === "b" && <span>Resolved tickets</span>}
        {step === "c" && "Closed tickets"}
      </p>
      <code data-testid="snippet">git clone https://example.test/repo.git</code>
      <kbd data-testid="shortcut">/</kbd>
    </div>
  );
}

describe("installBrowserTranslateSafety", () => {
  let cleanup: () => void;

  beforeEach(() => {
    cleanup = installBrowserTranslateSafety();
  });

  afterEach(() => {
    cleanup();
  });

  it("prevents React removeChild/insertBefore crashes when Chrome Translate wraps text in <font> tags", () => {
    render(<TranslatableDemo />);
    const dynamic = screen.getByTestId("dynamic");
    const textNode = dynamic.firstChild;
    expect(textNode?.nodeType).toBe(Node.TEXT_NODE);

    // Simulate Chrome/Google Translate wrapping React's Text node inside nested <font> tags
    const outerFont = document.createElement("font");
    const innerFont = document.createElement("font");
    dynamic.replaceChild(outerFont, textNode!);
    outerFont.appendChild(innerFont);
    innerFont.appendChild(textNode!);
    textNode!.textContent = "Tickets abiertos";

    // Switching state triggers React removeChild + insertBefore on the mutated parent
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Switch" }))).not.toThrow();
    expect(screen.getByText("Resolved tickets")).toBeInTheDocument();
    // Stale empty <font> wrapper should also be cleaned up
    expect(dynamic.querySelector("font")).toBeNull();

    // Switching again back to plain text should also succeed cleanly
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Switch" }))).not.toThrow();
    expect(dynamic.textContent).toBe("Closed tickets");
  });

  it("automatically protects <code> and <kbd> elements from mistranslation", async () => {
    render(<TranslatableDemo />);
    // Flush MutationObserver microtasks
    await Promise.resolve();
    const snippet = screen.getByTestId("snippet");
    const shortcut = screen.getByTestId("shortcut");
    expect(snippet).toHaveAttribute("translate", "no");
    expect(snippet).toHaveClass("notranslate");
    expect(shortcut).toHaveAttribute("translate", "no");
    expect(shortcut).toHaveClass("notranslate");
  });
});
