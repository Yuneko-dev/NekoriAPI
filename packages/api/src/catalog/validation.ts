import { httpUrl, member, record, text } from '../schema/assertions';
import { assertRelativeAssetPath } from '../schema/assets';
import { snapshotHostPermissions } from '../schema/host-permissions';
import {
  ContentType,
  ContentWarning,
  OutputTarget,
  PluginLanguage,
} from '../sdk/enums';
import type { CanonicalCatalogEntry } from './types';

export function identity(entry: Record<string, unknown>) {
  for (const field of ['id', 'name', 'version'])
    text(entry[field], field, true);
  const id = entry.id as string;
  assertRelativeAssetPath(id);
  if (id.includes('/'))
    throw new Error('Plugin id must be one safe path component');
  return { id, name: entry.name as string, version: entry.version as string };
}

export function legacyVersion(entry: Record<string, unknown>): void {
  if (
    entry.minApiVersion != null &&
    (!Number.isInteger(entry.minApiVersion) || Number(entry.minApiVersion) < 1)
  )
    throw new Error('minApiVersion must be a positive integer');
  // The host ceiling belongs to executable plugin load, not repository discovery.
}

export function policies(entry: Record<string, unknown>, legacy: boolean) {
  const type = legacy ? entry.contentType : entry.defaultContentType;
  const warning = entry.contentWarning;
  if (!legacy) {
    if (type !== undefined)
      member(type, Object.values(ContentType), 'default content type');
    if (warning !== undefined) member(warning, [0, 1, 2, 3], 'content warning');
  }
  return {
    defaultContentType: Object.values(ContentType).includes(type as ContentType)
      ? (type as ContentType)
      : ContentType.Novel,
    contentWarning: [0, 1, 2, 3].includes(warning as number)
      ? (warning as ContentWarning)
      : ContentWarning.Unspecified,
  };
}

/** Strict authored catalog validation never supplies invented permissions or language. */
function authored(entry: Record<string, unknown>): void {
  member(entry.lang, Object.values(PluginLanguage), 'plugin language');
  snapshotHostPermissions(entry.hostPermissions);
  if (entry.outputTarget !== undefined)
    member(entry.outputTarget, Object.values(OutputTarget), 'output target');
}

/**
 * Some old catalog builders emitted a setting key instead of the dynamic site's URL.
 * Empty means unknown until the bundle is inspected, never the repository's origin.
 * Only the normalized envelope may carry this sentinel back through the cache.
 */
function listingBaseUrl(
  value: unknown,
  legacy: boolean,
  canonical: boolean,
): string {
  if (canonical && value === '') return '';
  if (legacy) {
    if (value == null) return '';
    text(value, 'Catalog site');
    try {
      httpUrl(value, 'Catalog site');
    } catch {
      return '';
    }
  } else {
    httpUrl(value, 'Catalog baseUrl');
  }
  return value;
}

export function catalogEntry(
  value: unknown,
  canonical = false,
): CanonicalCatalogEntry {
  record(value, 'Catalog entry');
  const legacy = value.apiVersion === undefined || value.apiVersion === null;
  if (!legacy && value.apiVersion !== 3)
    throw new Error('Catalog apiVersion must be 3');
  const fields = identity(value);
  if (legacy) legacyVersion(value);
  else if (!canonical) authored(value);
  text(value.lang, 'Catalog language', true);
  const baseUrl = listingBaseUrl(
    legacy ? value.site : value.baseUrl,
    legacy,
    canonical,
  );
  httpUrl(value.url, 'Catalog download URL');
  const input = legacy
    ? {
        iconUrl: value.iconUrl,
        customJSUrl: value.customJS,
        customCSSUrl: value.customCSS,
      }
    : value.assets;
  record(input, 'Catalog assets');
  httpUrl(input.iconUrl, 'Catalog icon URL');
  const assets: {
    iconUrl: string;
    customJSUrl?: string;
    customCSSUrl?: string;
  } = {
    iconUrl: input.iconUrl,
  };
  for (const field of ['customJSUrl', 'customCSSUrl'] as const) {
    const asset = input[field];
    if (legacy && (asset == null || asset === '')) continue;
    if (asset !== undefined) {
      httpUrl(asset, field);
      assets[field] = asset;
    }
  }
  return {
    apiVersion: 3,
    ...fields,
    lang: value.lang,
    baseUrl,
    ...policies(value, legacy),
    url: value.url,
    assets,
  };
}
