import MarkdownInput from "./ui/MarkdownEditor";
import {
  Children,
  isValidElement,
  lazy,
  Suspense,
  useMemo,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useInRouterContext, useNavigate } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Code2, Eye, FileCode2, PenLine } from "lucide-react";
import { MarkdownRenderer } from "./ui/MarkdownRenderer";
import { MermaidDiagram } from "./MermaidDiagram";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import type { WorkspaceMember } from "../types";
import { isRichText, sanitizeRichText } from "../lib/richText";
import { cn } from "../lib/utils";
import type { MentionDoc } from "./RichText";

const RichEditor = lazy(() => import("./RichText"));
const HtmlSourceEditor = lazy(() => import("./HtmlSourceEditor"));

export function CompactRichEditor(props: Omit<ComponentProps<typeof RichEditor>, "compact" | "convertMarkdown">) {
  return (
    <Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}>
      <RichEditor {...props} compact convertMarkdown />
    </Suspense>
  );
}

function DocMentionNavigate({ children, className }: { children: ReactNode; className: string }) {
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
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: intercepts clicks on internal doc-mention anchor tags
    <div
      onClick={openDocMention}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[data-doc-id]");
          const href = link?.getAttribute("href");
          if (href?.startsWith("/docs?")) {
            event.preventDefault();
            navigate(href);
          }
        }
      }}
      className={className}
    >
      {children}
    </div>
  );
}

function markdownCodeLanguage(className?: string) {
  return /language-([a-z0-9_-]+)/i.exec(className ?? "")?.[1]?.toLowerCase();
}

function MarkdownContent({ text }: { text: string }) {
  if (isRichText(text)) return <MarkdownRenderer content={text} />;
  return (
    <ReactMarkdown
      skipHtml
      remarkPlugins={[remarkGfm]}
      components={{
        pre({ children }) {
          const only = Children.toArray(children)[0];
          if (
            isValidElement<{ className?: string; children?: ReactNode }>(only) &&
            markdownCodeLanguage(only.props.className) === "mermaid"
          ) {
            return <MermaidDiagram chart={String(only.props.children).replace(/\n$/, "")} />;
          }
          return <pre>{children}</pre>;
        },
        table({ children }) {
          return (
            <div className="my-4 overflow-x-auto rounded-lg border border-border">
              <table className="m-0 w-full border-collapse text-sm">{children}</table>
            </div>
          );
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  const inRouter = useInRouterContext();
  const classes = cn(
    "prose prose-sm dark:prose-invert max-w-none break-words",
    "[&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5",
    "[&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-border/75 [&_pre]:bg-secondary/75 [&_pre]:p-3.5 [&_pre]:text-foreground [&_pre_code]:bg-transparent [&_pre_code]:text-foreground",
    "[&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:border-border [&_th]:bg-muted/70 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_th]:text-foreground [&_td]:border-t [&_td]:border-border/75 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top",
    "[&_a]:underline",
    className,
  );
  const body = <MarkdownContent text={text} />;
  return inRouter ? (
    <DocMentionNavigate className={classes}>{body}</DocMentionNavigate>
  ) : (
    <div className={classes}>{body}</div>
  );
}

function markdownToHtml(markdown: string) {
  if (!markdown.trim()) return "";
  if (isRichText(markdown)) return sanitizeRichText(markdown);
  return sanitizeRichText(
    renderToStaticMarkup(
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]}>
        {markdown}
      </ReactMarkdown>,
    ),
  );
}

type DocsEditorMode = "visual" | "markdown" | "html";

function initialDocsMode(value: string, defaultMode: "markdown" | "rich"): DocsEditorMode {
  if (isRichText(value)) return "visual";
  if (value.trim()) return "markdown";
  return defaultMode === "rich" ? "visual" : "markdown";
}

function DocsMarkdownEditor({
  label,
  value,
  onChange,
  placeholder,
  className,
  defaultMode,
  mentionMembers,
  mentionDocs,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className: string;
  defaultMode: "markdown" | "rich";
  mentionMembers?: WorkspaceMember[];
  mentionDocs?: MentionDoc[];
  disabled: boolean;
}) {
  const [mode, setMode] = useState<DocsEditorMode>(() => initialDocsMode(value, defaultMode));
  const [markdownPreview, setMarkdownPreview] = useState(false);
  const [htmlSession, setHtmlSession] = useState(0);
  const rich = isRichText(value);
  const htmlForSource = useMemo(
    () => (mode === "html" ? (rich ? sanitizeRichText(value) : markdownToHtml(value)) : ""),
    [mode, rich, value],
  );

  const tabClass = (active: boolean) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground",
      active && "bg-accent text-accent-foreground",
    );

  function selectMode(next: DocsEditorMode) {
    if (next === mode) return;
    if ((next === "visual" || next === "html") && value.trim() && !isRichText(value)) {
      onChange(markdownToHtml(value));
    }
    if (next === "html") setHtmlSession((prev) => prev + 1);
    if (next === "markdown") setMarkdownPreview(false);
    setMode(next);
  }

  return (
    <fieldset disabled={disabled} className={cn("min-w-0 flex-1 space-y-2", className)}>
      <legend>{label}</legend>
      <fieldset
        aria-label="Editor view"
        className="m-0 flex flex-wrap gap-1 rounded-xl border border-border bg-muted/60 p-1.5"
      >
        <button type="button" className={tabClass(mode === "visual")} aria-pressed={mode === "visual"} onClick={() => selectMode("visual")}>
          <PenLine size={14} aria-hidden="true" /> Visual
        </button>
        <button
          type="button"
          className={tabClass(mode === "markdown")}
          aria-pressed={mode === "markdown"}
          onClick={() => selectMode("markdown")}
        >
          <FileCode2 size={14} aria-hidden="true" /> Markdown
        </button>
        <button type="button" className={tabClass(mode === "html")} aria-pressed={mode === "html"} onClick={() => selectMode("html")}>
          <Code2 size={14} aria-hidden="true" /> HTML source
        </button>
        {mode === "markdown" && !rich && (
          <button
            type="button"
            className={cn(tabClass(markdownPreview), "ms-auto")}
            aria-pressed={markdownPreview}
            onClick={() => setMarkdownPreview((prev) => !prev)}
          >
            <Eye size={14} aria-hidden="true" /> {markdownPreview ? "Write" : "Preview"}
          </button>
        )}
      </fieldset>

      {mode === "visual" ? (
        <Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}>
          <RichEditor
            key={`visual-${rich ? "html" : "md"}`}
            initialContent={value}
            onChange={onChange}
            label={label}
            placeholder={placeholder}
            mentionMembers={mentionMembers}
            mentionDocs={mentionDocs}
            disabled={disabled}
            convertMarkdown
            hideViewSwitcher
          />
        </Suspense>
      ) : mode === "html" ? (
        <div className="overflow-hidden rounded-xl border border-input bg-card">
          <Suspense fallback={<ProjectSpinner size="sm" message="Loading HTML editor…" className="px-3" />}>
            <HtmlSourceEditor
              key={`html-${htmlSession}`}
              initialContent={htmlForSource}
              onChange={(next) => onChange(sanitizeRichText(next))}
            />
          </Suspense>
        </div>
      ) : rich ? (
        <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
          <p className="text-sm text-muted-foreground">
            This page is stored as rich HTML. Use Visual or HTML source to edit it. Markdown source editing is available for
            Markdown pages (including imported <code className="text-xs">.md</code> files).
          </p>
          <Markdown text={value} />
        </div>
      ) : markdownPreview ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <Markdown text={value || "*Nothing to preview yet.*"} />
        </div>
      ) : (
        <div className="rounded-xl border border-input bg-card p-3">
          <MarkdownInput
            initialContent={value}
            onChange={onChange}
            placeholder={placeholder}
            aria-label={label}
            rows={16}
          />
        </div>
      )}
    </fieldset>
  );
}

