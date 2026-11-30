import type { Configuration } from "../types/configuration";

export const BUILTIN_CATEGORY_BUCKETS = [
  "Backlog",
  "Todo",
  "InProgress",
  "InReview",
  "Done",
] as const;

export type CategoryBucket = (typeof BUILTIN_CATEGORY_BUCKETS)[number];

export type WorkflowCategoryOption = {
  name: string;
  bucket: CategoryBucket;
};

export function defaultWorkflowCategories(): WorkflowCategoryOption[] {
  return BUILTIN_CATEGORY_BUCKETS.map(name => ({ name, bucket: name }));
}

export function workflowCategories(
  cfg?: Pick<Configuration, "categories"> | null,
): WorkflowCategoryOption[] {
  const list = cfg?.categories;
  if (!list?.length) return defaultWorkflowCategories();
  return list.map(item => ({
    name: item.name,
    bucket: (BUILTIN_CATEGORY_BUCKETS.includes(item.bucket as CategoryBucket)
      ? item.bucket
      : "Todo") as CategoryBucket,
  }));
}

export function categoryBucket(
  categoryName: string,
  cfg?: Pick<Configuration, "categories"> | null,
): CategoryBucket {
  const match = workflowCategories(cfg).find(item => item.name === categoryName);
  if (match) return match.bucket;
  if (BUILTIN_CATEGORY_BUCKETS.includes(categoryName as CategoryBucket)) {
    return categoryName as CategoryBucket;
  }
  return "Todo";
}

export function categoryColorClass(bucket: CategoryBucket): string {
  switch (bucket) {
    case "Backlog":
      return "bg-slate-400";
    case "Todo":
      return "bg-blue-500";
    case "InProgress":
      return "bg-amber-500";
    case "InReview":
      return "bg-purple-500";
    case "Done":
      return "bg-emerald-500";
    default:
      return "bg-muted-foreground";
  }
}
