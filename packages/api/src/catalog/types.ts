import type { RuntimeMetadata } from '../runtime/loaded-source';
import type { ContentType, ContentWarning } from '../sdk/enums';
import type { CatalogAssets } from '../sdk/manifest-types';

/** Normalized listing data, not proof that an installed bundle is compatible. */
export interface CanonicalCatalogEntry {
  readonly apiVersion: 3;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** Historical labels remain exact; this is not an authored Manifest. */
  readonly lang: string;
  readonly baseUrl: string;
  readonly defaultContentType: ContentType;
  readonly contentWarning: ContentWarning;
  readonly url: string;
  readonly assets: CatalogAssets;
}
export interface CatalogEnvelope {
  readonly schemaVersion: 1;
  readonly items: readonly CanonicalCatalogEntry[];
}
export type CachedRuntimeMetadata = RuntimeMetadata;
/** Download locations stay separate from executable output-path declarations. */
export interface CachedCatalogLocations {
  readonly url?: string;
  readonly assets?: Readonly<Partial<CatalogAssets>>;
}
export interface MetadataEnvelope {
  readonly schemaVersion: 1;
  readonly metadata: CachedRuntimeMetadata;
  readonly catalog?: CachedCatalogLocations;
  /** Host bookkeeping is not source metadata or a repository listing. */
  readonly host: {
    readonly customJSFile?: string;
    readonly customCSSFile?: string;
    readonly repositoryUrl?: string;
  };
}
