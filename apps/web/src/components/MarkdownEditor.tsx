import MarkdownInput from "./ui/MarkdownEditor";
import {
  Children,
  isValidElement,
  lazy,
  Suspense,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";
import {useInRouterContext,useNavigate} from "react-router-dom";
import ReactMarkdown from "react-markdown";
import {MarkdownRenderer} from "./ui/MarkdownRenderer";
import {MermaidDiagram} from "./MermaidDiagram";
import {ProjectSpinner} from "./ui/ProjectSpinner";
import type {WorkspaceMember} from "../types";
import {isRichText} from "../lib/richText";
import type {MentionDoc} from "./RichText";
const RichEditor=lazy(()=>import("./RichText"));

export function CompactRichEditor(props: Omit<ComponentProps<typeof RichEditor>, "compact" | "convertMarkdown">) {
  return (
    <Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}>
      <RichEditor {...props} compact convertMarkdown />
    </Suspense>
  );
}

function DocMentionNavigate({children,className}:{children:ReactNode;className:string}){
  const navigate = useNavigate();
  function openDocMention(event: MouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest("a[data-doc-id]");
    if (!(link instanceof HTMLAnchorElement)) return;
    const href = link.getAttribute("href");
    if (!href?.startsWith("/docs?")) return;
    event.preventDefault();
    navigate(href);
  }
  return <div onClick={openDocMention} className={className}>{children}</div>;
}

function markdownCodeLanguage(className?: string) {
  return /language-([a-z0-9_-]+)/i.exec(className ?? "")?.[1]?.toLowerCase();
}

function MarkdownContent({ text }: { text: string }) {
  if (isRichText(text)) return <MarkdownRenderer content={text} />;
  return (
    <ReactMarkdown
      skipHtml
      components={{
        pre({ children }) {
          const only = Children.toArray(children)[0];
          if (isValidElement<{ className?: string; children?: ReactNode }>(only)
            && markdownCodeLanguage(only.props.className) === "mermaid") {
            return <MermaidDiagram chart={String(only.props.children).replace(/\n$/, "")} />;
          }
          return <pre>{children}</pre>;
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

export function Markdown({text,className=""}:{text:string;className?:string}){
  const inRouter = useInRouterContext();
  const classes = className+" space-y-2 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_pre]:overflow-auto [&_pre]:bg-secondary [&_pre]:p-2 [&_a]:underline";
  const body = <MarkdownContent text={text} />;
  return inRouter
    ? <DocMentionNavigate className={classes}>{body}</DocMentionNavigate>
    : <div className={classes}>{body}</div>;
}
export function MarkdownEditor({label="Content",value,onChange,placeholder,className="",defaultMode="markdown",mentionMembers,mentionDocs,disabled=false}:{label?:string;value:string;onChange:(v:string)=>void;placeholder?:string;className?:string;defaultMode?:"markdown"|"rich";mentionMembers?:WorkspaceMember[];mentionDocs?:MentionDoc[];disabled?:boolean}){
  const [preview,setPreview]=useState(false);
  const mentionsEnabled = mentionMembers !== undefined || mentionDocs !== undefined;
  const [rich,setRich]=useState(()=>value && !mentionsEnabled ? isRichText(value) : defaultMode === "rich");
  return <fieldset disabled={disabled} className={"min-w-0 flex-1 space-y-2 "+className}><legend>{label}</legend>
    <div className="flex gap-3 text-xs"><button type="button" onClick={()=>setPreview(!preview)}>{preview?"Write":"Preview"}</button>
    {!value && <button type="button" onClick={()=>setRich(!rich)}>{rich?"Markdown":"Rich text"}</button>}</div>
    {preview?<Markdown text={value}/>:rich?<Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}><RichEditor initialContent={value} onChange={onChange} label={label} placeholder={placeholder??label} mentionMembers={mentionMembers} mentionDocs={mentionDocs} disabled={disabled} convertMarkdown={mentionsEnabled}/></Suspense>:
      <MarkdownInput initialContent={value} onChange={onChange} placeholder={placeholder??label}/>}
  </fieldset>;
}
export default MarkdownEditor;
