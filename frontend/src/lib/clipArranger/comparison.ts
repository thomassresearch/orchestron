// Arrangement data consists of JSON records and ordered arrays. An absent optional field
// and an undefined field have the same saved representation.
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function equalContent(a: unknown, b: unknown, ignoreRevisions = false): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, index) => equalContent(value, b[index], ignoreRevisions));
  }
  if (!record(a) || !record(b)) return false;
  const keys = (item: Record<string, unknown>) =>
    Object.keys(item).filter(key => item[key] !== undefined && !(ignoreRevisions && key === "revision"));
  const fields = keys(a);
  return fields.length === keys(b).length && fields.every(key => equalContent(a[key], b[key], ignoreRevisions));
}

/** Session-only fingerprints of musical and transposition dependencies. */
export function contentFingerprint(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) =>
    record(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}
