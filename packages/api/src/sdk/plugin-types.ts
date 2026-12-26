import type {
  ChapterPage,
  ChapterResult,
  Details,
  HomepageAction,
  HomepageEntry,
  Page,
  Work,
} from './content-types';
import type {
  Context,
  ImageRequestInit,
  Operation,
  ResolveBaseUrlInput,
  SettingsDefinitionContext,
} from './context-types';
import { ChangeCause, NekoriEvents } from './enums';
import type {
  Awaitable,
  FilterNode,
  InputValue,
  JsonValue,
  Option,
  Path,
  SettingNode,
  Values,
} from './input-types';
import type { Manifest } from './manifest-types';

/** The first matching rule charges its rolling budget when a request starts. */
export interface RateLimitRule {
  /** Total permit budget shared by all operations of the loaded source. */
  readonly permits: number;
  /** Rolling window in milliseconds. Defaults to one second. */
  readonly periodMs?: number;
  /** Minimum time between starts, even inside a burst. Defaults to zero. */
  readonly intervalMs?: number;
  /**
   * Return a safe integer synchronously. Zero tries the next rule.
   * A cost from 1 through permits selects this rule. Omit to charge 1 for every URL.
   */
  readonly match?: (url: URL) => number;
}

export interface PluginDefinition extends Manifest {
  readonly imageRequestInit?: ImageRequestInit; // LNReader-compatible defaults incl UA.
  /** A factory runs once after load-time settings and base URL resolution. Reload to apply edits. */
  readonly rateLimits?:
    | readonly RateLimitRule[]
    | ((
        input: Pick<Context, 'settings' | 'baseUrl'>,
      ) => readonly RateLimitRule[]);
  renderHomepage(ctx: Context): Awaitable<readonly HomepageEntry[]>;
  getFilters?(ctx: Context): Awaitable<readonly FilterNode[]>;
  getSettings?(
    ctx: SettingsDefinitionContext,
  ): Awaitable<readonly SettingNode[]>;
  resolveBaseUrl?(input: ResolveBaseUrlInput): Awaitable<string>;
  /** Filter-only search has query ''. Plain keyword search receives an empty filters object. */
  search?(
    input: Operation<{ query: string; page: number; filters: Values }>,
  ): Awaitable<Page<Work>>;
  details(input: Operation<{ path: Path }>): Awaitable<Details>;
  /** REQUIRED when details reports Paged. Page n works without fetching pages 1..n-1. */
  getChapterPage?(
    input: Operation<{ path: Path; page: number }>,
  ): Awaitable<ChapterPage>;
  chapter(
    input: Operation<{ path: Path; work: Path }>,
  ): Awaitable<ChapterResult>;
  resolveUrl?(
    input: Operation<{ path: Path; kind: 'work' | 'chapter' }>,
  ): Awaitable<string>;
}

// Request payloads and broadcasts are plain data; ctx capabilities stay LOCAL to the core.
export interface RequestMap {
  [NekoriEvents.HomepageAction]: {
    input: Operation<{
      action: HomepageAction;
      page: number;
      filters: Values;
    }>;
    output: Page<Work>;
  };
  [NekoriEvents.InputAutocomplete]: {
    input: Operation<{
      kind?: 'filter' | 'setting';
      key: string;
      query: string;
      values: Values;
    }>;
    output: readonly Option[];
  };
}
export type Presence<T> =
  | { readonly present: false }
  | { readonly present: true; readonly value: T };
export interface Change<T> {
  readonly key: string;
  readonly oldValue: Presence<T>;
  readonly newValue: Presence<T>;
  readonly cause: ChangeCause;
}
export interface BroadcastMap {
  [NekoriEvents.Ready]: { readonly ctx: Context };
  [NekoriEvents.SettingChange]: Operation<Change<InputValue>>;
  [NekoriEvents.StorageChange]: Operation<Change<JsonValue>>;
}
export interface PluginEvents {
  handle<K extends keyof RequestMap>(
    event: K,
    handler: (
      input: RequestMap[K]['input'],
    ) => Awaitable<RequestMap[K]['output']>,
  ): this;
  on<K extends keyof BroadcastMap>(
    event: K,
    listener: (input: BroadcastMap[K]) => Awaitable<void>,
  ): this;
}
export type SourcePlugin = Readonly<PluginDefinition>;
/** Core operation surface after source adaptation; no invented author manifest fields. */
export type OperationSource = Pick<
  SourcePlugin,
  | 'baseUrl'
  | 'defaultContentType'
  | 'renderHomepage'
  | 'getFilters'
  | 'getSettings'
  | 'resolveBaseUrl'
  | 'search'
  | 'details'
  | 'getChapterPage'
  | 'chapter'
  | 'resolveUrl'
>;
