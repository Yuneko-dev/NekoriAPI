/** Clone untrusted JSON without evaluating getters, plugin code or custom prototypes. */
export function plainJson(value: unknown): unknown {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  const ancestors = new Set<object>();
  function clone(input: unknown, depth: number): unknown {
    if (depth > 100) throw new Error('Catalog JSON is too deeply nested');
    if (
      input === null ||
      typeof input === 'string' ||
      typeof input === 'boolean'
    )
      return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (typeof input !== 'object')
      throw new Error('Catalog data must be plain JSON');
    const prototype = Object.getPrototypeOf(input);
    if (
      Array.isArray(input)
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    )
      throw new Error('Catalog data must be plain JSON');
    if (ancestors.has(input)) throw new Error('Catalog JSON contains a cycle');
    if (Object.getOwnPropertySymbols(input).length)
      throw new Error('Catalog data must be plain JSON');
    if (
      Array.isArray(input) &&
      (Object.keys(input).length !== input.length ||
        Object.keys(input).some((key, index) => key !== String(index)))
    )
      throw new Error('Catalog arrays must contain every JSON item');
    ancestors.add(input);
    const output: Record<string, unknown> | unknown[] = Array.isArray(input)
      ? []
      : {};
    for (const key of Object.keys(input)) {
      const descriptor = Object.getOwnPropertyDescriptor(input, key)!;
      if (!('value' in descriptor))
        throw new Error('Catalog data cannot contain getters');
      Object.defineProperty(output, key, {
        value: clone(descriptor.value, depth + 1),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    ancestors.delete(input);
    return output;
  }
  return clone(parsed, 0);
}
