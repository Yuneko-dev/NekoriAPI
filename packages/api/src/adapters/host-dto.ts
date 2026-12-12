import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  type Details,
  validateChapterResult,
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
    page: page ?? chapter.page ?? 'Default',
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
          ? '1'
          : details.layout === ChapterLayout.Flat
          ? 'Default'
          : undefined,
      ),
    ),
  };
}
export function chapterContentDto(
  result: ChapterResult,
  fallback: ContentType,
) {
  validateChapterResult(result);
  if (result.origin !== undefined)
    throw new Error(
      'TODO: explicit chapter origin overrides require native host support',
    );
  if (result.injectDocumentStartJavaScript !== undefined)
    throw new Error(
      'TODO: document-start JavaScript requires native host support',
    );
  const html =
    result.html ??
    (result.state === ChapterState.Checkpoint
      ? `<p>${escapeHtml(result.message)}</p>`
      : '');
  return {
    state: result.state,
    type: result.contentType ?? fallback,
    html,
    noCache:
      result.state === ChapterState.Checkpoint || result.noCache === true,
    noPrefetch:
      result.state === ChapterState.Checkpoint || result.noPrefetch === true,
    ...(result.state === ChapterState.Checkpoint
      ? { checkpointMessage: result.message }
      : {}),
  };
}
function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    character =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[
        character
      ]!),
  );
}
