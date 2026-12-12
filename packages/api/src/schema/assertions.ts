/** Data validation only; plugin execution is not a security sandbox. */
export function record(
  value: unknown,
  name = 'Value',
): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${name} must be an object`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new Error(`${name} must be a plain object`);
}

export function text(
  value: unknown,
  name: string,
  nonblank = false,
): asserts value is string {
  if (typeof value !== 'string' || (nonblank && !value.trim()))
    throw new Error(`${name} must be ${nonblank ? 'a nonblank' : 'a'} string`);
}

export function stringArray(
  value: unknown,
  name: string,
): asserts value is string[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be a string array`);
  for (const item of value) text(item, name);
}

export function member<T extends string | number>(
  value: unknown,
  values: readonly T[],
  name: string,
): asserts value is T {
  if (!values.includes(value as T)) throw new Error(`Invalid ${name}`);
}

export function optionalText(value: unknown, name: string): void {
  if (value !== undefined) text(value, name);
}

export function httpUrl(value: unknown, name = 'URL'): asserts value is string {
  text(value, name, true);
  const url = new URL(value);
  if (
    !/^https?:$/.test(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password
  )
    throw new Error(`${name} must be an HTTP(S) URL without credentials`);
}
