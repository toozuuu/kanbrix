import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MermaidDiagram } from "./MermaidDiagram";
import { ThemeProvider } from "../context/ThemeContext";

const initializeMock = vi.fn();
const renderMock = vi.fn();

vi.mock("mermaid", () => ({
  default: {
    initialize: (...args: unknown[]) => initializeMock(...args),
    render: (...args: unknown[]) => renderMock(...args),
  },
}));

describe("MermaidDiagram", () => {
  it("initializes Mermaid with dark theme in dark mode and renders SVG", async () => {
    initializeMock.mockReset();
    renderMock.mockResolvedValueOnce({ svg: "<svg><text>Flow</text></svg>" });

    render(
      <ThemeProvider defaultTheme="dark">
        <MermaidDiagram chart="graph TD; A-->B;" />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(initializeMock).toHaveBeenCalledWith(expect.objectContaining({ theme: "dark" }));
    });
    expect(await screen.findByText("Flow")).toBeInTheDocument();
  });

  it("renders a graceful error fallback when Mermaid fails", async () => {
    renderMock.mockRejectedValueOnce(new Error("Syntax error"));

    render(
      <ThemeProvider defaultTheme="light">
        <MermaidDiagram chart="bad mermaid" />
      </ThemeProvider>,
    );

    expect(await screen.findByText("Mermaid diagram error")).toBeInTheDocument();
    expect(screen.getByText("bad mermaid")).toBeInTheDocument();
  });
});
