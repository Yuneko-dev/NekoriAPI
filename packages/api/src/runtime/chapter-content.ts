import { record } from '../schema/assertions';
import { assertChapterContentType } from '../schema/content-type-policy';
import {
  assertHostPermission,
  type CompiledHostPermissions,
} from '../schema/host-permissions';
import { type ChapterResult, ChapterState, ContentType } from '../sdk';
import { content as canonicalContent } from './canonical-output';
import type { HostBindings } from './types';

/** Resolve every source format through the same canonical content and capability checks. */
export function effectiveChapterContent(
  result: ChapterResult,
  fallback: ContentType,
  permissions: CompiledHostPermissions,
  capabilities?: HostBindings['capabilities'],
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
): ChapterResult {
  // Project first: validate and authorize the same detached snapshot (including getters).
  record(result, 'Chapter result');
  result = canonicalContent(result, pluginDefault, knownWorkType);
  // TODO(hostPermissions): hosts may opt in once their permission controls are ready.
  if (capabilities?.enforceHostPermissions === true && result.origin != null)
    assertHostPermission(permissions, result.origin);
  if (
    result.injectDocumentStartJavaScript !== undefined &&
    capabilities?.documentStartJavaScript !== true
  ) {
    throw new Error('Host does not support document-start JavaScript');
  }
  const html =
    result.html ??
    (result.state === ChapterState.Checkpoint && result.message !== undefined
      ? `<p>${escapeHtml(result.message)}</p>`
      : '');
  const contentType = result.contentType ?? fallback;
  if (pluginDefault !== undefined)
    assertChapterContentType(contentType, pluginDefault, knownWorkType);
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
