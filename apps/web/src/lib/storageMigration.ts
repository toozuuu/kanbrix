/**
 * Reads `key` from localStorage. If it is missing, falls back to `legacyKey`
 * (the pre-Kanbrix `rusttrack-*` name) and migrates the value to `key`.
 * Storage errors are swallowed and treated as "no value".
 */
export function readMigratedItem(key: string, legacyKey: string): string | null {
  try {
    const current = localStorage.getItem(key);
    if (current !== null) return current;
    const legacy = localStorage.getItem(legacyKey);
    if (legacy === null) return null;
    localStorage.setItem(key, legacy);
    localStorage.removeItem(legacyKey);
    return legacy;
  } catch {
    return null;
  }
}
