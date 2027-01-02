import { useEffect } from "react";

interface DocumentMetaOptions {
  title: string;
  description?: string;
  canonicalPath?: string;
  robots?: string;
  ogType?: "website" | "article";
  ogImage?: string;
}

function upsertMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

function upsertCanonical(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.appendChild(link);
  }
  link.href = href;
}

export function useDocumentMeta({
  title,
  description,
  canonicalPath,
  robots,
  ogType,
  ogImage,
}: DocumentMetaOptions) {
  useEffect(() => {
    document.title = title;
    upsertMeta("property", "og:title", title);
    upsertMeta("name", "twitter:title", title);
    if (description) {
      upsertMeta("name", "description", description);
      upsertMeta("property", "og:description", description);
      upsertMeta("name", "twitter:description", description);
    }
    if (ogType) {
      upsertMeta("property", "og:type", ogType);
    }
    if (ogImage) {
      const resolvedImage = new URL(ogImage, window.location.origin).href;
      upsertMeta("property", "og:image", resolvedImage);
      upsertMeta("name", "twitter:image", resolvedImage);
    }
    if (robots) {
      upsertMeta("name", "robots", robots);
    }
    if (canonicalPath !== undefined) {
      const resolvedUrl = new URL(canonicalPath, window.location.origin).href;
      upsertCanonical(resolvedUrl);
      upsertMeta("property", "og:url", resolvedUrl);
    }
  }, [title, description, canonicalPath, robots, ogType, ogImage]);
}
