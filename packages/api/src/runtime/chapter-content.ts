import {
  type ChapterResult,
  ChapterState,
  ContentType,
  validateChapterResult,
} from '../sdk';

/** Resolve the canonical content contract before any deprecated native DTO conversion. */
export function effectiveChapterContent(
  result: ChapterResult,
  fallback: ContentType,
  legacy = false,
): ChapterResult {
  if (!legacy) validateChapterResult(result);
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
    (result.state === ChapterState.Checkpoint && result.message !== undefined
      ? `<p>${escapeHtml(result.message)}</p>`
      : '');
  const contentType = result.contentType ?? fallback;
  return result.state === ChapterState.Checkpoint
    ? { ...result, contentType, html, noCache: true, noPrefetch: true }
    : {
        ...result,
        contentType,
        html,
        noCache: result.noCache === true,
        noPrefetch: result.noPrefetch === true,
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
