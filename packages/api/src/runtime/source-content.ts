import {
  assertChapterContentType,
  assertWorkContentType,
  isContentType,
} from '../schema/content-type-policy';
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
  private readonly policyDefault: ContentType | undefined;
  constructor(
    private readonly plugin: OperationSource,
    private readonly isLegacy = false,
    defaultContentType?: ContentType,
  ) {
    this.policyDefault = isLegacy
      ? undefined
      : defaultContentType ?? plugin.defaultContentType ?? ContentType.Novel;
  }
  private key(ctx: Context, work: string) {
    return JSON.stringify([contextIdentity(ctx), work]);
  }
  rememberWorks(ctx: Context, works: readonly Work[]) {
    assertContextCurrent(ctx);
    if (!this.isLegacy && this.policyDefault !== ContentType.Mixed) return;
    for (const work of works)
      this.touch(this.key(ctx, work.path), work.contentType);
  }
  private touch(work: string, type?: ContentType, overwrite = false) {
    const resolved = overwrite ? type : type ?? this.works.get(work);
    this.works.delete(work);
    this.works.set(work, resolved);
    if (this.works.size > 8) {
      const oldest = this.works.keys().next().value!;
      this.works.delete(oldest);
      this.chapters.delete(oldest);
    }
  }
  private rememberChapters(work: string, chapters: readonly Chapter[]) {
    this.touch(work);
    let map = this.chapters.get(work);
    for (const chapter of chapters) {
      if (chapter.contentType === undefined) continue;
      if (!map) {
        map = new Map<string, ContentType | undefined>();
        this.chapters.set(work, map);
      }
      map.set(chapter.path, chapter.contentType);
    }
  }
  async details(ctx: Context, path: string): Promise<Details> {
    const value = await this.plugin.details({ ctx, path });
    const hasChapterPage = typeof this.plugin.getChapterPage === 'function';
    validateDetails(value, hasChapterPage, this.policyDefault);
    const result = canonical.details(value, hasChapterPage, this.policyDefault);
    assertContextCurrent(ctx);
    const cacheWork = this.key(ctx, path);
    const effectiveWorkType = result.contentType ?? this.policyDefault;
    this.touch(
      cacheWork,
      this.isLegacy ? result.contentType : effectiveWorkType,
      true,
    );
    this.chapters.delete(cacheWork);
    if (
      this.isLegacy ||
      (this.policyDefault === ContentType.Mixed &&
        effectiveWorkType === ContentType.Mixed)
    )
      this.rememberChapters(cacheWork, result.chapters);
    return result;
  }
  async page(ctx: Context, path: string, page: number): Promise<ChapterPage> {
    if (!this.plugin.getChapterPage)
      throw new Error('Plugin does not implement getChapterPage');
    assertPageNumber(page);
    const value = await this.plugin.getChapterPage({ ctx, path, page });
    const cacheWork = this.key(ctx, path);
    const knownWorkType = this.isLegacy ? undefined : this.works.get(cacheWork);
    validateChapterPage(value, this.policyDefault, knownWorkType);
    const result = canonical.chapterPage(
      value,
      this.policyDefault,
      knownWorkType,
    );
    assertContextCurrent(ctx);
    const effectiveWorkType = knownWorkType ?? this.policyDefault;
    if (
      this.isLegacy ||
      (this.policyDefault === ContentType.Mixed &&
        effectiveWorkType === ContentType.Mixed)
    )
      this.rememberChapters(cacheWork, result.chapters);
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
        if (!isContentType(hint))
          throw new Error('Invalid chapter content hint');
      if (this.policyDefault !== undefined) {
        if (supplied.workContentType !== undefined)
          assertWorkContentType(supplied.workContentType, this.policyDefault);
        if (supplied.chapterContentType !== undefined)
          assertChapterContentType(
            supplied.chapterContentType,
            this.policyDefault,
            supplied.workContentType,
          );
      }
    }
    const value = await this.plugin.chapter({ ctx, path, work });
    assertContextCurrent(ctx);
    const cacheWork = this.key(ctx, work);
    const tracksHints =
      this.isLegacy || this.policyDefault === ContentType.Mixed;
    if (tracksHints) this.touch(cacheWork);
    const knownWorkType =
      !this.isLegacy && this.policyDefault === ContentType.Mixed
        ? supplied?.workContentType ??
          (supplied === undefined ? this.works.get(cacheWork) : undefined)
        : undefined;
    const fallback =
      (supplied === undefined
        ? tracksHints
          ? this.chapters.get(cacheWork)?.get(path) ?? this.works.get(cacheWork)
          : undefined
        : supplied.chapterContentType ?? supplied.workContentType) ??
      this.policyDefault ??
      this.plugin.defaultContentType ??
      ContentType.Novel;
    return effectiveChapterContent(
      value,
      fallback,
      permissions,
      capabilities,
      this.policyDefault,
      knownWorkType,
    );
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
