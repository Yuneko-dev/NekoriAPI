/** Serialized host metadata, separate from the broader author-side request input. */
export interface CanonicalImageRequestInit {
  readonly method?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

/** Match RN header value coercion without retaining a plugin's header objects. */
export function imageRequest(value: unknown, userAgent?: () => string) {
  const request = value as
    | { headers?: unknown; method?: unknown; body?: unknown }
    | null
    | undefined;
  const source = request?.headers;
  const method = request?.method;
  const body = request?.body;
  const headers: Record<string, string> = {};
  const addHeader = (entry: unknown, name: unknown) => {
    let headerName: string;
    let headerValue: string;
    try {
      headerName = String(name);
      headerValue = String(entry);
    } catch {
      throw new TypeError('Image header must be convertible to a string');
    }
    Object.defineProperty(headers, headerName, {
      value: headerValue,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  };
  const headerSource = source as
    | { forEach?: unknown; get?: unknown }
    | null
    | undefined;
  const forEach = headerSource?.forEach;
  if (
    typeof forEach === 'function' &&
    typeof headerSource?.get === 'function'
  ) {
    forEach.call(source, addHeader);
  } else if (source) {
    for (const [name, entry] of Object.entries(source)) addHeader(entry, name);
  }
  if (
    !Object.keys(headers).some(name => name.toLowerCase() === 'user-agent') &&
    userAgent
  )
    addHeader(userAgent(), 'User-Agent');
  // Keep adapter-owned request defaults mutable; only public snapshots are frozen.
  return {
    ...(typeof method === 'string' ? { method } : {}),
    ...(typeof body === 'string' ? { body } : {}),
    headers,
  };
}

/** Freeze only a fresh metadata copy, never a legacy receiver's mutable defaults. */
export function snapshotImageRequest(
  value: unknown,
  userAgent?: () => string,
): CanonicalImageRequestInit {
  const request = imageRequest(value, userAgent);
  Object.freeze(request.headers);
  return Object.freeze(request);
}
