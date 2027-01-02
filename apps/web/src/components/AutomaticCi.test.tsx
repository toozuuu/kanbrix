import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { request } from "../lib/api/client";
import { AutomaticCi } from "./AutomaticCi";

vi.mock("../lib/api/client", () => ({ request: vi.fn() }));

it("saves the selected events and source filters with the loaded revision", async () => {
  const initial = { enabled: false, on_pr: true, on_push: true, branch_pattern: "*", path_prefix: "", revision: 3 };
  const expected = { ...initial, enabled: true, on_push: false, branch_pattern: "feature/*", path_prefix: "src" };
  vi.mocked(request)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...expected, revision: 4 });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AutomaticCi repoId="demo" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText(/Automatic CI/));
  fireEvent.click(await screen.findByLabelText("Enable workflow"));
  fireEvent.click(screen.getByLabelText("Push"));
  fireEvent.change(screen.getByLabelText(/Source branch/), { target: { value: "feature/*" } });
  fireEvent.change(screen.getByLabelText(/File or directory/), { target: { value: "src" } });
  fireEvent.click(screen.getByText("Save workflow"));
  expect(await screen.findByText("Saved revision 4")).toBeInTheDocument();
  expect(request).toHaveBeenLastCalledWith("/repositories/demo/automatic-ci", {
    method: "PUT",
    body: expect.any(String),
  });
  expect(JSON.parse(String(vi.mocked(request).mock.calls[1][1]?.body))).toEqual(expected);
});
