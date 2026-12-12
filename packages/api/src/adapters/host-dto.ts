import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  type Details,
  type Work,
} from '../sdk';

export const workDto = (work: Work) => ({ ...work, name: work.title });
export function chapterDto(chapter: Chapter, page?: string) {
  return {
    ...chapter,
    name: chapter.title,
    chapterNumber: chapter.number,
    releaseTime: chapter.releasedAt,
    scanlator: chapter.scanlators?.join(', '),
    page:
      page ??
      (chapter as Chapter & { compatibility?: { sourcePage?: string } })
        .compatibility?.sourcePage ??
      chapter.page ??
      'Default',
  };
}
export function detailsDto(details: Details) {
  const paged = details.layout === ChapterLayout.Paged;
  return {
    ...workDto(details),
    alternativeNames: details.alternativeNames,
    author: details.authors?.join(', '),
    artist: details.artists?.join(', '),
    genres: details.genres?.join(', '),
    totalPages: paged ? details.totalPages : 0,
    __nekoriLayout: details.layout.toUpperCase(),
    chapters: details.chapters.map(chapter =>
      chapterDto(
        chapter,
        paged
          ? (chapter as Chapter & { compatibility?: { sourcePage?: string } })
              .compatibility?.sourcePage ?? '1'
          : details.layout === ChapterLayout.Flat
          ? 'Default'
          : undefined,
      ),
    ),
  };
}
/** Deprecated host shape; the input already has effective canonical type/HTML/policy. */
export function chapterContentDto(result: ChapterResult) {
  return {
    state: result.state,
    type: result.contentType,
    html: result.html,
    noCache: result.noCache,
    noPrefetch: result.noPrefetch,
    ...(result.state === ChapterState.Checkpoint
      ? { checkpointMessage: result.message }
      : {}),
  };
}
