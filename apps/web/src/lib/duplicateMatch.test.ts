import { describe, expect, it } from "vitest";
import { findSimilarIssues } from "./duplicateMatch";

const sample = [
  { id: "1", identifier: "KAN-1", title: "Fix Safari modal backdrop blur" },
  { id: "2", identifier: "KAN-2", title: "Add dark mode toggle in sidebar" },
  { id: "3", identifier: "KAN-3", title: "Safari scroll chaining inside modal dialog" },
  { id: "4", identifier: "KAN-4", title: "Export sprint burndown report to CSV" },
];

describe("findSimilarIssues", () => {
  it("returns matching issues ranked by relevance", () => {
    const matches = findSimilarIssues("Safari modal backdrop", sample);
    expect(matches.map((m) => m.identifier)).toEqual(["KAN-1", "KAN-3"]);
  });

  it("ignores very short drafts", () => {
    expect(findSimilarIssues("Fix", sample)).toEqual([]);
  });

  it("returns empty array when nothing is similar", () => {
    expect(findSimilarIssues("Kubernetes helm chart deployment", sample)).toEqual([]);
  });
});
