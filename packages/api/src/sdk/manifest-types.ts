import {
  ContentType,
  ContentWarning,
  OutputTarget,
  PluginLanguage,
} from './enums';
export interface SourceAssets {
  /** Output names or shared-static-relative paths, NOT source entry points. */
  readonly icon?: string;
  readonly customJS?: string;
  readonly customCSS?: string;
}
export interface CatalogAssets {
  readonly iconUrl?: string;
  readonly customJSUrl?: string;
  readonly customCSSUrl?: string;
}
export interface Manifest {
  readonly apiVersion: 3;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly lang?: PluginLanguage | null; // Null/omitted = resolve from build directory.
  readonly baseUrl: string;
  /** Bare outputs expand to src/<id>/<name>; slash-containing outputs stay unchanged. */
  readonly assets?: SourceAssets;
  readonly defaultContentType?: ContentType; // Omitted = Novel.
  readonly contentWarning?: ContentWarning; // Omitted = Unspecified, NOT Safe.
  /**
   * Extra HTTP(S) MV3 grants for cookies and explicit chapter origins, not ordinary fetch.
   * Even [] or omission retains the valid declared and active resolved base origins.
   */
  readonly hostPermissions?: readonly string[];
  /** Reserved: js/hermes/all currently all build JS. HBC/dual output is TODO. */
  readonly outputTarget?: OutputTarget;
}
export type CatalogEntry = Omit<Manifest, 'assets' | 'lang'> & {
  readonly lang: PluginLanguage; // Resolved label, never null or an ISO language code.
  readonly url: string; // Download URL of the backend bundle.
  readonly assets?: CatalogAssets;
};
