import type {
  ChapterPage,
  ChapterResult,
  ContentType,
  ContentWarning,
  Details,
  FilterNode,
  HomepageAction,
  HomepageEntry,
  InputValue,
  NonEmpty,
  Page,
  SettingNode,
  SourceAssets,
  Values,
  Work,
} from '../sdk';
import type { CanonicalImageRequestInit } from './image-request';
import { snapshotMetadata } from './source-metadata';

/** Public loaded identity: runtime data, not an authored manifest or historical plugin object. */
export interface RuntimeMetadata {
  readonly apiVersion: 3;
  /** Whether the loaded plugin uses LNReader mode; absent in older snapshots. */
  readonly isLNReader?: boolean;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly lang?: string;
  readonly baseUrl: string;
  readonly defaultContentType: ContentType;
  readonly contentWarning: ContentWarning;
  readonly imageRequestInit: CanonicalImageRequestInit;
  /** Declared patterns only; absence never fabricates a base-URL permission. */
  readonly hostPermissions?: readonly string[];
  readonly assets?: SourceAssets;
}
export interface InputEnvelope<T> {
  readonly definitions: readonly T[];
  readonly values: Values;
}
export type LoadedSource = Readonly<{
  readonly metadata: RuntimeMetadata;
  homepage(): Promise<NonEmpty<HomepageEntry>>;
  homepageAction(input: {
    action: HomepageAction;
    page: number;
    filters?: Values;
  }): Promise<Page<Work>>;
  search(input: {
    query: string;
    page: number;
    filters?: Values;
  }): Promise<Page<Work>>;
  details(input: { path: string }): Promise<Details>;
  getChapterPage(input: { path: string; page: number }): Promise<ChapterPage>;
  chapter(input: { path: string; work: string }): Promise<ChapterResult>;
  filters(): Promise<InputEnvelope<FilterNode>>;
  settings(): Promise<InputEnvelope<SettingNode>>;
  settingSet(input: {
    storageKey: string;
    value: InputValue;
  }): Promise<unknown>;
  filterSuggestions(input: {
    kind?: 'filter' | 'setting';
    filterKey: string;
    query: string;
    values?: Values;
  }): Promise<{ suggestions: readonly { label: string; value: string }[] }>;
  resolveUrl(input: {
    path: string;
    kind: 'work' | 'chapter';
  }): Promise<{ url: string }>;
}>;

export function freezeMetadata(metadata: RuntimeMetadata): RuntimeMetadata {
  return snapshotMetadata(metadata);
}
export function loadedSource(
  metadata: RuntimeMetadata,
  operation: (method: string, args: unknown) => Promise<unknown>,
): LoadedSource {
  const invoke = (method: string) =>
    Object.freeze((args: unknown = {}) => operation(method, args));
  return Object.freeze({
    metadata: freezeMetadata(metadata),
    homepage: invoke('homepage'),
    homepageAction: invoke('homepageAction'),
    search: invoke('search'),
    details: invoke('details'),
    getChapterPage: invoke('getChapterPage'),
    chapter: invoke('chapter'),
    filters: invoke('filters'),
    settings: invoke('settings'),
    settingSet: invoke('settingSet'),
    filterSuggestions: invoke('filterSuggestions'),
    resolveUrl: invoke('resolveUrl'),
  }) as LoadedSource;
}
