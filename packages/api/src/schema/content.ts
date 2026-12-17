import type { ChapterResult, HomepageEntry, Page } from '../sdk/content-types';
import { ChapterState, type ContentType, HomepageType } from '../sdk/enums';
import { member, record, text } from './assertions';
import { assertChapterContentType } from './content-type-policy';
export {
  isAllowedChapterContentType,
  isAllowedWorkContentType,
  isContentType,
} from './content-type-policy';
export {
  validateChapter,
  validateChapterPage,
  validateDetails,
  validateWork,
  validateWorkPage,
} from './works';

export function validateHomepage(
  value: unknown,
): asserts value is readonly HomepageEntry[] {
  if (!Array.isArray(value)) throw new Error('Homepage must be an array');
  const entries = value as readonly HomepageEntry[];
  const seen = new Set<string>();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    record(entry, 'Homepage entry');
    if (entry.type === HomepageType.Custom) {
      text(entry.title, 'Homepage title', true);
      text(entry.value, 'Homepage value', true);
    }
    member(entry.type, Object.values(HomepageType), 'homepage type');
    const key = JSON.stringify([
      entry.type,
      entry.type === HomepageType.Custom ? entry.value : null,
    ]);
    if (seen.has(key)) throw new Error('Duplicate homepage action');
    seen.add(key);
  }
}

export function assertPageNumber(page: number, totalPages?: number): void {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    (totalPages !== undefined &&
      (!Number.isSafeInteger(totalPages) ||
        totalPages < 1 ||
        page > totalPages))
  )
    throw new Error(
      'Page must be a positive safe integer within totalPages when known',
    );
}

/** Browse/search pagination metadata only; does not validate every work's fields. */
export function validatePage<T>(
  page: number,
  value: unknown,
): asserts value is Page<T> {
  record(value, 'Page');
  const result = value as unknown as Page<T>;
  if (
    !result ||
    !Array.isArray(result.items) ||
    typeof result.hasNextPage !== 'boolean'
  )
    throw new Error('Page requires items and a boolean hasNextPage');
  assertPageNumber(page, result.totalPages);
  if (
    (result.totalPages !== undefined &&
      result.hasNextPage !== page < result.totalPages) ||
    (result.hasNextPage && page === Number.MAX_SAFE_INTEGER)
  )
    throw new Error('hasNextPage contradicts the page bounds');
}

export function validateChapterResult(
  value: unknown,
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
): asserts value is ChapterResult {
  record(value, 'Chapter result');
  const result = value as unknown as ChapterResult;
  if (!Object.values(ChapterState).includes(result.state))
    throw new Error('Invalid chapter state');
  if (result.contentType !== undefined)
    assertChapterContentType(
      result.contentType,
      pluginDefault,
      knownWorkType,
      'Invalid content type',
    );
  for (const fieldValue of [result.html, result.injectDocumentStartJavaScript])
    if (fieldValue !== undefined && typeof fieldValue !== 'string')
      throw new Error('Invalid chapter text');
  for (const fieldValue of [result.noCache, result.noPrefetch])
    if (fieldValue !== undefined && typeof fieldValue !== 'boolean')
      throw new Error('Invalid chapter policy');
  const origin = result.origin;
  if (origin !== undefined && origin !== null) {
    try {
      if (typeof origin !== 'string') throw new Error();
      const url = new URL(origin);
      if (
        !/^https?:$/.test(url.protocol) ||
        url.username ||
        url.password ||
        url.origin !== origin
      )
        throw new Error();
    } catch {
      throw new Error('Expected a canonical exact HTTP(S) origin');
    }
  }
  if (result.state === ChapterState.Checkpoint) {
    if (
      typeof result.message !== 'string' ||
      !result.message.trim() ||
      result.noCache !== true ||
      result.noPrefetch !== true
    )
      throw new Error('Checkpoint requires message and no-cache/no-prefetch');
  } else if (
    !result.html?.trim() &&
    !result.injectDocumentStartJavaScript?.trim()
  ) {
    throw new Error(
      'Ready chapter needs HTML or an explicit document-start producer',
    );
  }
  if (result.state === ChapterState.Ready && result.message !== undefined)
    throw new Error('Ready chapter cannot include checkpoint message');
  // This validates DATA only; it does not authorize origin or execute document-start code.
}
