import {
  assertHostPermission,
  canonicalPermissionHost,
  type CompiledHostPermissions,
  type CompiledRequestPolicy,
  httpPermissionTarget,
} from '../schema/host-permissions';

export interface CookieInput {
  readonly name: string;
  readonly value: string;
  readonly path?: string;
  readonly domain?: string;
  readonly version?: string;
  readonly expires?: string;
  readonly secure?: boolean;
  readonly httpOnly?: boolean;
  readonly sameSite?: 'lax' | 'strict' | 'none';
  readonly maxAge?: number;
}
export interface CookieSnapshot extends CookieInput {
  /** Truthfully known only; never inferred from a header-only request URL. */
  readonly hostOnly?: boolean;
}
export interface PreparedCookieWrite {
  readonly url: string;
  readonly header: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
}
export interface CookieCapabilityBindings {
  readArray(
    url: string,
    useWebKit?: boolean,
  ): Promise<readonly CookieSnapshot[]>;
  prepareSet(
    url: string,
    cookie: CookieInput,
    useWebKit?: boolean,
  ): Promise<PreparedCookieWrite>;
  prepareSetFromResponse(
    url: string,
    header: string,
  ): Promise<PreparedCookieWrite>;
  commit(prepared: PreparedCookieWrite): Promise<boolean>;
  flush(): Promise<void>;
}
export interface CookieFacade {
  get(
    url: string,
    useWebKit?: boolean,
  ): Promise<Readonly<Record<string, CookieSnapshot>>>;
  set(url: string, cookie: CookieInput, useWebKit?: boolean): Promise<boolean>;
  setFromResponse(url: string, header: string): Promise<boolean>;
  flush(): Promise<void>;
  removeSessionCookies(options?: {
    iosCookieStore?: 'foundation' | 'webKit' | 'both';
  }): Promise<boolean>;
}

function cookieRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid cookie data');
  return value as Record<string, unknown>;
}

/** Copy supported scalars once; native still owns cookie/date/attribute validity. */
function snapshotCookie(
  value: unknown,
  domain: unknown,
  read: boolean,
): CookieSnapshot {
  try {
    const input = cookieRecord(value);
    const name = input.name;
    const cookieValue = input.value;
    if (typeof name !== 'string' || typeof cookieValue !== 'string')
      throw new Error();
    const result: Record<string, string | boolean | number> = {
      name,
      value: cookieValue,
    };
    for (const key of ['path', 'version', 'expires', 'sameSite'] as const) {
      const field = input[key];
      if (field === undefined) continue;
      if (typeof field !== 'string') throw new Error();
      if (
        key === 'sameSite' &&
        field !== 'lax' &&
        field !== 'strict' &&
        field !== 'none'
      )
        throw new Error();
      result[key] = field;
    }
    const actualDomain = read ? domain : input.domain;
    if (actualDomain !== undefined) {
      if (typeof actualDomain !== 'string') throw new Error();
      result.domain = actualDomain;
    }
    for (const key of read
      ? ['secure', 'httpOnly', 'hostOnly']
      : ['secure', 'httpOnly']) {
      const field = input[key];
      if (field === undefined) continue;
      if (typeof field !== 'boolean') throw new Error();
      result[key] = field;
    }
    const maxAge = input.maxAge;
    if (maxAge !== undefined) {
      if (typeof maxAge !== 'number' || !Number.isSafeInteger(maxAge))
        throw new Error();
      result.maxAge = maxAge;
    }
    return Object.freeze(result) as unknown as CookieSnapshot;
  } catch {
    throw new Error('Invalid cookie data');
  }
}

/** Exact prepared bytes and scope; never carry an original input/native object. */
function snapshotPreparedCookie(value: unknown): PreparedCookieWrite {
  try {
    const input = cookieRecord(value);
    const { url, header, domain, hostOnly, path } = input;
    if (
      typeof url !== 'string' ||
      typeof header !== 'string' ||
      !header ||
      typeof domain !== 'string' ||
      !domain ||
      typeof hostOnly !== 'boolean' ||
      typeof path !== 'string' ||
      !path.startsWith('/')
    )
      throw new Error();
    return Object.freeze({ url, header, domain, hostOnly, path });
  } catch {
    throw new Error('Invalid native cookie preparation');
  }
}

/** Exact-domain checks only; no Set-Cookie parser or private-jar emulation. */
function authorizeCookieDomain(
  rules: CompiledHostPermissions,
  url: string,
  value: unknown,
  hostOnly = false,
  enforceHostPermissions = false,
): void {
  const target = httpPermissionTarget(url);
  try {
    if (typeof value !== 'string') throw new Error();
    let domain = value.startsWith('.') ? value.slice(1) : value;
    if (domain.startsWith('.')) throw new Error();
    // Native cookie parsers may report IPv6 without URL brackets.
    if (!domain.startsWith('[') && (domain.match(/:/g)?.length ?? 0) > 1)
      domain = `[${domain}]`;
    domain = canonicalPermissionHost(domain);
    if (
      domain !== target.host &&
      (hostOnly ||
        target.host.startsWith('[') ||
        /^(?:\d+\.){3}\d+$/.test(target.host) ||
        !target.host.endsWith(`.${domain}`))
    )
      throw new Error();
    if (enforceHostPermissions)
      assertHostPermission(
        rules,
        `${target.scheme}://${domain}:${target.port}/`,
      );
  } catch {
    throw new Error('Cookie domain permission denied');
  }
}

