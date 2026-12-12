import { isUrlAbsolute } from '../legacy/is-absolute-url';
import { imageRequest } from '../runtime/image-request';
import type { LegacyPlugin, RuntimeBindings } from '../runtime/types';
import {
  cloneJsonValue,
  HomepageType,
  NekoriEvents,
  type OperationSource,
  resolveValues,
  validateFieldValue,
} from '../sdk';
import { registries } from '../sdk/registry';
import {
  legacyChapter,
  legacyChapterPage,
  legacyDetails,
} from './legacy-content';
import {
  legacyFilterPayload,
  legacyFilters,
  legacyInputs,
} from './legacy-inputs';
import { LegacyPagination } from './legacy-pagination';

export interface LegacyCompatibility {
  metadata: () => LegacyPlugin;
  saveSetting: (storageKey: string, value: unknown) => unknown;
}
/** Internal normalized operations. This is deliberately NOT an authored V3 manifest. */
export function adaptLegacy(
  raw: LegacyPlugin,
  key: string,
  bindings: RuntimeBindings,
) {
  if (
    raw.minApiVersion !== undefined &&
    (!Number.isInteger(raw.minApiVersion) ||
      raw.minApiVersion < 1 ||
      raw.minApiVersion > 3)
  )
    throw new Error(`Unsupported Nekori API version: ${raw.minApiVersion}`);
  raw.contentWarning = [0, 1, 2, 3].includes(raw.contentWarning)
    ? raw.contentWarning
    : 0;
  raw.contentType = ['novel', 'mixed', 'image', 'video'].includes(
    raw.contentType,
  )
    ? raw.contentType
    : 'novel';
  raw.imageRequestInit = imageRequest(
    raw.imageRequestInit,
    bindings.getUserAgent,
  );
  const pagination = new LegacyPagination();
  const plugin = {
    get baseUrl() {
      return raw.site;
    },
    get defaultContentType() {
      return raw.contentType;
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => legacyFilters(raw),
    getSettings: () => legacyInputs(raw.pluginSettings),
    search: ({ query, page }: any) =>
      pagination.page('search', { query }, page, number =>
        raw.searchNovels(query, number),
      ),
    details: ({ path }: any) => legacyDetails(raw, path),
    chapter: ({ path }: any) => legacyChapter(raw, path),
    resolveUrl: ({ path, kind }: any) => legacyUrl(raw, path, kind === 'work'),
    ...(typeof raw.parsePage === 'function'
      ? {
          getChapterPage: ({ path, page }: any) =>
            legacyChapterPage(raw, path, page),
        }
      : {}),
  } satisfies OperationSource;
  const requests = new Map<any, any>();
  requests.set(
    NekoriEvents.HomepageAction,
    ({ action, page, filters, compatibility }: any) => {
      const options = {
        showLatestNovels: action.type === HomepageType.Latest,
        filters: legacyFilterPayload(
          raw,
          compatibility?.useDeclaredFilters ? undefined : filters,
        ),
      };
      return pagination.page('popular', options, page, number =>
        raw.popularNovels(number, options),
      );
    },
  );
  requests.set(NekoriEvents.FilterInput, async ({ key, query }: any) =>
    typeof raw.getFilterSuggestions === 'function'
      ? (await raw.getFilterSuggestions(key, query)) ?? []
      : [],
  );
  registries.set(plugin, { requests, broadcasts: new Map() });
  const compatibility: LegacyCompatibility = {
    metadata: () => ({
      id: raw.id,
      name: raw.name,
      version: raw.version,
      lang: raw.lang,
      apiVersion: 3,
      sourceApiVersion: raw.minApiVersion,
      origin: raw.isNekoriPlugin === true ? 'nekori' : 'lnreader',
      minApiVersion: raw.minApiVersion,
      isNekoriPlugin: raw.isNekoriPlugin === true,
      baseUrl: raw.site,
      site: raw.site,
      contentWarning: raw.contentWarning,
      contentType: raw.contentType,
      webStorageUtilized: raw.webStorageUtilized === true,
      imageRequestInit: raw.imageRequestInit,
    }),
    saveSetting: (storageKey, value) => {
      const leaf = legacyInputs(raw.pluginSettings).find(
        (node: any) => node.key === storageKey,
      ) as any;
      if (!leaf) throw new Error(`Unknown setting: ${storageKey}`);
      validateFieldValue(leaf, value);
      const resolved = resolveValues([leaf], { [storageKey]: value });
      const storage = bindings.storage.module(key).storage;
      if (bindings.storage.set)
        return bindings.storage.set(key, storageKey, resolved[storageKey]);
      storage.set(storageKey, cloneJsonValue(resolved[storageKey]));
      return null;
    },
  };
  return { plugin, compatibility };
}
export function legacyUrl(
  plugin: LegacyPlugin,
  path: string,
  isNovel?: boolean,
): string | Promise<string> {
  if (isUrlAbsolute(path)) return path;
  try {
    return typeof plugin.resolveUrl === 'function'
      ? plugin.resolveUrl(path, isNovel)
      : plugin.site + path;
  } catch {
    return path;
  }
}
