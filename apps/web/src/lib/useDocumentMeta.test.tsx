import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useDocumentMeta } from "./useDocumentMeta";

function TestMeta(props: Parameters<typeof useDocumentMeta>[0]) {
  useDocumentMeta(props);
  return null;
}

describe("useDocumentMeta", () => {
  it("sets title, description, canonical link, robots, and Open Graph tags", () => {
    render(
      <TestMeta
        title="Service Desk | Kanbrix"
        description="Self-hosted ITSM and CMDB"
        canonicalPath="/service-desk"
        robots="index, follow"
        ogType="article"
        ogImage="/guide/09-service-desk.png"
      />,
    );

    expect(document.title).toBe("Service Desk | Kanbrix");
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      "content",
      "Self-hosted ITSM and CMDB",
    );
    expect(document.querySelector('meta[property="og:type"]')).toHaveAttribute(
      "content",
      "article",
    );
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute(
      "content",
      "index, follow",
    );
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toContain(
      "/service-desk",
    );
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute("content")).toContain(
      "/guide/09-service-desk.png",
    );
  });
});
