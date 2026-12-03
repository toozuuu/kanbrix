export interface DuplicateCandidate {
  id: string;
  identifier: string;
  title: string;
  status_name?: string;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
  "in", "is", "it", "of", "on", "or", "that", "the", "to", "with",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word));
}

export function findSimilarIssues<T extends DuplicateCandidate>(
  draftTitle: string,
  existing: readonly T[],
  limit = 3,
): T[] {
  const normalized = draftTitle.trim().toLowerCase();
  if (normalized.length < 4) return [];

  const queryTokens = new Set(tokenize(normalized));
  if (queryTokens.size === 0) return [];

  const scored: Array<{ item: T; score: number }> = [];

  for (const item of existing) {
    const targetLower = item.title.trim().toLowerCase();
    if (!targetLower) continue;

    let score = 0;
    if (targetLower.includes(normalized) || normalized.includes(targetLower)) {
      score = 0.9;
    } else {
      const targetTokens = new Set(tokenize(targetLower));
      if (targetTokens.size === 0) continue;

      let overlap = 0;
      for (const token of queryTokens) {
        if (targetTokens.has(token)) {
          overlap += 1;
        } else {
          for (const candidate of targetTokens) {
            if (candidate.startsWith(token) || token.startsWith(candidate)) {
              overlap += 0.6;
              break;
            }
          }
        }
      }
      const union = queryTokens.size + targetTokens.size - Math.min(overlap, queryTokens.size);
      const jaccard = union > 0 ? overlap / union : 0;
      const queryCoverage = overlap >= 2 ? (overlap / queryTokens.size) * 0.65 : 0;
      score = Math.max(jaccard, queryCoverage);
    }

    if (score >= 0.35) {
      scored.push({ item, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}
