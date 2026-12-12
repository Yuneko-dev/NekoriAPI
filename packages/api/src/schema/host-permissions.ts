/** Portable JSON rules for managed HTTP(S) capabilities, not a network sandbox. */
export interface HttpPermissionRule {
  readonly scheme: 'http' | 'https' | '*';
  readonly host: string;
  readonly subdomains: boolean;
  /** Null matches all ports; strings retain Chromium's literal pattern-port token. */
  readonly port: string | null;
}
export type CompiledHostPermissions = readonly HttpPermissionRule[];
export interface CompiledRequestPolicy {
  readonly version: 1;
  readonly rules: CompiledHostPermissions;
}
export interface HttpPermissionTarget {
  readonly scheme: 'http' | 'https';
  readonly host: string;
  readonly port: string;
}

function invalidPattern(): never {
  throw new Error('Invalid HTTP(S) host permission match pattern');
}
function isIpHost(host: string): boolean {
  return host.startsWith('[') || /^(?:\d+\.){3}\d+$/.test(host);
}

/** Comparison key only: never use this to rewrite source URLs or opaque paths. */
export function canonicalPermissionHost(value: string): string {
  try {
    if (
      typeof value !== 'string' ||
      !value ||
      // eslint-disable-next-line no-control-regex
      /[\s\u0000-\u001f\u007f/\\?#@*]/.test(value) ||
      (value.startsWith('[')
        ? !/^\[[^[\]]+\]$/.test(value)
        : value.includes(':'))
    )
      throw new Error();
    const url = new URL(`http://${value}/`);
    if (url.username || url.password || url.port || url.pathname !== '/')
      throw new Error();
    let host = url.hostname.replace(/\.+$/, '');
    if (!host || host.includes('*')) throw new Error();
    // Removing trailing dots may expose an invalid numeric hostname.
    host = new URL(`http://${host}/`).hostname;
    if (!host) throw new Error();
    return host;
  } catch {
    throw new Error('Invalid HTTP(S) permission hostname');
  }
}

/** Reject non-HTTP URLs/credentials without echoing authored URLs in errors. */
export function httpPermissionTarget(value: string): HttpPermissionTarget {
  try {
    // eslint-disable-next-line no-control-regex
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value))
      throw new Error();
    const url = new URL(value);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password
    )
      throw new Error();
    const scheme = url.protocol === 'http:' ? 'http' : 'https';
    return Object.freeze({
      scheme,
      host: canonicalPermissionHost(url.hostname),
      port: url.port || (scheme === 'http' ? '80' : '443'),
    });
  } catch {
    throw new Error('Expected an HTTP(S) permission URL without credentials');
  }
}

/** HTTP(S) subset of Chrome MV3 patterns. Required paths do not restrict hosts. */
export function parseHostPermission(value: unknown): HttpPermissionRule {
  if (value === '<all_urls>')
    return Object.freeze({
      scheme: '*',
      host: '*',
      subdomains: false,
      port: null,
    });
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value))
    invalidPattern();
  const match = /^(http|https|\*):\/\/([^/]+)(\/.*)$/s.exec(value);
  if (!match) invalidPattern();
  const scheme = match[1] as HttpPermissionRule['scheme'];
  const authority = match[2];
  let host = authority;
  let port: string | null = null;
  let portToken: string | undefined;
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end < 0) invalidPattern();
    host = authority.slice(0, end + 1);
    if (end + 1 < authority.length) {
      if (authority[end + 1] !== ':') invalidPattern();
      portToken = authority.slice(end + 2);
    }
  } else {
    const colon = authority.indexOf(':');
    if (colon !== -1) {
      host = authority.slice(0, colon);
      portToken = authority.slice(colon + 1);
    }
  }
  if (portToken !== undefined && portToken !== '*') {
    if (
      scheme === '*' ||
      !/^[+-]?\d+$/.test(portToken) ||
      Number(portToken) < 0 ||
      Number(portToken) > 65535
    )
      invalidPattern();
    port = portToken;
  }
  let subdomains = false;
  if (host !== '*') {
    subdomains = host.startsWith('*.');
    host = canonicalPermissionHost(subdomains ? host.slice(2) : host);
    // Chromium accepts the wildcard syntax but never suffix-matches IP targets.
    if (isIpHost(host)) subdomains = false;
  }
  return Object.freeze({ scheme, host, subdomains, port });
}

/** Preserve declaration absence; copy indexed strings without authored helpers. */
export function snapshotHostPermissions(
  value: unknown,
): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value))
    throw new Error('hostPermissions must be an array');
  const result: string[] = [];
  const seen = new Set<string>();
  const length = value.length;
  for (let index = 0; index < length; index++) {
    const permission: unknown = value[index];
    parseHostPermission(permission);
    // parseHostPermission only accepts strings; do not coerce authored objects.
    const text = permission as string;
    if (seen.has(text)) throw new Error('Duplicate host permission');
    seen.add(text);
    result.push(text);
  }
  return Object.freeze(result);
}

/** Declared patterns add to the two current origins; no grants are carried across loads. */
export function compileHostPermissions(
  declared: readonly string[] | undefined,
  baseUrl: string,
  resolvedBaseUrl?: string,
): CompiledHostPermissions {
  const permissions = snapshotHostPermissions(declared) ?? [];
  const result = permissions.map(parseHostPermission);
  for (const url of [baseUrl, resolvedBaseUrl]) {
    if (!url || matchesHostPermissions(result, url)) continue;
    try {
      const target = httpPermissionTarget(url);
      result.push(Object.freeze({ ...target, subdomains: false }));
    } catch {
      // Historical invalid URLs are metadata, never implicit permissions.
    }
  }
  return Object.freeze(result);
}

/** Canonical native transport; no patterns, fallback URLs or source provenance. */
export function compileRequestPolicy(
  declared: readonly string[] | undefined,
  baseUrl: string,
  resolvedBaseUrl?: string,
): CompiledRequestPolicy {
  return Object.freeze({
    version: 1,
    rules: compileHostPermissions(declared, baseUrl, resolvedBaseUrl),
  });
}

export function matchesHostPermissions(
  rules: CompiledHostPermissions,
  url: string,
): boolean {
  let target: HttpPermissionTarget;
  try {
    target = httpPermissionTarget(url);
  } catch {
    return false;
  }
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index];
    if (rule.scheme !== '*' && rule.scheme !== target.scheme) continue;
    if (rule.port !== null && rule.port !== target.port) continue;
    if (
      rule.host === '*' ||
      rule.host === target.host ||
      (rule.subdomains &&
        !isIpHost(target.host) &&
        target.host.endsWith(`.${rule.host}`))
    )
      return true;
  }
  return false;
}

export function assertHostPermission(
  rules: CompiledHostPermissions,
  url: string,
): void {
  if (!matchesHostPermissions(rules, url))
    throw new Error('Host permission denied');
}
