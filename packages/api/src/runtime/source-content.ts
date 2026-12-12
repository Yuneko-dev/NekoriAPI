import {
  chapterContentDto,
  chapterDto,
  detailsDto,
} from '../adapters/host-dto';
import {
  assertPageNumber,
  type Chapter,
  ContentType,
  type Context,
  type OperationSource,
  validateChapterPage,
  validateDetails,
  type Work,
} from '../sdk';
import { effectiveChapterContent } from './chapter-content';

/** Hints are scoped to this plugin and the exact work/chapter pair, never a previous document. */
export class SourceContent {
  private readonly works = new Map<string, ContentType | undefined>();
  private readonly chapters = new Map<
    string,
    Map<string, ContentType | undefined>
  >();
  constructor(
    private readonly plugin: OperationSource,
    private readonly legacy = false,
  ) {}
  rememberWorks(works: readonly Work[]) {
    for (const work of works) this.touch(work.path, work.contentType);
  }
  private touch(work: string, type = this.works.get(work)) {
    this.works.delete(work);
    this.works.set(work, type);
    if (this.works.size > 8) {
      const oldest = this.works.keys().next().value!;
      this.works.delete(oldest);
      this.chapters.delete(oldest);
    }
  }
  private rememberChapters(work: string, chapters: readonly Chapter[]) {
    this.touch(work);
    const map =
      this.chapters.get(work) ?? new Map<string, ContentType | undefined>();
    for (const chapter of chapters) map.set(chapter.path, chapter.contentType);
    this.chapters.set(work, map);
  }
  async call(ctx: Context, method: string, args: any): Promise<unknown> {
    switch (method) {
      case 'parseNovel':
      case 'details': {
        const value = await this.plugin.details({ ctx, path: args.path });
        validateDetails(
          this.legacy ? legacyDates(value) : value,
          typeof this.plugin.getChapterPage === 'function',
        );
        this.touch(args.path, value.contentType);
        this.chapters.delete(args.path);
        this.rememberChapters(args.path, value.chapters);
        return method === 'details' ? value : detailsDto(value);
      }
      case 'parsePage':
      case 'getChapterPage': {
        if (!this.plugin.getChapterPage)
          throw new Error('Plugin does not implement getChapterPage');
        const page =
          method === 'parsePage' &&
          typeof args.page === 'string' &&
          /^[1-9]\d*$/.test(args.page)
            ? Number(args.page)
            : args.page;
        assertPageNumber(page);
        const value = await this.plugin.getChapterPage({
          ctx,
          path: args.path,
          page,
        });
        validateChapterPage(this.legacy ? legacyDates(value) : value);
        this.rememberChapters(args.path, value.chapters);
        return method === 'getChapterPage'
          ? value
          : {
              chapters: value.chapters.map(chapter =>
                chapterDto(chapter, String(page)),
              ),
            };
      }
      case 'parseChapter':
      case 'chapter': {
        if (
          (method === 'chapter' || !this.legacy) &&
          typeof args.work !== 'string'
        )
          throw new Error('Chapter requires the raw work path');
        const value = await this.plugin.chapter({
          ctx,
          path: args.path,
          work: args.work,
        });
        this.touch(args.work);
        const fallback =
          this.chapters.get(args.work)?.get(args.path) ??
          this.works.get(args.work) ??
          this.plugin.defaultContentType ??
          ContentType.Novel;
        const content = effectiveChapterContent(value, fallback, this.legacy);
        return method === 'chapter' ? content : chapterContentDto(content);
      }
      case 'resolveUrl': {
        const url = this.plugin.resolveUrl
          ? await this.plugin.resolveUrl({
              ctx,
              path: args.path,
              kind: args.isNovel ? 'work' : 'chapter',
            })
          : ctx.baseUrl + args.path;
        if (typeof url !== 'string')
          throw new Error('resolveUrl must return a string');
        return { url };
      }
      default:
        throw new Error(`Unsupported source method: ${method}`);
    }
  }
}

// Historical date strings are opaque source metadata, not authored V3 timestamps.
function legacyDates<T extends { chapters: readonly Chapter[] }>(value: T): T {
  return {
    ...value,
    chapters: value.chapters.map(
      ({ releasedAt: _releasedAt, ...chapter }) => chapter,
    ),
  };
}
