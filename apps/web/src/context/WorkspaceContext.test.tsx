import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceContext";

const mocks = vi.hoisted(() => ({
  user: {id:"test-user"},
  workspaces: vi.fn(),
  projects: vi.fn(),
}));
vi.mock("./AuthContext", () => ({useAuth: () => ({user:mocks.user})}));
vi.mock("../lib/api", () => ({api:{
  workspaces:{list:mocks.workspaces}, projects:{list:mocks.projects},
}}));

function Switcher() {
  const ctx = useWorkspace();
  return <>
    <button type="button" onClick={() => ctx.setCurrentWorkspace(ctx.workspaces[1])}>Switch workspace</button>
    <button type="button" onClick={() => ctx.setCurrentWorkspace(ctx.workspaces[0])}>First workspace</button>
    <button type="button" onClick={() => ctx.setCurrentProject(ctx.projects[1])}>Second project</button>
    <button type="button" onClick={() => void ctx.refreshWorkspaces()}>Reload workspaces</button>
    <p>Workspaces {ctx.workspaceStatus}</p>
    <output>{ctx.currentProject?.name ?? "No project"}</output>
  </>;
}

beforeEach(() => {
  localStorage.clear();
  mocks.user = { id: "test-user" };
  mocks.workspaces.mockReset();
  mocks.projects.mockReset();
});
it("ignores a previous workspace project list arriving after a switch", async () => {
  const oldProject = {id:"old",workspace_id:"a",name:"Old project"};
  let finish!: (projects: typeof oldProject[]) => void;
  const delayed = new Promise<typeof oldProject[]>(resolve => {finish=resolve;});
  mocks.workspaces.mockResolvedValue([{id:"a"},{id:"b"}]);
  mocks.projects.mockImplementation((id: string) => id==="a" ? delayed :
    Promise.resolve([{id:"new",workspace_id:"b",name:"Current project"}]));
  render(<WorkspaceProvider><Switcher/></WorkspaceProvider>);
  await waitFor(() => expect(mocks.projects).toHaveBeenCalledWith("a"));
  fireEvent.click(screen.getByText("Switch workspace"));
  await screen.findByText("Current project");
  await act(async () => { finish([oldProject]); await delayed; });
  expect(screen.getByRole("status")).toHaveTextContent("Current project");
});

it("restores the project for each workspace and account", async () => {
  mocks.workspaces.mockResolvedValue([{ id: "a" }, { id: "b" }]);
  mocks.projects.mockImplementation((workspaceId: string) => Promise.resolve([
    { id: workspaceId + "-first", workspace_id: workspaceId, name: workspaceId + " first" },
    { id: workspaceId + "-second", workspace_id: workspaceId, name: workspaceId + " second" },
  ]));
  localStorage.setItem("kanbrix-active-project", "a-second");
  const app = () => <WorkspaceProvider><Switcher/></WorkspaceProvider>;
  const view = render(app());
  await screen.findByText("a second");
  localStorage.removeItem("kanbrix-active-project");
  fireEvent.click(screen.getByText("Switch workspace"));
  await screen.findByText("b first");
  fireEvent.click(screen.getByText("Second project"));
  await screen.findByText("b second");
  fireEvent.click(screen.getByText("First workspace"));
  await screen.findByText("a second");
  fireEvent.click(screen.getByText("Switch workspace"));
  await screen.findByText("b second");

  mocks.user = { id: "other-user" };
  view.rerender(app());
  await screen.findByText("a first");
  mocks.user = { id: "test-user" };
  view.rerender(app());
  await screen.findByText("b second");
});

it("migrates legacy rusttrack storage keys on read", async () => {
  mocks.workspaces.mockResolvedValue([{ id: "a" }, { id: "b" }]);
  mocks.projects.mockImplementation((workspaceId: string) => Promise.resolve([
    { id: workspaceId + "-first", workspace_id: workspaceId, name: workspaceId + " first" },
    { id: workspaceId + "-second", workspace_id: workspaceId, name: workspaceId + " second" },
  ]));
  localStorage.setItem("rusttrack-active-workspace.test-user", "b");
  localStorage.setItem("rusttrack-active-project.test-user.b", "b-second");
  render(<WorkspaceProvider><Switcher/></WorkspaceProvider>);
  await screen.findByText("b second");
  expect(localStorage.getItem("kanbrix-active-workspace.test-user")).toBe("b");
  expect(localStorage.getItem("kanbrix-active-project.test-user.b")).toBe("b-second");
  expect(localStorage.getItem("rusttrack-active-workspace.test-user")).toBeNull();
  expect(localStorage.getItem("rusttrack-active-project.test-user.b")).toBeNull();
});

it("reports a workspace load failure and supports retrying", async () => {
  mocks.workspaces.mockRejectedValueOnce(new Error("Network unavailable")).mockResolvedValueOnce([{ id: "a" }]);
  mocks.projects.mockResolvedValue([{ id: "a-first", workspace_id: "a", name: "a first" }]);
  render(<WorkspaceProvider><Switcher/></WorkspaceProvider>);
  await screen.findByText("Workspaces error");
  fireEvent.click(screen.getByText("Reload workspaces"));
  await screen.findByText("Workspaces ready");
  await screen.findByText("a first");
});
