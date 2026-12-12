const operations = [
  'load',
  'unload',
  'metadata',
  'homepage',
  'homepageAction',
  'search',
  'details',
  'getChapterPage',
  'chapter',
  'filters',
  'settings',
  'settingSet',
  'filterSuggestions',
  'resolveUrl',
] as const;
export const methods: readonly string[] = Object.freeze([
  ...operations.map(method => `plugin.${method}`),
  'host.capabilities',
  'host.documentStorageSet',
  'pluginCatalog.normalize',
  'pluginCatalog.normalizeMetadata',
]);
