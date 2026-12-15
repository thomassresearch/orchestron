export function parseNumericInput(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseIntegerInput(value: string, fallback: number): number {
  return Math.round(parseNumericInput(value, fallback));
}
