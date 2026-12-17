import { normalizeThumbnailAspectRatio } from '../sdk/chapter-thumbnails';
import type {
  Chapter,
  ChapterPage,
  Details,
  Page,
  Work,
} from '../sdk/content-types';
import { ChapterLayout, type ContentType, WorkStatus } from '../sdk/enums';
import { member, optionalText, record, stringArray, text } from './assertions';
import { assertPageNumber, validatePage } from './content';
import {
  assertChapterContentType,
  assertWorkContentType,
} from './content-type-policy';
import { isReleasedAt } from './dates';

/** Paths are opaque identities; validate their type without changing their bytes. */
export function validateWork(
  value: unknown,
  pluginDefault?: ContentType,
): asserts value is Work {
  record(value, 'Work');
  text(value.path, 'Work path');
  text(value.title, 'Work title');
  optionalText(value.cover, 'Work cover');
  if (value.contentType !== undefined)
    assertWorkContentType(value.contentType, pluginDefault);
}

export function validateChapter(
  value: unknown,
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
): asserts value is Chapter {
  record(value, 'Chapter');
  text(value.path, 'Chapter path');
  text(value.title, 'Chapter title');
  optionalText(value.cover, 'Chapter cover');
  if (value.coverAspectRatio !== undefined) {
    if (value.cover === undefined)
      throw new Error('Chapter cover aspect ratio requires a cover');
    normalizeThumbnailAspectRatio(value.coverAspectRatio);
  }
  optionalText(value.page, 'Chapter volume label');
  if (value.contentType !== undefined)
    assertChapterContentType(value.contentType, pluginDefault, knownWorkType);
  if (
    value.number !== undefined &&
    (typeof value.number !== 'number' || !Number.isFinite(value.number))
  )
    throw new Error('Chapter number must be finite');
  if (
    value.releasedAt !== undefined &&
    (typeof value.releasedAt !== 'string' || !isReleasedAt(value.releasedAt))
  )
    throw new Error('Invalid chapter releasedAt timestamp');
  if (value.releaseLabel !== undefined) {
    text(value.releaseLabel, 'Chapter release label', true);
    if (value.releasedAt !== undefined)
      throw new Error('A chapter cannot have both releasedAt and releaseLabel');
  }
  if (value.scanlators !== undefined)
    stringArray(value.scanlators, 'Chapter scanlators');
}

export function validateChapterPage(
  value: unknown,
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
): asserts value is ChapterPage {
  record(value, 'Chapter page');
  if (!Array.isArray(value.chapters))
    throw new Error('Chapter page requires a chapters array');
  for (const chapter of value.chapters)
    validateChapter(chapter, pluginDefault, knownWorkType);
}

export function validateDetails(
  value: unknown,
  hasChapterPage = true,
  pluginDefault?: ContentType,
): asserts value is Details {
  validateWork(value, pluginDefault);
  const details = value as unknown as Record<string, unknown>;
  for (const name of ['alternativeNames', 'authors', 'artists', 'genres'])
    if (details[name] !== undefined) stringArray(details[name], name);
  optionalText(details.summary, 'Work summary');
  if (details.banner !== null) optionalText(details.banner, 'Work banner');
  if (details.status !== undefined)
    member(details.status, Object.values(WorkStatus), 'work status');
  if (details.statusLabel !== undefined) {
    text(details.statusLabel, 'Work status label', true);
    if (details.status !== WorkStatus.Unknown)
      throw new Error('A work status label requires the Unknown status');
  }
  if (
    details.ratingOutOfFive !== undefined &&
    (typeof details.ratingOutOfFive !== 'number' ||
      !Number.isFinite(details.ratingOutOfFive) ||
      details.ratingOutOfFive < 0 ||
      details.ratingOutOfFive > 5)
  )
    throw new Error('Work rating must be between 0 and 5');
  member(details.layout, Object.values(ChapterLayout), 'chapter layout');
  const effectiveWorkType =
    pluginDefault !== undefined
      ? value.contentType ?? pluginDefault
      : undefined;
  validateChapterPage(details, pluginDefault, effectiveWorkType);
  if (details.layout === ChapterLayout.Paged) {
    if (!hasChapterPage)
      throw new Error('Paged details require getChapterPage');
    if (details.totalPages === undefined)
      throw new Error('Paged details require totalPages');
    assertPageNumber(1, details.totalPages as number);
  } else if (details.totalPages !== undefined)
    throw new Error('Only paged details may declare totalPages');
  if (
    details.layout === ChapterLayout.Volume &&
    !details.chapters.some(chapter => chapter.page?.trim())
  )
    throw new Error('Volume details require a chapter volume label');
}

export function validateWorkPage(
  page: number,
  value: unknown,
  pluginDefault?: ContentType,
): asserts value is Page<Work> {
  record(value, 'Work page');
  validatePage(page, value as unknown as Page<Work>);
  for (const work of value.items as unknown[])
    validateWork(work, pluginDefault);
}
