import { expect, it } from "vitest";
import { issuesToCsv, parseImportFile } from "./syncParsers";

it("reads Jira export keys, repeated label columns and multiline descriptions", () => {
  const preview = parseImportFile("jira-export.csv",
    'Issue key,Issue Type,Summary,Status,Priority,Labels,Labels,Description\r\nENG-12,Bug,"Fix login, mobile",In Review,High,web,login,"First line\nSecond line"');
  expect(preview.issues[0]).toMatchObject({external_id:"ENG-12", title:"Fix login, mobile",
    labels:["web","login"], description:"First line\nSecond line", status:"In Review"});
});

it("neutralizes CSV formula prefixes when exporting issues", () => {
  const csv = issuesToCsv([
    {
      identifier: "KBX-1",
      title: "=HYPERLINK(\"https://evil.example\")",
      description: "+cmd|'/C calc'!A0",
      type: "Task",
      priority: "-High",
      status_name: "@Todo",
      labels: [{ name: "\tleading-tab" }],
    },
    {
      identifier: "KBX-2",
      title: "Normal title",
      description: "\rleading-cr",
      type: "Bug",
      priority: "Low",
      status_name: "Done",
    },
  ]);

  const lines = csv.split("\n");
  expect(lines[1]).toBe(
    '"KBX-1","\'=HYPERLINK(""https://evil.example"")","\'+cmd|\'/C calc\'!A0","Task","\'-High","\'@Todo","\'\tleading-tab"',
  );
  expect(lines[2]).toBe(
    '"KBX-2","Normal title","\'\rleading-cr","Bug","Low","Done",""',
  );
});
