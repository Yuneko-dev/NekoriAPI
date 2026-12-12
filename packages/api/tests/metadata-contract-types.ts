import type {
  CanonicalImageRequestInit,
  LoadedSource,
  RuntimeMetadata,
} from '../src/index';
import type { ImageRequestInit } from '../src/sdk';

declare const metadata: RuntimeMetadata;
declare const source: LoadedSource;

const canonical: CanonicalImageRequestInit = {
  method: 'POST',
  body: 'serialized body',
  headers: { 'X-Example': 'serialized value' },
};
const metadataRequest: CanonicalImageRequestInit = metadata.imageRequestInit;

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
  liveHeaders,
  formBody,
  objectHeader,
  extraField,
  authorRequest,
];
