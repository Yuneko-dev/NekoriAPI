import {
  type Chapter,
  ChapterLayout,
  type ChapterPage,
  type ChapterResult,
  cloneJsonValue,
  type ContentType,
  type Details,
  type FilterNode,
  type HomepageEntry,
  HomepageType,
  InputType,
  type Page,
  type SettingNode,
  validateChapterPage,
  validateChapterResult,
  validateDetails,
  validateHomepage,
  validateOptions,
  validateSettings,
  validateWorkPage,
  type Work,
} from '../sdk';
import { normalizeThumbnailAspectRatio } from '../sdk/chapter-thumbnails';

/** Validators establish the contract; projections stop authored extras crossing the host boundary. */
function pick(value: any, keys: readonly string[]): any {
  return Object.fromEntries(
    keys.flatMap(key => {
      const field = value[key];
      return field === undefined ? [] : [[key, field]];
    }),
  );
}
/** Returned arrays may override map/iteration; only their indexed data enters a fresh array. */
function projectArray<T, U>(
  values: readonly T[],
  project: (value: T) => U,
): U[] {
  if (!Array.isArray(values)) throw new Error('Expected an array');
  const result: U[] = [];
  for (let index = 0; index < values.length; index++)
    result.push(project(values[index]));
  return result;
}
export function work(value: Work): Work {
  return pick(value, ['path', 'title', 'cover', 'contentType']);
}
export function chapter(value: Chapter, volume = false): Chapter {
  return {
    ...pick(value, [
      'path',
      'title',
      'cover',
      'contentType',
      'number',
      'releasedAt',
      'releaseLabel',
    ]),
    ...(value.coverAspectRatio === undefined
      ? {}
      : {
          coverAspectRatio: normalizeThumbnailAspectRatio(
            value.coverAspectRatio,
          ),
        }),
    ...(value.scanlators
      ? { scanlators: projectArray(value.scanlators, item => item) }
      : {}),
    ...(volume && value.page !== undefined ? { page: value.page } : {}),
  };
}
export function details(
  value: Details,
  hasChapterPage = true,
  pluginDefault?: ContentType,
): Details {
  const result = {
    ...work(value),
    ...pick(value, [
      'summary',
      'banner',
      'status',
      'statusLabel',
      'ratingOutOfFive',
      'layout',
    ]),
    chapters: projectArray(value.chapters, item =>
      chapter(item, value.layout === ChapterLayout.Volume),
    ),
    ...(value.layout === ChapterLayout.Paged
      ? { totalPages: value.totalPages }
      : {}),
  };
  for (const key of [
    'alternativeNames',
    'authors',
    'artists',
    'genres',
  ] as const)
    if (value[key] !== undefined)
      result[key] = projectArray(value[key], item => item);
  validateDetails(result, hasChapterPage, pluginDefault);
  return result;
}
export function chapterPage(
  value: ChapterPage,
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
): ChapterPage {
  const result = {
    chapters: projectArray(value.chapters, item => chapter(item)),
  };
  validateChapterPage(result, pluginDefault, knownWorkType);
  return result;
}
export function workPage(
  value: Page<Work>,
  page: number,
  pluginDefault?: ContentType,
): Page<Work> {
  const result = {
    items: projectArray(value.items, work),
    hasNextPage: value.hasNextPage,
    ...(value.totalPages !== undefined ? { totalPages: value.totalPages } : {}),
  };
  validateWorkPage(page, result, pluginDefault);
  return result;
}
export function content(
  value: ChapterResult,
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
): ChapterResult {
  const result = pick(value, [
    'state',
    'contentType',
    'html',
    'noCache',
    'noPrefetch',
    'injectDocumentStartJavaScript',
    'message',
  ]);
  const origin = value.origin;
  if (origin !== undefined && origin !== null) result.origin = origin;
  validateChapterResult(result, pluginDefault, knownWorkType);
  return result;
}
export function homepage(value: readonly HomepageEntry[]) {
  const result = projectArray(value, item =>
    item.type === HomepageType.Custom
      ? pick(item, ['type', 'title', 'value'])
      : { type: item.type },
  );
  validateHomepage(result);
  return result;
}
export function schema(nodes: readonly (FilterNode | SettingNode)[]): any[] {
  const snapshot = cloneJsonValue(nodes);
  validateSettings(snapshot);
  return schemaNodes(snapshot);
}
function schemaNodes(nodes: readonly SettingNode[]): any[] {
  return projectArray(nodes, node => {
    if (node.type === 'group')
      return {
        type: node.type,
        label: node.label,
        children: schemaNodes(node.children),
      };
    if (node.type === 'separator') return { type: node.type };
    const result = pick(node, [
      'type',
      'key',
      'label',
      'persistence',
      'requiresRestart',
    ]);
    result.defaultValue = cloneJsonValue(node.defaultValue);
    switch (node.type) {
      case InputType.Text:
      case InputType.MultiText:
        Object.assign(result, pick(node, ['autocomplete']));
        break;
      case InputType.Number:
      case InputType.Range:
        Object.assign(result, pick(node, ['min', 'max', 'step']));
        break;
      case InputType.Picker:
      case InputType.Radio:
      case InputType.Checkbox:
      case InputType.XCheckbox:
        result.options = options(node.options);
        break;
    }
    return result;
  });
}
export function options(items: readonly { label: string; value: string }[]) {
  const result = projectArray(items, item => ({
    label: item.label,
    value: item.value,
  }));
  validateOptions(result);
  return result;
}
