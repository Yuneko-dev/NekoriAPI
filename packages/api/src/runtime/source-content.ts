import type { CompiledHostPermissions } from '../schema/host-permissions';
import {
  assertPageNumber,
  type Chapter,
  type ChapterPage,
  type ChapterResult,
  cloneJsonValue,
  ContentType,
  type Context,
  type Details,
  type OperationSource,
  validateChapterPage,
  validateDetails,
  type Work,
} from '../sdk';
import * as canonical from './canonical-output';
import { effectiveChapterContent } from './chapter-content';
import { assertContextCurrent, contextIdentity } from './operation-context';

/** Exact work/chapter hints never borrow state from an unrelated source or document. */
export class SourceContent {
  private readonly works = new Map<string, ContentType | undefined>();
  private readonly chapters = new Map<
    string,
    Map<string, ContentType | undefined>
  >();
  constructor(private readonly plugin: OperationSource) {}
  private key(ctx: Context, work: string) {
    return JSON.stringify([contextIdentity(ctx), work]);
  }
  rememberWorks(ctx: Context, works: readonly Work[]) {
    assertContextCurrent(ctx);
    for (const work of works)
      this.touch(this.key(ctx, work.path), work.contentType);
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
  async details(ctx: Context, path: string): Promise<Details> {
    const value = await this.plugin.details({ ctx, path });
    validateDetails(value, typeof this.plugin.getChapterPage === 'function');
    const result = canonical.details(value);
    assertContextCurrent(ctx);
    this.touch(this.key(ctx, path), result.contentType);
    this.chapters.delete(this.key(ctx, path));
    this.rememberChapters(this.key(ctx, path), result.chapters);
    return result;
  }
  async page(ctx: Context, path: string, page: number): Promise<ChapterPage> {
    if (!this.plugin.getChapterPage)
      throw new Error('Plugin does not implement getChapterPage');
    assertPageNumber(page);
    const value = await this.plugin.getChapterPage({ ctx, path, page });
    validateChapterPage(value);
    const result = canonical.chapterPage(value);
    assertContextCurrent(ctx);
    this.rememberChapters(this.key(ctx, path), result.chapters);
    return result;
  }
  async chapter(
    ctx: Context,
    path: string,
    work: string,
    permissions: CompiledHostPermissions,
    hints?: unknown,
    capabilities?: { readonly documentStartJavaScript?: boolean },
  ): Promise<ChapterResult> {
    if (typeof work !== 'string')
      throw new Error('Chapter requires the raw work path');
    const supplied =
      hints === undefined
        ? undefined
        : (cloneJsonValue(hints, true) as {
            workContentType?: ContentType;
            chapterContentType?: ContentType;
          });
    if (supplied !== undefined) {
      if (
        !supplied ||
        typeof supplied !== 'object' ||
        Array.isArray(supplied) ||
        Object.keys(supplied).some(
          key => key !== 'workContentType' && key !== 'chapterContentType',
        )
      )
        throw new Error('Invalid chapter content hints');
      for (const hint of Object.values(supplied))
        if (!Object.values(ContentType).includes(hint as ContentType))
          throw new Error('Invalid chapter content hint');
    }
    const value = await this.plugin.chapter({ ctx, path, work });
    assertContextCurrent(ctx);
    const cacheWork = this.key(ctx, work);
    this.touch(cacheWork);
    const fallback =
      (supplied === undefined
        ? this.chapters.get(cacheWork)?.get(path) ?? this.works.get(cacheWork)
        : supplied.chapterContentType ?? supplied.workContentType) ??
      this.plugin.defaultContentType ??
      ContentType.Novel;
    return effectiveChapterContent(value, fallback, permissions, capabilities);
  }
  async resolveUrl(ctx: Context, path: string, kind: 'work' | 'chapter') {
    if (kind !== 'work' && kind !== 'chapter')
      throw new Error('resolveUrl requires work or chapter kind');
    const url = this.plugin.resolveUrl
      ? await this.plugin.resolveUrl({ ctx, path, kind })
      : ctx.baseUrl + path;
    if (typeof url !== 'string')
      throw new Error('resolveUrl must return a string');
    return { url };
  }
}
