import { describe, expect, it } from "vitest";
import { issuesToCsv, issuesToJson } from "./issueExport";
import type { Issue } from "../types";

const sampleIssue: Issue = {
  id: "11111111-1111-4111-8111-111111111111",
  project_id: "22222222-2222-4222-8222-222222222222",
  project_key: "CORE",
  issue_number: 7,
  identifier: "CORE-7",
  title: 'Export "quoted", comma',
  type: "Story",
  priority: "High",
  status_id: "33333333-3333-4333-8333-333333333333",
  status_name: "Done",
  status_category: "done",
  assignee_name: "Ada",
  reporter_id: "44444444-4444-4444-8444-444444444444",
  reporter_name: "Grace",
  story_points: 3,
  due_date: "2026-12-10T00:00:00Z",
  resolution: "Fixed",
  position: 1,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
  labels: [{ id: "l1", name: "export", color: "#3b82f6" }],
};

describe("issueExport", () => {
  it("exports valid RFC-4180 CSV with formula-injection neutralization", () => {
    const formulaIssue: Issue = { ...sampleIssue, identifier: "CORE-8", title: "=SUM(A1:A2)" };
    const csv = issuesToCsv([sampleIssue, formulaIssue]);
    const lines = csv.split("\r\n");

    expect(lines[0]).toContain("Key,Title,Type,Status,Priority");
    expect(lines[1]).toContain('CORE-7,"Export ""quoted"", comma",Story,Done,High,Ada,Grace,3,2026-12-10,Fixed,export');
    expect(lines[2]).toContain("CORE-8,'=SUM(A1:A2)");
  });

  it("exports structured JSON", () => {
    const parsed = JSON.parse(issuesToJson([sampleIssue]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      identifier: "CORE-7",
      status: "Done",
      resolution: "Fixed",
      labels: ["export"],
    });
  });
});
