import type { InputValue, JsonValue, Values } from '../sdk/input-types';
import { record, stringArray } from './assertions';

/** Detached JSON clone: never assign authored keys through Object.prototype setters. */
export function cloneJsonValue(value: unknown, freeze = false): JsonValue {
  const ancestors = new Set<object>();
  const clone = (input: unknown, depth: number): JsonValue => {
    if (depth > 100) throw new Error('JSON nesting exceeds 100 levels');
    if (
      input === null ||
      typeof input === 'string' ||
      typeof input === 'boolean'
    )
      return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (typeof input !== 'object' || input === null)
      throw new Error('Expected JSON data');
    if (ancestors.has(input))
      throw new Error('JSON data must not contain cycles');
    ancestors.add(input);
    try {
      if (Object.getOwnPropertySymbols(input).length)
        throw new Error('JSON symbol keys are unsupported');
      if (Array.isArray(input)) {
        const result: JsonValue[] = [];
        for (let i = 0; i < input.length; i++) {
          const descriptor = Object.getOwnPropertyDescriptor(input, String(i));
          if (!descriptor || !('value' in descriptor))
            throw new Error('JSON arrays must contain data elements');
          result.push(clone(descriptor.value, depth + 1));
        }
        return freeze ? Object.freeze(result) : result;
      }
      record(input, 'JSON value');
      const result: Record<string, JsonValue> = {};
      for (const key of Object.keys(input)) {
        const descriptor = Object.getOwnPropertyDescriptor(input, key)!;
        if (!('value' in descriptor))
          throw new Error('JSON accessors are unsupported');
        Object.defineProperty(result, key, {
          value: clone(descriptor.value, depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return freeze ? Object.freeze(result) : result;
    } finally {
      ancestors.delete(input);
    }
  };
  return clone(value, 0);
}

export function validateInputValue(
  value: unknown,
): asserts value is InputValue {
  if (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return;
  if (Array.isArray(value)) {
    stringArray(value, 'Input value');
    return;
  }
  record(value, 'Input value');
  if (Object.keys(value).some(key => key !== 'include' && key !== 'exclude'))
    throw new Error('Invalid exclusions shape');
  stringArray(value.include, 'Included values');
  stringArray(value.exclude, 'Excluded values');
  if (
    new Set(value.include).size !== value.include.length ||
    new Set(value.exclude).size !== value.exclude.length
  )
    throw new Error('Duplicate exclusion values');
  if (value.include.some(item => (value.exclude as string[]).includes(item)))
    throw new Error('Include/exclude overlap');
}

export function snapshotValues(value: unknown): Values {
  record(value, 'Values');
  const snapshot = cloneJsonValue(value, true);
  record(snapshot, 'Values');
  for (const item of Object.values(snapshot)) validateInputValue(item);
  return snapshot as Values;
}
