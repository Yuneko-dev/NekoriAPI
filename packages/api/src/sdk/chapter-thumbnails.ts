/** Shared display bounds, matching Mihon's chapter thumbnail contract. */
export function normalizeThumbnailAspectRatio(value: unknown = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    throw new Error(
      'Chapter cover aspect ratio must be a positive finite number',
    );
  return Math.min(2, Math.max(0.5, value));
}
