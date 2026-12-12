import type { CanonicalImageRequestInit } from '../runtime/image-request';
import { snapshotMetadata } from '../runtime/source-metadata';
import { httpUrl, record, text } from '../schema/assertions';
import {
  assertRelativeAssetPath,
  resolveAssetOutputPath,
} from '../schema/assets';
import { plainJson } from './json';
import type {
  CachedCatalogLocations,
  CachedRuntimeMetadata,
  MetadataEnvelope,
} from './types';
import { identity, legacyVersion, policies } from './validation';

function imageRequest(value: unknown): CanonicalImageRequestInit {
  if (value === undefined || value === null) return { headers: {} };
  record(value, 'Image request');
  const output: { method?: string; body?: string } = {};
  for (const field of ['method', 'body'] as const) {
    if (value[field] !== undefined) {
      text(value[field], `Image request ${field}`);
      output[field] = value[field];
    }
  }
  const headers: Record<string, string> = {};
  if (value.headers !== undefined) {
    record(value.headers, 'Image headers');
    for (const [name, header] of Object.entries(value.headers)) {
      text(header, 'Image header');
      Object.defineProperty(headers, name, { value: header, enumerable: true });
    }
  }
  return { ...output, headers };
}

function runtimeMetadata(
  raw: Record<string, unknown>,
  canonical: boolean,
): CachedRuntimeMetadata {
  const fields = identity(raw);
  if (canonical && raw.apiVersion !== 3)
    throw new Error('Cached metadata apiVersion must be 3');
  if (canonical) {
    if (
      raw.defaultContentType === undefined ||
      raw.contentWarning === undefined ||
      raw.imageRequestInit === undefined
    )
      throw new Error('Canonical cached metadata is incomplete');
  } else {
    if (raw.apiVersion != null && ![1, 2, 3].includes(raw.apiVersion as number))
      throw new Error('Unsupported cached apiVersion');
    legacyVersion(raw);
  }
  const baseUrl = canonical ? raw.baseUrl : raw.baseUrl ?? raw.site;
  text(baseUrl, 'Cached metadata baseUrl');
  const lang = raw.lang ?? '';
  text(lang, 'Cached metadata language');
  const policy = policies(
    canonical
      ? raw
      : {
          contentType: raw.defaultContentType ?? raw.contentType,
          contentWarning: raw.contentWarning,
        },
    !canonical,
  );
  let assets: CachedRuntimeMetadata['assets'];
  if (raw.assets !== undefined && raw.assets !== null) {
    record(raw.assets, 'Cached assets');
    // Source output paths and catalog download URLs are different contracts.
    if (raw.assets.icon !== undefined) {
      text(raw.assets.icon, 'Source icon', true);
      resolveAssetOutputPath(fields.id, raw.assets.icon);
      const sourceAssets: {
        icon: string;
        customJS?: string;
        customCSS?: string;
      } = { icon: raw.assets.icon };
      for (const field of ['customJS', 'customCSS'] as const) {
        if (raw.assets[field] !== undefined) {
          text(raw.assets[field], `Source ${field}`, true);
          resolveAssetOutputPath(fields.id, raw.assets[field]);
          sourceAssets[field] = raw.assets[field];
        }
      }
      assets = sourceAssets;
    } else if (canonical)
      throw new Error('Cached source assets must contain an icon output path');
  }
  return snapshotMetadata({
    apiVersion: 3,
    ...fields,
    lang,
    baseUrl,
    ...policy,
    imageRequestInit: imageRequest(raw.imageRequestInit),
    hostPermissions: raw.hostPermissions,
    ...(assets ? { assets } : {}),
  });
}

function locations(
  raw: Record<string, unknown>,
  canonical: boolean,
): CachedCatalogLocations | undefined {
  const result: { url?: string; assets?: Record<string, string> } = {};
  if (raw.url !== undefined && raw.url !== null && raw.url !== '') {
    httpUrl(raw.url, 'Cached download URL');
    result.url = raw.url;
  }
  let nested: Record<string, unknown> = {};
  if (raw.assets !== undefined && raw.assets !== null) {
    record(raw.assets, 'Cached catalog assets');
    nested = raw.assets;
  }
  const assets: Record<string, string> = {};
  for (const field of ['iconUrl', 'customJSUrl', 'customCSSUrl'] as const) {
    const oldField = field === 'iconUrl' ? field : field.slice(0, -3);
    const value = nested[field] ?? (canonical ? undefined : raw[oldField]);
    if (value === undefined || value === null || value === '') continue;
    httpUrl(value, `Cached ${field}`);
    assets[field] = value;
  }
  if (Object.keys(assets).length) result.assets = assets;
  return Object.keys(result).length ? result : undefined;
}

function hostFields(raw: Record<string, unknown>): MetadataEnvelope['host'] {
  const host: {
    customJSFile?: string;
    customCSSFile?: string;
    repositoryUrl?: string;
  } = {};
  for (const field of [
    'customJSFile',
    'customCSSFile',
    'repositoryUrl',
  ] as const) {
    const value = raw[field];
    if (value === undefined || value === null) continue;
    text(value, `Host ${field}`);
    if (value) {
      if (field === 'repositoryUrl') httpUrl(value, 'Host repository URL');
      else {
        assertRelativeAssetPath(value);
        if (value.includes('/'))
          throw new Error('Host asset reference must be one safe filename');
      }
    }
    host[field] = value;
  }
  return host;
}

/** Migrate old app sidecars; apiVersion:3 on an old cache is not an authored manifest. */
export function normalizeCatalogMetadata(args: unknown): MetadataEnvelope {
  const input = plainJson(args);
  record(input, 'Metadata arguments');
  const raw = plainJson(input.metadata);
  record(raw, 'Cached metadata');
  const canonical = Object.hasOwn(raw, 'schemaVersion');
  if (canonical && raw.schemaVersion !== 1)
    throw new Error('Unsupported metadata schemaVersion');
  const source = canonical ? raw.metadata : raw;
  record(source, 'Runtime metadata');
  let catalog: CachedCatalogLocations | undefined;
  if (canonical) {
    if (raw.catalog !== undefined && raw.catalog !== null) {
      record(raw.catalog, 'Cached catalog');
      catalog = locations(raw.catalog, true);
    }
  } else catalog = locations(raw, false);
  const host = canonical ? raw.host ?? {} : raw;
  record(host, 'Cached host fields');
  return {
    schemaVersion: 1,
    metadata: runtimeMetadata(source, canonical),
    ...(catalog ? { catalog } : {}),
    host: hostFields(host),
  };
}
