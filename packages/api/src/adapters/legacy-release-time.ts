import dayjs from 'dayjs';

import { isReleasedAt } from '../schema/dates';

/** Match LNReader's Day.js validity check; unparseable labels cannot produce canonical instants. */
export function legacyReleaseTime(value: unknown): {
  releasedAt?: string;
  releaseLabel?: string;
} {
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    const parsed = dayjs(value);
    if (parsed.isValid()) {
      const releasedAt = parsed.toISOString();
      if (isReleasedAt(releasedAt)) return { releasedAt };
    }
  } catch {
    // Unknown source text is not a chapter-operation failure or an inferred current date.
  }
  return { releaseLabel: value };
}
