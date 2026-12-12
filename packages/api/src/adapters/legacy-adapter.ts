import { isUrlAbsolute } from '../legacy/is-absolute-url';
import { imageRequest } from '../runtime/image-request';
import type { LegacyPlugin, RuntimeBindings } from '../runtime/types';
import {
  cloneJsonValue,
  ContentType,
  ContentWarning,
  HomepageType,
  NekoriEvents,
  type OperationSource,
  resolveValues,
  validateFieldValue,
  validateSchema,
} from '../sdk';
import { registries } from '../sdk/registry';
import { legacyChapter, LegacyContent } from './legacy-content';
import {
  legacyFilterPayload,
  legacyFilters,
  legacyInputs,
} from './legacy-inputs';
import { LegacyPagination } from './legacy-pagination';

export interface LegacyCompatibility {
  metadata: () => import('../runtime/loaded-source').RuntimeMetadata;
  documentStorage: boolean;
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
  // Normalize through closures, never by assigning to historical getters or replacing this.
  const contentType = () => {
    const value = raw.contentType;
    return Object.values(ContentType).includes(value)
      ? value
      : ContentType.Novel;
  };
  const contentWarning = () => {
    const value = raw.contentWarning;
    return [0, 1, 2, 3].includes(value) ? value : ContentWarning.Unspecified;
  };
  const pagination = new LegacyPagination();
  const content = new LegacyContent(raw);
  const plugin = {
    get baseUrl() {
      return raw.site;
    },
    get defaultContentType() {
      return contentType();
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => legacyFilters(raw),
    getSettings: () => legacyInputs(raw.pluginSettings),
    ...(typeof raw.searchNovels === 'function'
      ? {
          search: ({ query, page }: any) =>
            pagination.page('search', { query }, page, number =>
              raw.searchNovels(query, number),
            ),
        }
      : {}),
    details: ({ path }: any) => content.details(path),
    chapter: ({ path }: any) => legacyChapter(raw, path),
    resolveUrl: ({ path, kind }: any) => legacyUrl(raw, path, kind === 'work'),
    ...(typeof raw.parsePage === 'function'
      ? {
          getChapterPage: ({ path, page }: any) => content.page(path, page),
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
    documentStorage: raw.webStorageUtilized === true,
    metadata: () => ({
      id: raw.id,
      name: raw.name,
      version: raw.version,
      lang: raw.lang,
      apiVersion: 3 as const,
      baseUrl: raw.site,
      contentWarning: contentWarning(),
      defaultContentType: contentType(),
      imageRequestInit: imageRequest(
        raw.imageRequestInit,
        bindings.getUserAgent,
      ),
    }),
    saveSetting: async (storageKey, value) => {
      const leaf = validateSchema(
        legacyInputs(raw.pluginSettings),
        'setting',
      ).find(node => node.key === storageKey);
      if (!leaf) throw new Error(`Unknown setting: ${storageKey}`);
      validateFieldValue(leaf, value);
      const resolved = resolveValues([leaf], { [storageKey]: value });
      const storage = bindings.storage.module(key).storage;
      if (bindings.storage.set)
        await bindings.storage.set(key, storageKey, resolved[storageKey]);
      else storage.set(storageKey, cloneJsonValue(resolved[storageKey]));
      return null;
    },
  };
  return { plugin, compatibility };
}
export async function legacyUrl(
  plugin: LegacyPlugin,
  path: string,
  isNovel?: boolean,
): Promise<string> {
  if (isUrlAbsolute(path)) return path;
  try {
    return typeof plugin.resolveUrl === 'function'
      ? await plugin.resolveUrl(path, isNovel)
      : plugin.site + path;
  } catch {
    return path;
  }
}
