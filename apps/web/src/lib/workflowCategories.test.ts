import { describe, expect, it } from "vitest";
import {
  BUILTIN_CATEGORY_BUCKETS,
  categoryBucket,
  categoryColorClass,
  defaultWorkflowCategories,
  workflowCategories,
} from "./workflowCategories";

describe("workflowCategories", () => {
  it("returns built-in defaults when configuration has no categories", () => {
    const defaults = defaultWorkflowCategories();
    expect(defaults).toHaveLength(BUILTIN_CATEGORY_BUCKETS.length);
    expect(workflowCategories(null)).toEqual(defaults);
    expect(workflowCategories({ categories: [] })).toEqual(defaults);
  });

  it("normalizes custom categories and falls back invalid buckets to Todo", () => {
    const cats = workflowCategories({
      categories: [
        { name: "QA", bucket: "InReview" },
        { name: "Custom", bucket: "Unknown" as never },
      ],
    });
    expect(cats).toEqual([
      { name: "QA", bucket: "InReview" },
      { name: "Custom", bucket: "Todo" },
    ]);
  });

  it("resolves category buckets and color classes", () => {
    const cfg = { categories: [{ name: "QA", bucket: "InReview" as const }] };
    expect(categoryBucket("QA", cfg)).toBe("InReview");
    expect(categoryBucket("Done", cfg)).toBe("Done");
    expect(categoryBucket("Nonexistent", cfg)).toBe("Todo");

    expect(categoryColorClass("Backlog")).toBe("bg-slate-400");
    expect(categoryColorClass("Todo")).toBe("bg-blue-500");
    expect(categoryColorClass("InProgress")).toBe("bg-amber-500");
    expect(categoryColorClass("InReview")).toBe("bg-purple-500");
    expect(categoryColorClass("Done")).toBe("bg-emerald-500");
  });
});
