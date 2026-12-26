import type { RateLimitRule } from '../sdk/plugin-types';
import { record } from './assertions';

/** A private snapshot keeps changes to author-owned objects out of active windows. */
export function readRateLimits(value: unknown) {
  if (!Array.isArray(value)) {
    // Observe rejected promises from accidentally async factories.
    if (value instanceof Promise) void value.catch(() => undefined);
    throw new Error('rateLimits must be a synchronous array of rules');
  }
  return Array.from(value, (item: unknown) => {
    record(item, 'Rate limit rule');
    const { permits, periodMs = 1000, intervalMs = 0, match } = item;
    if (
      typeof permits !== 'number' ||
      !Number.isSafeInteger(permits) ||
      permits < 1
    )
      throw new Error('Rate limit permits must be a positive integer');
    if (match !== undefined && typeof match !== 'function')
      throw new Error('Rate limit match must be a function');
    return {
      permits,
      periodMs: duration(periodMs, 'periodMs', 1),
      intervalMs: duration(intervalMs, 'intervalMs', 0),
      match: match as RateLimitRule['match'],
    };
  });
}

function duration(value: unknown, name: string, min: number) {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > 2_147_483_647
  )
    throw new Error(
      `Rate limit ${name} must be an integer in ${min}..2147483647`,
    );
  return value;
}
