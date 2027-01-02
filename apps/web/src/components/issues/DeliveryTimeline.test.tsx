import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { request } from "../../lib/api/client";
import { DeliveryTimeline } from "./DeliveryTimeline";

vi.mock("../../lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api/client")>()),
  request: vi.fn(),
}));

it("loads on demand and distinguishes merge from failed deployment", async () => {
  const shared = {
    repository: "client",
    project_id: "proj",
    repository_id: "repo",
    actor: "Alex",
    sha: "ababababcd",
    occurred_at: new Date().toISOString(),
  };
  vi.mocked(request).mockResolvedValueOnce([
    { ...shared, id: "1", run_id: "run", kind: "Deployment", label: "production", status: "failure" },
    { ...shared, id: "2", kind: "Pull request", label: "#42 Fix", status: "merged" },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DeliveryTimeline issueId="demo" />
    </QueryClientProvider>,
  );
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Delivery timeline"));
  expect(await screen.findByText("failure")).toBeInTheDocument();
  expect(screen.getByText("merged")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "production" })).toHaveAttribute(
    "href",
    "/code?project=proj&repo=repo&run=run",
  );
  expect(screen.getByRole("link", { name: "#42 Fix" })).toHaveAttribute("href", "/code?project=proj&repo=repo&pull=2");
  expect(request).toHaveBeenCalledWith("/issues/demo/delivery");
});
