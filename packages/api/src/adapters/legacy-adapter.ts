import { normalizeChapterContent } from '../legacy/chapter-content';
import {
  normalizePluginChapters,
  normalizePluginNovel,
} from '../legacy/chapter-page';
import { isUrlAbsolute } from '../legacy/is-absolute-url';
import type { LegacyPlugin, RuntimeBindings } from '../runtime/types';
import { imageRequest } from './image-request';

export function prepareLegacy(
  plugin: LegacyPlugin,
  bindings: RuntimeBindings,
): LegacyPlugin {
  if (
    plugin.minApiVersion !== undefined &&
    (!Number.isInteger(plugin.minApiVersion) ||
      plugin.minApiVersion < 1 ||
      plugin.minApiVersion > 3)
  )
    throw new Error(`Unsupported Nekori API version: ${plugin.minApiVersion}`);
  plugin.contentWarning = [0, 1, 2, 3].includes(plugin.contentWarning)
    ? plugin.contentWarning
    : 0;
  plugin.contentType = ['novel', 'mixed', 'image', 'video'].includes(
    plugin.contentType,
  )
    ? plugin.contentType
    : 'novel';
  plugin.imageRequestInit = imageRequest(
    plugin.imageRequestInit,
    bindings.getUserAgent,
  );
  return plugin;
}

export async function callLegacy(
  plugin: LegacyPlugin,
  id: string,
  method: string,
  args: any,
  bindings: RuntimeBindings,
): Promise<unknown> {
  switch (method) {
    case 'popularNovels':
      return {
        novels: await plugin.popularNovels(args.page, {
          showLatestNovels: args.showLatestNovels ?? false,
          filters: args.filters ?? plugin.filters,
        }),
      };
    case 'searchNovels':
      return { novels: await plugin.searchNovels(args.query, args.page) };
    case 'metadata':
      return {
        site: plugin.site,
        webStorageUtilized: plugin.webStorageUtilized === true,
        imageRequestInit: plugin.imageRequestInit,
      };
    case 'filters':
      return plugin.filters ?? {};
    case 'settings':
      return plugin.pluginSettings ?? {};
    case 'filterSuggestions':
      return {
        suggestions:
          typeof plugin.getFilterSuggestions === 'function'
            ? (await plugin.getFilterSuggestions(args.filterKey, args.query)) ??
              []
            : [],
      };
    case 'parseNovel': {
      const value = await plugin.parseNovel(args.path);
      const paged = typeof plugin.parsePage === 'function';
      const volume =
        !paged &&
        Array.isArray(value.chapters) &&
        value.chapters.some(
          (chapter: any) =>
            typeof chapter.page === 'string' && chapter.page.trim(),
        );
      return {
        ...(bindings.normalizePluginNovel ?? normalizePluginNovel)(
          id,
          value,
          paged,
        ),
        __nekoriLayout: paged ? 'PAGED' : volume ? 'VOLUME' : 'FLAT',
      };
    }
    case 'parsePage': {
      if (typeof plugin.parsePage !== 'function')
        throw new Error(`Plugin "${id}" does not implement parsePage`);
      const value = await plugin.parsePage(args.path, args.page);
      return {
        chapters: (bindings.normalizePluginChapters ?? normalizePluginChapters)(
          id,
          value.chapters,
          'parsePage',
          { pageOverride: args.page, validateNumeric: true },
        ),
      };
    }
    case 'parseChapter':
      return (bindings.normalizeChapterContent ?? normalizeChapterContent)(
        await plugin.parseChapter(args.path),
        plugin.isNekoriPlugin === true,
      );
    default:
      throw new Error(`Unsupported plugin method: ${method}`);
  }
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
