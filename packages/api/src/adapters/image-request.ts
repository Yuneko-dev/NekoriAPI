/** Native metadata must serialize headers while preserving case-insensitive UA overrides. */
export function imageRequest(value: any, userAgent?: () => string) {
  const source = value?.headers;
  const headers: Record<string, string> = {};
  if (
    source &&
    typeof source.forEach === 'function' &&
    typeof source.get === 'function'
  ) {
    source.forEach((entry: string, name: string) =>
      Object.defineProperty(headers, name, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      }),
    );
  } else if (source) {
    for (const [name, entry] of Object.entries(source))
      Object.defineProperty(headers, name, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }
  if (
    !Object.keys(headers).some(name => name.toLowerCase() === 'user-agent') &&
    userAgent
  )
    headers['User-Agent'] = userAgent();
  return { ...value, headers };
}
