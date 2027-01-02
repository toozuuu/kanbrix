/**
 * Makes React DOM reconciliation safe when users enable native browser
 * translation (Chrome Translate, Edge Translate, Safari Translate, Firefox
 * Translate, or Google Translate extensions).
 *
 * Browser translators wrap live Text nodes inside `<font>` elements, which
 * breaks React's `Node.prototype.removeChild` and `Node.prototype.insertBefore`
 * calls with `DOMException: NotFoundError`. Guarding those two methods and
 * marking code/keyboard/diagram elements with `translate="no"` keeps both the
 * live app and translated text stable without losing updates.
 */

const PATCH_FLAG = "__kanbrixBrowserTranslateSafe";
const NO_TRANSLATE_SELECTOR = "code, pre, kbd, samp, var, .cm-editor, .mermaid";

function isBrowserTranslateWrapper(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  return (
    tag === "FONT" ||
    el.hasAttribute("data-translated") ||
    el.classList.contains("goog-te-banner-frame")
  );
}

function findDirectChildAncestor(parent: Node, target: Node): Node | null {
  let cursor: Node | null = target;
  while (cursor?.parentNode) {
    if (cursor.parentNode === parent) {
      return cursor;
    }
    cursor = cursor.parentNode;
  }
  return null;
}

function protectElement(el: Element) {
  if (!el.hasAttribute("translate")) {
    el.setAttribute("translate", "no");
  }
  el.classList.add("notranslate");
}

function protectSubtree(root: Node) {
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) {
    return;
  }
  if (root.nodeType === Node.ELEMENT_NODE) {
    const el = root as Element;
    if (el.matches(NO_TRANSLATE_SELECTOR)) {
      protectElement(el);
    }
  }
  if ("querySelectorAll" in root) {
    const matches = (root as ParentNode).querySelectorAll(NO_TRANSLATE_SELECTOR);
    for (const el of matches) {
      protectElement(el);
    }
  }
}

export function isBrowserTranslated(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  return (
    root.classList.contains("translated-ltr") ||
    root.classList.contains("translated-rtl") ||
    root.hasAttribute("data-translated")
  );
}

export function installBrowserTranslateSafety(): () => void {
  if (typeof window === "undefined" || typeof Node === "undefined") {
    return () => {};
  }
  const win = window as unknown as Record<string, unknown>;
  if (win[PATCH_FLAG]) {
    return () => {};
  }

  const origRemoveChild = Node.prototype.removeChild;
  const origInsertBefore = Node.prototype.insertBefore;

  Node.prototype.removeChild = function removeChildSafe<T extends Node>(child: T): T {
    if (child && child.parentNode !== this) {
      const ancestor = findDirectChildAncestor(this, child);
      if (ancestor && isBrowserTranslateWrapper(ancestor)) {
        // Browser translator wrapped `child` inside `<font>` under `this`.
        // Remove the child from its wrapper, and clean up the empty wrapper.
        if (child.parentNode) {
          origRemoveChild.call(child.parentNode, child);
        }
        if (ancestor.childNodes.length === 0 || (ancestor.textContent ?? "") === "") {
          origRemoveChild.call(this, ancestor);
        }
        return child;
      }
      return child;
    }
    return origRemoveChild.call(this, child) as T;
  };

  Node.prototype.insertBefore = function insertBeforeSafe<T extends Node>(
    newNode: T,
    referenceNode: Node | null,
  ): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      const ancestor = findDirectChildAncestor(this, referenceNode);
      if (ancestor) {
        return origInsertBefore.call(this, newNode, ancestor) as T;
      }
      return origInsertBefore.call(this, newNode, null) as T;
    }
    return origInsertBefore.call(this, newNode, referenceNode) as T;
  };

  let observer: MutationObserver | null = null;
  if (typeof document !== "undefined") {
    protectSubtree(document);
    if (typeof MutationObserver !== "undefined" && document.documentElement) {
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const added of mutation.addedNodes) {
            protectSubtree(added);
          }
        }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }
  }

  win[PATCH_FLAG] = true;

  return () => {
    Node.prototype.removeChild = origRemoveChild;
    Node.prototype.insertBefore = origInsertBefore;
    observer?.disconnect();
    delete win[PATCH_FLAG];
  };
}
