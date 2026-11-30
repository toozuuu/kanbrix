import MarkdownInput from "./ui/MarkdownEditor";
import {lazy,Suspense,useState,type ComponentProps} from "react";
import ReactMarkdown from "react-markdown";
import {MarkdownRenderer} from "./ui/MarkdownRenderer";
import {ProjectSpinner} from "./ui/ProjectSpinner";
import type {WorkspaceMember} from "../types";
import {isRichText} from "../lib/richText";
const RichEditor=lazy(()=>import("./RichText"));

export function CompactRichEditor(props: Omit<ComponentProps<typeof RichEditor>, "compact" | "convertMarkdown">) {
  return (
    <Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}>
      <RichEditor {...props} compact convertMarkdown />
    </Suspense>
  );
}
export function Markdown({text,className=""}:{text:string;className?:string}){
  return <div className={className+" space-y-2 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_pre]:overflow-auto [&_pre]:bg-secondary [&_pre]:p-2 [&_a]:underline"}>
    {isRichText(text)?<MarkdownRenderer content={text}/>:<ReactMarkdown skipHtml>{text}</ReactMarkdown>}
  </div>;
}
export function MarkdownEditor({label="Content",value,onChange,placeholder,className="",defaultMode="markdown",mentionMembers,disabled=false}:{label?:string;value:string;onChange:(v:string)=>void;placeholder?:string;className?:string;defaultMode?:"markdown"|"rich";mentionMembers?:WorkspaceMember[];disabled?:boolean}){
  const [preview,setPreview]=useState(false);
  const [rich,setRich]=useState(()=>value && mentionMembers === undefined ? isRichText(value) : defaultMode === "rich");
  return <fieldset disabled={disabled} className={"min-w-0 flex-1 space-y-2 "+className}><legend>{label}</legend>
    <div className="flex gap-3 text-xs"><button type="button" onClick={()=>setPreview(!preview)}>{preview?"Write":"Preview"}</button>
    {!value && <button type="button" onClick={()=>setRich(!rich)}>{rich?"Markdown":"Rich text"}</button>}</div>
    {preview?<Markdown text={value}/>:rich?<Suspense fallback={<ProjectSpinner size="sm" message="Loading editor…" />}><RichEditor initialContent={value} onChange={onChange} label={label} placeholder={placeholder??label} mentionMembers={mentionMembers} disabled={disabled} convertMarkdown={mentionMembers !== undefined}/></Suspense>:
      <MarkdownInput initialContent={value} onChange={onChange} placeholder={placeholder??label}/>}
  </fieldset>;
}
export default MarkdownEditor;