/** Pure policy facade; native bindings and source-generation liveness are injected. */
export function createCookiePolicyFacade(
  bindings: CookieCapabilityBindings,
  capabilities: {
    readonly enforceHostPermissions?: boolean;
    assertActive(): void;
    getRequestPolicy(): CompiledRequestPolicy;
  },
): CookieFacade {
  // TODO(hostPermissions): keep checks opt-in until hosts expose a writable preference.
  const enforceHostPermissions = capabilities.enforceHostPermissions === true;
  function policy(): CompiledHostPermissions {
    capabilities.assertActive();
    if (!enforceHostPermissions) return [];
    const value = capabilities.getRequestPolicy();
    if (value.version !== 1 || !Array.isArray(value.rules))
      throw new Error('Invalid cookie request policy');
    capabilities.assertActive();
    return value.rules;
  }
  function authorize(rules: CompiledHostPermissions, url: string) {
    capabilities.assertActive();
    if (enforceHostPermissions) assertHostPermission(rules, url);
    else httpPermissionTarget(url);
  }
  async function native<T>(
    operation: () => Promise<T>,
    message: string,
  ): Promise<T> {
    try {
      const result = await operation();
      capabilities.assertActive();
      return result;
    } catch {
      capabilities.assertActive();
      throw new Error(message);
    }
  }
  async function write(
    url: string,
    prepare: () => Promise<PreparedCookieWrite>,
  ): Promise<boolean> {
    const rules = policy();
    authorize(rules, url);
    const prepared = snapshotPreparedCookie(
      await native(prepare, 'Cookie preparation failed'),
    );
    authorize(rules, prepared.url);
    const target = httpPermissionTarget(url);
    const actual = httpPermissionTarget(prepared.url);
    if (
      actual.scheme !== target.scheme ||
      actual.host !== target.host ||
      actual.port !== target.port
    )
      throw new Error('Native cookie preparation changed request origin');
    authorizeCookieDomain(
      rules,
      prepared.url,
      prepared.domain,
      prepared.hostOnly,
      enforceHostPermissions,
    );
    capabilities.assertActive();
    // The native mutation may finish after revocation; no rollback is promised.
    const result = await native(
      () => bindings.commit(prepared),
      'Cookie mutation failed',
    );
    if (typeof result !== 'boolean')
      throw new Error('Invalid native cookie mutation result');
    return result;
  }
  return Object.freeze({
    set: Object.freeze(
      async (url: string, cookie: CookieInput, useWebKit?: boolean) => {
        capabilities.assertActive();
        if (useWebKit !== undefined && typeof useWebKit !== 'boolean')
          throw new Error('Invalid cookie store option');
        const input = snapshotCookie(cookie, undefined, false);
        capabilities.assertActive();
        return write(url, () => bindings.prepareSet(url, input, useWebKit));
      },
    ),
    get: Object.freeze(async (url: string, useWebKit?: boolean) => {
      if (useWebKit !== undefined && typeof useWebKit !== 'boolean')
        throw new Error('Invalid cookie store option');
      const rules = policy();
      authorize(rules, url);
      const result = await native(
        () => bindings.readArray(url, useWebKit),
        'Cookie read failed',
      );
      const entries: { value: unknown; domain: unknown }[] = [];
      try {
        if (!Array.isArray(result)) throw new Error();
        for (let index = 0; index < result.length; index++) {
          const value = cookieRecord(result[index]);
          const domain = value.domain;
          if (domain !== undefined)
            authorizeCookieDomain(
              rules,
              url,
              domain,
              false,
              enforceHostPermissions,
            );
          entries.push({ value, domain });
        }
      } catch {
        capabilities.assertActive();
        throw new Error('Invalid or unauthorized native cookie read result');
      }
      capabilities.assertActive();
      const cookies: Record<string, CookieSnapshot> = {};
      for (const entry of entries) {
        const cookie = snapshotCookie(entry.value, entry.domain, true);
        Object.defineProperty(cookies, cookie.name, {
          value: cookie,
          enumerable: true,
          configurable: true,
        });
      }
      capabilities.assertActive();
      return Object.freeze(cookies);
    }),
    setFromResponse: Object.freeze(async (url: string, header: string) => {
      if (typeof header !== 'string') throw new Error('Invalid cookie header');
      return write(url, () => bindings.prepareSetFromResponse(url, header));
    }),
    flush: Object.freeze(async (): Promise<void> => {
      policy();
      await native(() => bindings.flush(), 'Cookie flush failed');
    }),
    removeSessionCookies: Object.freeze(async (): Promise<never> => {
      capabilities.assertActive();
      throw new Error(
        'Global session-cookie deletion is not available to plugins',
      );
    }),
  });
}
