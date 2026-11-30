import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: "user-1",
      name: "Shalini Kularathne",
      email: "shalikularathne93@gmail.com",
      avatar_url: null,
    },
    logout: vi.fn(),
  }),
}));

vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    projects: [],
    currentProject: null,
    setCurrentProject: vi.fn(),
    isLoadingProjects: false,
  }),
}));

vi.mock("../../context/ThemeContext", () => ({
  useTheme: () => ({ theme: "system", setTheme: vi.fn() }),
}));

vi.mock("../../context/useWorkflow", () => ({
  useWorkflow: () => ({ data: undefined }),
}));

vi.mock("./WorkspaceSwitcher", () => ({
  WorkspaceSwitcher: () => <div data-testid="workspace-switcher" />,
}));

describe("Sidebar user profile link", () => {
  it("links the avatar, name, and email section to personal settings", () => {
    render(
      <MemoryRouter>
        <Sidebar collapsed={false} onCollapsedChange={vi.fn()} />
      </MemoryRouter>,
    );

    const profileLink = screen.getByRole("link", { name: /Shalini Kularathne/i });
    expect(profileLink).toHaveAttribute("href", "/settings?view=personal");
    expect(profileLink).toHaveTextContent("shalikularathne93@gmail.com");
  });
});
