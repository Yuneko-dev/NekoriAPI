import { normalizeChapterContent } from '../legacy/chapter-content';
import {
  normalizePluginChapters,
  normalizePluginNovel,
} from '../legacy/chapter-page';
import type { LegacyPlugin } from '../runtime/types';
import {
  type Chapter,
  ChapterLayout,
  type ChapterPage,
  type ChapterResult,
  type Details,
  validateChapterPage,
  validateDetails,
  type Work,
  WorkStatus,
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
      ...legacyReleaseTime(chapter.releaseTime),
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
      ...(!paged && volume ? { page: chapter.page } : {}),
    };
  });
}
function legacyStatus(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return {};
  const known = Object.values(WorkStatus).find(status => status === value);
  // LNReader translates only exact enum strings; other labels are displayed verbatim.
  return known
    ? { status: known }
    : { status: WorkStatus.Unknown, statusLabel: value };
}
function legacyRating(value: unknown): number | undefined {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 5
  )
    return undefined;
  return value === 0 ? 0 : value;
}
function normalizedDetails(
  value: ReturnType<typeof normalizePluginNovel>,
  paged: boolean,
): Details {
  const volume =
    !paged &&
    value.chapters.some(
      chapter => chapter.page !== 'Default' && chapter.page?.trim(),
    );
  const ratingOutOfFive = legacyRating(value.rating);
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
    ...(ratingOutOfFive !== undefined ? { ratingOutOfFive } : {}),
    ...legacyStatus(value.status),
    layout: paged
      ? ChapterLayout.Paged
      : volume
      ? ChapterLayout.Volume
      : ChapterLayout.Flat,
    ...(paged ? { totalPages: value.totalPages } : {}),
    chapters: legacyChapters(value.chapters, paged, volume),
  } as Details;
}
async function legacyChapterPage(
  plugin: LegacyPlugin,
  path: string,
  page: number,
): Promise<ChapterPage> {
  const value = await plugin.parsePage(path, String(page));
  const result = {
    chapters: legacyChapters(
      normalizePluginChapters(plugin.id, value.chapters, 'parsePage', {
        pageOverride: String(page),
        validateNumeric: true,
      }),
      true,
    ),
  };
  validateChapterPage(result);
  return result;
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
    ...(value.state === 'checkpoint'
      ? {
          message: value.checkpointMessage?.trim()
            ? value.checkpointMessage
            : 'Chapter requires interaction',
        }
      : {}),
  } as ChapterResult;
}

/** Historical page assignments stay private; canonical details expose source page one only. */
export class LegacyContent {
  private readonly pages = new Map<string, Map<number, Chapter[]>>();
  constructor(private readonly plugin: LegacyPlugin) {}
  async details(path: string, context = 'background'): Promise<Details> {
    const raw = await this.plugin.parseNovel(path);
    const hasPage = typeof this.plugin.parsePage === 'function';
    // LNReader also uses parsePage to recover flat lists or named volumes.
    const paged =
      hasPage && raw.totalPages !== undefined && raw.totalPages !== 0;
    const value = normalizePluginNovel(this.plugin.id, raw, paged);
    const cacheKey = JSON.stringify([context, path]);
    if (!paged) {
      this.pages.delete(cacheKey);
      if (hasPage && !value.chapters.length) {
        const first = await this.plugin.parsePage(path, '1');
        value.chapters = normalizePluginChapters(
          this.plugin.id,
          first.chapters,
          'parsePage',
        );
      }
      return normalizedDetails(value, false);
    }
    const details = normalizedDetails(value, true);
    validateDetails(details);
    const groups = new Map<number, Chapter[]>();
    for (const [index, chapter] of value.chapters.entries()) {
      const page = Number(chapter.page);
      if (!Number.isSafeInteger(page) || page < 1 || page > value.totalPages)
        throw new Error('Legacy chapter page exceeds totalPages');
      const items = groups.get(page) ?? [];
      items.push(details.chapters[index]);
      groups.set(page, items);
    }
    this.remember(cacheKey, groups);
    if (!groups.has(1)) {
      // A different initially supplied page cannot stand in for source page one.
      // Preserve the other groups if this request fails, but never cache a failed empty page.
      const first = await legacyChapterPage(this.plugin, path, 1);
      groups.set(1, [...first.chapters]);
    }
    return { ...details, chapters: groups.get(1)! };
  }
  async page(path: string, page: number, context = 'background') {
    const cacheKey = JSON.stringify([context, path]);
    const cached = this.pages.get(cacheKey)?.get(page);
    if (cached) return { chapters: cached };
    const result = await legacyChapterPage(this.plugin, path, page);
    const groups = this.pages.get(cacheKey) ?? new Map<number, Chapter[]>();
    groups.set(page, [...result.chapters]);
    this.remember(cacheKey, groups);
    return result;
  }
  private remember(path: string, groups: Map<number, Chapter[]>) {
    this.pages.delete(path);
    this.pages.set(path, groups);
    if (this.pages.size > 8) this.pages.delete(this.pages.keys().next().value!);
  }
}