function DefaultMarkdownEditor({
  label,
  value,
  onChange,
  placeholder,
  className,
  defaultMode,
  mentionMembers,
  mentionDocs,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className: string;
  defaultMode: "markdown" | "rich";
  mentionMembers?: WorkspaceMember[];
  mentionDocs?: MentionDoc[];
  disabled: boolean;
}) {
  const [preview, setPreview] = useState(false);
  const mentionsEnabled = mentionMembers !== undefined || mentionDocs !== undefined;
  const [rich, setRich] = useState(() =>
    value && !mentionsEnabled ? isRichText(value) : defaultMode === "rich",
  );

  return (
    <fieldset disabled={disabled} className={cn("min-w-0 flex-1 space-y-2", className)}>
      <legend>{label}</legend>
      <div className="flex gap-3 text-xs">
        <button type="button" onClick={() => setPreview(!preview)}>
          {preview ? "Write" : "Preview"}
        </button>
        {!value && (
          <button type="button" onClick={() => setRich(!rich)}>
            {rich ? "Markdown" : "Rich text"}
          </button>
        )}
      </div>
      {preview ? (
        <Markdown text={value} />
      ) : rich ? (
        <Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}>
          <RichEditor
            initialContent={value}
            onChange={onChange}
            label={label}
            placeholder={placeholder}
            mentionMembers={mentionMembers}
            mentionDocs={mentionDocs}
            disabled={disabled}
            convertMarkdown={mentionsEnabled}
          />
        </Suspense>
      ) : (
        <MarkdownInput initialContent={value} onChange={onChange} placeholder={placeholder} aria-label={label} />
      )}
    </fieldset>
  );
}

export function MarkdownEditor({
  label = "Content",
  value,
  onChange,
  placeholder,
  className = "",
  defaultMode = "markdown",
  variant = "default",
  mentionMembers,
  mentionDocs,
  disabled = false,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  defaultMode?: "markdown" | "rich";
  variant?: "default" | "docs";
  mentionMembers?: WorkspaceMember[];
  mentionDocs?: MentionDoc[];
  disabled?: boolean;
}) {
  const resolvedPlaceholder = placeholder ?? label;
  const shared = {
    label,
    value,
    onChange,
    placeholder: resolvedPlaceholder,
    className,
    defaultMode,
    mentionMembers,
    mentionDocs,
    disabled,
  };

  return variant === "docs" ? <DocsMarkdownEditor {...shared} /> : <DefaultMarkdownEditor {...shared} />;
}

export default MarkdownEditor;
