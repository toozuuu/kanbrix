import { expect, it } from "vitest";
import { savedReplyHtml } from "./SavedReplies";

it("inserts template and customer text literally while preserving line breaks", () => {
  const html = savedReplyHtml("Hi {{reporter_name}}\r\n{{issue_key}}: <b>received</b>", {
    identifier: "SUP-14",
    projectId: "support",
    reporter: "Sam & <Alex>",
  });
  expect(html).toBe("<p>Hi Sam &amp; &lt;Alex&gt;<br>SUP-14: &lt;b&gt;received&lt;/b&gt;</p>");
});
