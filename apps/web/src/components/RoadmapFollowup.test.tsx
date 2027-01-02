import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { request } from "../lib/api/client";
import { SimilarIssues } from "./issues/IssueEvidence";
import { propagateDates } from "./PlanningTools";
import { Whiteboard } from "./Whiteboard";
import { calculation, RecordDashboard } from "./WorkspaceApps";

vi.mock("../lib/api/client", async (original) => ({
  ...(await original<typeof import("../lib/api/client")>()),
  request: vi.fn(),
}));
function mount(node: React.ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );
}
it("keeps unconverted notes selected when a batch stops", async () => {
  const notes = ["First", "Second", "Third"].map((body, i) => ({
    id: String(i),
    body,
    x: 20,
    y: 10,
    revision: 2,
    author: "Pat",
    converted: false,
  }));
  const calls: string[] = [];
  vi.mocked(request).mockImplementation(async (url, options) => {
    if (!options) return notes;
    calls.push(String(url));
    expect(JSON.parse(String(options.body))).toEqual({ revision: 2 });
    if (calls.length === 2) throw Error("Note changed");
    return "converted";
  });
  mount(<Whiteboard user="person" project="demo" />);
  for (const note of notes) fireEvent.click(await screen.findByLabelText(`Select ${note.body}`));
  fireEvent.click(screen.getByText("Convert 3 selected to issues"));
  expect(await screen.findByText("Convert 2 selected to issues")).toBeInTheDocument();
  await waitFor(() =>
    expect(calls).toEqual(["/projects/demo/whiteboard/0/convert", "/projects/demo/whiteboard/1/convert"]),
  );
  expect(screen.getByLabelText("Select First")).not.toBeChecked();
  expect(screen.getByLabelText("Select Second")).toBeChecked();
});
it("restores a dismissed match using the expected decision", async () => {
  const send = vi.fn();
  vi.mocked(request).mockImplementation(async (url, options) => {
    if (options) {
      send(JSON.parse(String(options.body)));
      return true;
    }
    return String(url).endsWith("?dismissed=true")
      ? [{ id: "b", title: "Export failed", key: "OPS-2", score: 90, overlap: 80, component: true }]
      : [];
  });
  mount(<SimilarIssues issue="a" />);
  fireEvent.click(screen.getByText("Related incidents"));
  fireEvent.click(await screen.findByText("Review dismissed"));
  fireEvent.click(await screen.findByText("Restore"));
  await waitFor(() => expect(send).toHaveBeenCalledWith({ candidate_id: "b", decision: "undo_dismissed" }));
});
it("excludes restricted and earlier fields from dashboard calculations", () => {
  const fields = ["units", "price", "salary"].map((key) => ({
    key,
    label: key,
    kind: "number",
    required: false,
    restricted: key === "salary",
  }));
  const rows = [1, 2].map((revision) => ({
    id: String(revision),
    state: "approved",
    revision,
    fields: { units: 2, price: 8, salary: 500 },
  }));
  mount(
    <RecordDashboard
      version={{ revision: 2, slug: "orders", definition: { fields, name: "Orders", receiving: false } }}
      rows={rows}
      admin={false}
      onFilter={() => {}}
      state=""
    />,
  );
  fireEvent.click(screen.getByText(/Calculate across visible/));
  fireEvent.change(screen.getByLabelText("First field"), { target: { value: "units" } });
  fireEvent.change(screen.getByLabelText("Second field"), { target: { value: "price" } });
  expect(screen.getByText(/16 · 1 calculated · 1 excluded/)).toBeInTheDocument();
  expect(screen.queryByText("salary")).not.toBeInTheDocument();
  expect(calculation(1, 0, "÷")).toBeNull();
  expect(calculation("1", 4, "+")).toBeNull();
  expect(calculation(1, 2, "arbitrary")).toBeNull();
  expect(calculation(2, 8, "×")).toBe(16);
});
it("previews dependency chains, skips hidden successors and blocks cycles", () => {
  const items = ["a", "b", "c"].map((id, i) => ({
    id,
    issue_number: i,
    title: id,
    updated_at: "v1",
    due_date: null,
    blocks: i === 0 ? ["b", "hidden"] : i === 1 ? ["c"] : [],
  }));
  const original = { a: { id: "a", updated_at: "v1", due_date: "2028-02-28T12:00:00Z" } };
  const result = propagateDates(items, original);
  expect(result.cycle).toBe(false);
  expect(result.moves.b.due_date).toMatch(/^2028-02-29/);
  expect(result.moves.c.due_date).toMatch(/^2028-03-01/);
  expect(result.moves.hidden).toBeUndefined();
  expect(Object.keys(original)).toEqual(["a"]);
  items[2].blocks = ["a"];
  expect(propagateDates(items, original).cycle).toBe(true);
});
