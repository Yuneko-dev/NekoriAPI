import type {
  CanonicalImageRequestInit,
  LoadedSource,
  RuntimeMetadata,
} from '../src/index';
import type {
  ChapterPayload,
  CompiledHostPermissions,
  ImageRequestInit,
  Manifest,
  PluginDefinition,
  RateLimitRule,
} from '../src/sdk';

declare const metadata: RuntimeMetadata;
declare const source: LoadedSource;

const canonical: CanonicalImageRequestInit = {
  method: 'POST',
  body: 'serialized body',
  headers: { 'X-Example': 'serialized value' },
};
const metadataRequest: CanonicalImageRequestInit = metadata.imageRequestInit;
const runtimeDialect: boolean | undefined = metadata.isLNReader;
const oldCacheDialect: RuntimeMetadata['isLNReader'] = undefined;
// @ts-expect-error Dialect is readonly host metadata.
metadata.isLNReader = true;

// @ts-expect-error Canonical metadata cannot expose mutable request properties.
metadata.imageRequestInit.body = 'changed';
// @ts-expect-error Nested headers belong to the readonly canonical snapshot.
metadata.imageRequestInit.headers['X-Example'] = 'changed';
// @ts-expect-error Host request metadata has no catch-all author property bag.
metadata.imageRequestInit.site = 'legacy';
// @ts-expect-error Canonical headers are plain serialized string records, not live Headers.
const liveHeaders: CanonicalImageRequestInit = { headers: new Headers() };
const formBody: CanonicalImageRequestInit = {
  headers: {},
  // @ts-expect-error Canonical request bodies are serialized strings, not FormData graphs.
  body: new FormData(),
};
const objectHeader: CanonicalImageRequestInit = {
  // @ts-expect-error Canonical header values cannot carry source objects.
  headers: { token: { secret: true } },
};
// @ts-expect-error Whitelisted request metadata does not admit legacy extra fields.
const extraField: CanonicalImageRequestInit = { headers: {}, site: 'legacy' };
// @ts-expect-error LoadedSource functions are readonly, matching the frozen runtime handle.
source.homepage = source.homepage;
// @ts-expect-error Declared permissions are readonly data, not live author arrays.
metadata.hostPermissions?.push('<all_urls>');
// @ts-expect-error The declaration field belongs to the readonly metadata snapshot.
metadata.hostPermissions = [];

const fallbackManifest: Manifest = {
  apiVersion: 3,
  id: 'source',
  name: 'Source',
  version: '3',
  baseUrl: 'https://example.org',
};
const emptyHomepage: PluginDefinition['renderHomepage'] = async () => [];
const staticLimits: PluginDefinition['rateLimits'] = [
  {
    permits: 2,
    periodMs: 1000,
    intervalMs: 100,
    match: url => (url.hostname === 'example.org' ? 1 : 0),
  },
] as const;
const dynamicLimits: PluginDefinition['rateLimits'] = input => {
  // @ts-expect-error A factory receives a readonly resolved base URL.
  input.baseUrl = 'https://changed.example';
  const { settings, baseUrl } = input;
  return [
    {
      permits: settings.fast ? 4 : 1,
      match: url => (url.origin === new URL(baseUrl).origin ? 1 : 0),
    },
  ];
};
const weightedMatcher: RateLimitRule = {
  permits: 4,
  match: url => (url.pathname === '/heavy' ? 4 : 0),
};
// @ts-expect-error Plugin request matchers return numbers, never strings.
const invalidMatcher: RateLimitRule = { permits: 1, match: () => '1' };
// @ts-expect-error Boolean predicates are not weighted numeric matchers.
const booleanMatcher: RateLimitRule = { permits: 1, match: () => true };
// @ts-expect-error Plugin request matchers must return synchronously.
const asyncMatcher: RateLimitRule = { permits: 1, match: async () => 1 };
// @ts-expect-error Rate-limit factories are synchronous.
const asyncLimits: PluginDefinition['rateLimits'] = async () => [
  { permits: 1 },
];
// @ts-expect-error Request limits are execution configuration, never runtime metadata.
metadata.rateLimits;
// @ts-expect-error Request limits are absent from authored identity metadata.
fallbackManifest.rateLimits;
// @ts-expect-error The evaluator, not the authored manifest, supplies the dialect.
fallbackManifest.isLNReader;
const defaultOrigin: ChapterPayload = { origin: null };
const compiled: CompiledHostPermissions = [
  { scheme: 'https', host: 'example.org', subdomains: false, port: '443' },
];
// @ts-expect-error Canonical compiled rules are readonly.
compiled[0].host = 'other.example';
// @ts-expect-error The compiled snapshot is a readonly array.
compiled.push({ scheme: '*', host: '*', subdomains: false, port: null });

// Author-local request construction deliberately retains the broader SDK contract.
const authorRequest: ImageRequestInit = {
  method: 'POST',
  headers: new Headers(),
  body: 'author body',
  authorOnlyForm: new FormData(),
};
void [
  canonical,
  metadataRequest,
  runtimeDialect,
  oldCacheDialect,
  liveHeaders,
  formBody,
  objectHeader,
  extraField,
  authorRequest,
  fallbackManifest,
  emptyHomepage,
  defaultOrigin,
  compiled,
  staticLimits,
  dynamicLimits,
  weightedMatcher,
  invalidMatcher,
  booleanMatcher,
  asyncMatcher,
  asyncLimits,
];
