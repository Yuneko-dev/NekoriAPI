import { normalizeChapterContent } from '../legacy/chapter-content';
import {
  normalizePluginChapters,
  normalizePluginNovel,
} from '../legacy/chapter-page';
import type { LegacyPlugin } from '../runtime/types';
import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  type Details,
  type Work,
} from '../sdk';
import { normalizeLegacyHtml } from './legacy-html';
import { legacyReleaseTime } from './legacy-release-time';

export function legacyWork(value: any): Work {
  return {
    path: value.path,
    title: value.name ?? value.title ?? 'Untitled',
    ...(value.cover !== undefined ? { cover: value.cover } : {}),
    ...(value.contentType !== undefined
      ? { contentType: value.contentType }
      : {}),
  };
}
function list(value: any): string[] | undefined {
  return Array.isArray(value)
    ? value
    : typeof value === 'string' && value
    ? [value]
    : undefined;
}
export function legacyChapters(
  chapters: any[],
  paged: boolean,
  volume = false,
): Chapter[] {
  return chapters.map((chapter, index) => {
    const { releasedAt, releaseText } = legacyReleaseTime(chapter.releaseTime);
    return {
      path: chapter.path,
      title: chapter.name ?? chapter.title ?? `Chapter ${index + 1}`,
      ...(chapter.cover !== undefined ? { cover: chapter.cover } : {}),
      ...(chapter.contentType !== undefined
        ? { contentType: chapter.contentType }
        : {}),
      ...(chapter.chapterNumber !== undefined
        ? { number: chapter.chapterNumber }
        : {}),
      ...(releasedAt !== undefined ? { releasedAt } : {}),
      ...(chapter.scanlator
        ? {
            scanlators:
              typeof chapter.scanlator === 'string'
                ? chapter.scanlator
                    .split(',')
                    .map((item: string) => item.trim())
                    .filter(Boolean)
                : list(chapter.scanlator),
          }
        : {}),
      ...(paged || releaseText !== undefined
        ? {
            compatibility: {
              ...(paged ? { sourcePage: chapter.page } : {}),
              ...(releaseText !== undefined ? { releaseText } : {}),
            },
          }
        : {}),
      ...(!paged && volume ? { page: chapter.page } : {}),
    };
  });
}
export async function legacyDetails(
  plugin: LegacyPlugin,
  path: string,
): Promise<Details> {
  const paged = typeof plugin.parsePage === 'function';
  const value = normalizePluginNovel(
    plugin.id,
    await plugin.parseNovel(path),
    paged,
  );
  const volume =
    !paged &&
    value.chapters.some(
      chapter => chapter.page !== 'Default' && chapter.page?.trim(),
    );
  return {
    ...legacyWork(value),
    ...((value.summary ?? value.desc ?? value.description) !== undefined
      ? { summary: value.summary ?? value.desc ?? value.description }
      : {}),
    ...(value.author !== undefined ? { authors: list(value.author) } : {}),
    ...(value.artist !== undefined ? { artists: list(value.artist) } : {}),
    ...((value.genres ?? value.tags ?? value.genre) !== undefined
      ? {
          genres:
            typeof (value.genres ?? value.tags ?? value.genre) === 'string'
              ? (value.genres ?? value.tags ?? value.genre)
                  .split(',')
                  .map((item: string) => item.trim())
                  .filter(Boolean)
              : list(value.genres ?? value.tags ?? value.genre),
        }
      : {}),
    ...((value.alternativeNames ?? value.altNames) !== undefined
      ? {
          alternativeNames:
            typeof (value.alternativeNames ?? value.altNames) === 'string'
              ? (value.alternativeNames ?? value.altNames)
                  .split(/[,;/|]/)
                  .map((item: string) => item.trim())
                  .filter(Boolean)
              : list(value.alternativeNames ?? value.altNames),
        }
      : {}),
    ...(value.rating !== undefined ? { ratingOutOfFive: value.rating } : {}),
    ...(value.status !== undefined ? { status: value.status } : {}),
    layout: paged
      ? ChapterLayout.Paged
      : volume
      ? ChapterLayout.Volume
      : ChapterLayout.Flat,
    ...(paged ? { totalPages: value.totalPages } : {}),
    chapters: legacyChapters(value.chapters, paged, volume),
  } as Details;
}
export async function legacyChapterPage(
  plugin: LegacyPlugin,
  path: string,
  page: number,
) {
  const value = await plugin.parsePage(path, String(page));
  return {
    chapters: legacyChapters(
      normalizePluginChapters(plugin.id, value.chapters, 'parsePage', {
        pageOverride: String(page),
        validateNumeric: true,
      }),
      true,
    ),
  };
}
export async function legacyChapter(
  plugin: LegacyPlugin,
  path: string,
): Promise<ChapterResult> {
  const value = normalizeChapterContent(
    await plugin.parseChapter(path),
    plugin.isNekoriPlugin === true,
  );
  return {
    state: value.state,
    contentType: value.type,
    html:
      plugin.isNekoriPlugin === true
        ? value.html
        : normalizeLegacyHtml(value.html),
    noCache: value.noCache === true,
    noPrefetch: value.noPrefetch === true,
    ...(value.checkpointMessage !== undefined
      ? { message: value.checkpointMessage }
      : {}),
  } as ChapterResult;
}
