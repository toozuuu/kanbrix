import { useQuery } from "@tanstack/react-query";
import { serviceDeskApi } from "../../lib/serviceDeskApi";
import { SelectBox } from "../ui/SelectBox";

export type ReplyContext = { projectId: string; identifier: string; reporter: string };

export function savedReplyHtml(body: string, context: ReplyContext) {
  const plain = body.replace(/\{\{(issue_key|reporter_name)\}\}/g, (_, field) =>
    field === "issue_key" ? context.identifier : context.reporter,
  );
  const paragraph = document.createElement("p");
  paragraph.textContent = plain;
  return paragraph.outerHTML.replace(/\r?\n/g, "<br>");
}

export function SavedReplies({ context, onInsert }: { context: ReplyContext; onInsert: (html: string) => void }) {
  const replies = useQuery({
    queryKey: ["canned-responses", context.projectId],
    queryFn: () => serviceDeskApi.cannedResponses.list(context.projectId),
    enabled: Boolean(context.projectId),
    retry: false,
  });
  if (!replies.data?.length) return null;
  return (
    <SelectBox size="sm" aria-label="Insert saved reply" value="" onChange={event => {
      const selected = replies.data.find(item => item.id === event.target.value);
      if (selected) onInsert(savedReplyHtml(selected.body, context));
    }}>
      <option value="">Insert saved reply…</option>
      {replies.data.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </SelectBox>
  );
}
