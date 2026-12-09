import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ActivityHeatmap, aggregateDailyCounts } from "./ActivityHeatmap";

it("aggregates ISO timestamps by YYYY-MM-DD day", () => {
  expect(
    aggregateDailyCounts([
      "2026-12-08T09:15:00Z",
      "2026-12-08T18:45:00Z",
      "2026-12-09T08:00:00Z",
      null,
      undefined,
      "invalid",
    ]),
  ).toEqual({
    "2026-12-08": 2,
    "2026-12-09": 1,
  });
});

it("renders the 53-week heatmap summary, day tooltips, and intensity levels", () => {
  const counts = {
    "2026-12-07": 1,
    "2026-12-08": 4,
    "2026-12-09": 2,
  };

  const { container } = render(
    <ActivityHeatmap
      counts={counts}
      unitLabel="commits"
      subtitle="main"
      referenceDate={new Date(2026, 11, 9)}
    />,
  );

  expect(
    screen.getByRole("img", { name: "7 commits across the past 52 weeks" }),
  ).toBeInTheDocument();
  expect(container.querySelector('[data-date="2026-12-08"]')).toHaveAttribute("data-level", "4");
  expect(container.querySelector('[data-date="2026-12-07"]')).toHaveAttribute("data-level", "1");
  expect(screen.getByText("4 commits on Dec 8, 2026")).toBeInTheDocument();
  expect(screen.getByText(/· main/)).toBeInTheDocument();
});
