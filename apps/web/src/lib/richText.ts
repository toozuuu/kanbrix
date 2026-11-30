import DOMPurify from "dompurify";

export function isRichText(value: string) {
  return /^<(div|p|h[1-6]|ul|ol|blockquote|pre|table|hr|br|a|img|video|strong|b|em|i|u|s|mark|code)(\s|\/?>)/i.test(value.trimStart());
}

export function sanitizeRichText(content: string) {
  const fragment = DOMPurify.sanitize(content, {
    ALLOWED_TAGS: [
      "div", "p", "br", "strong", "b", "em", "i", "u", "s", "strike",
      "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote",
      "code", "pre", "a", "img", "video", "source", "table", "thead", "tbody", "tr", "th", "td",
      "del", "ins", "mark", "hr", "span",
    ],
    ALLOWED_ATTR: [
      "href", "src", "alt", "title", "class", "align", "colspan", "rowspan", "start",
      "controls", "preload", "type", "width", "height", "data-mention-id",
    ],
    ADD_DATA_URI_TAGS: ["img", "video", "source"],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });

  // Code-language classes are part of the editor's storage format.
  fragment.querySelectorAll("[class]").forEach(node => {
    const language = node.tagName === "CODE" &&
      [...node.classList].find(token => /^language-[a-z0-9_-]+$/i.test(token));
    if (language) node.className = language;
    else node.removeAttribute("class");
  });
  fragment.querySelectorAll("[data-mention-id]").forEach(node => {
    if (node.tagName !== "SPAN" || !/^[a-z0-9_-]{1,64}$/i.test(node.getAttribute("data-mention-id") ?? "")) {
      node.removeAttribute("data-mention-id");
    }
  });
  const wrapper = document.createElement("div");
  wrapper.append(fragment);
  return wrapper.innerHTML;
}
