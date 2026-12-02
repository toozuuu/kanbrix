import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { CommandPalette } from "./CommandPalette";
import { ThemeProvider } from "../../context/ThemeContext";

const mockWorkspace = { id: "ws-1", name: "Eng", slug: "eng" };
const mockProjects = [{ id: "p-1", name: "Core", project_key: "CORE" }];
const mockSetCurrentProject = vi.fn();

vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: mockWorkspace,
    projects: mockProjects,
    setCurrentProject: mockSetCurrentProject,
  }),
}));

vi.mock("../../lib/api", () => ({
  request: vi.fn().mockResolvedValue([]),
}));

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{`${loc.pathname}${loc.search}`}</output>;
}

describe("CommandPalette", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("filters quick commands and navigates to Calendar view", () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <ThemeProvider defaultTheme="light">
          <LocationProbe />
          <CommandPalette isOpen={true} onClose={onClose} onToggle={vi.fn()} />
        </ThemeProvider>
      </MemoryRouter>,
    );

    const input = screen.getByRole("textbox", { name: "Search workspace" });
    fireEvent.change(input, { target: { value: "Calendar" } });

    const btn = screen.getByRole("button", { name: /Go to Calendar View/i });
    fireEvent.click(btn);
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId("loc")).toHaveTextContent("/kanban?view=calendar");
  });

  it("switches theme via command palette action", () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <ThemeProvider defaultTheme="light">
          <CommandPalette isOpen={true} onClose={onClose} onToggle={vi.fn()} />
        </ThemeProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Search workspace" }), { target: { value: "Dark Theme" } });
    fireEvent.click(screen.getByRole("button", { name: /Switch to Dark Theme/i }));

    expect(onClose).toHaveBeenCalled();
    expect(localStorage.getItem("kanbrix-theme")).toBe("dark");
  });
});
