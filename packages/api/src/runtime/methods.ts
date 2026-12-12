import type { LegacyPlugin } from './types';

const operations = [
  'popularNovels',
  'searchNovels',
  'metadata',
  'filters',
  'filterSuggestions',
  'settings',
  'parseNovel',
  'parsePage',
  'parseChapter',
  'homepage',
  'homepageAction',
  'search',
  'details',
  'chapter',
  'getChapterPage',
  'settingsDefinitions',
  'filterDefinitions',
  'settingSet',
] as const;
export const methods: readonly string[] = [
  'load',
  'unload',
  'eval',
  'storageGet',
  'storageSet',
  'webStorageSet',
  'resolveUrl',
  ...operations,
].map(method => `plugin.${method}`);

/** RPC sends metadata only; arbitrary legacy plugin graphs can contain receiver cycles. */
export function loadMetadata(plugin: LegacyPlugin) {
  const site = plugin.site;
  return {
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    apiVersion: plugin.apiVersion,
    sourceApiVersion: plugin.sourceApiVersion,
    origin: plugin.origin,
    baseUrl: plugin.baseUrl,
    lang: plugin.lang,
    isNekoriPlugin: plugin.isNekoriPlugin === true,
    minApiVersion: plugin.minApiVersion,
    site: typeof site === 'string' && site.trim() ? site : 'about:blank',
    contentWarning: plugin.contentWarning ?? 0,
    contentType: plugin.contentType ?? 'novel',
    webStorageUtilized: plugin.webStorageUtilized === true,
    imageRequestInit: plugin.imageRequestInit,
  };
}
