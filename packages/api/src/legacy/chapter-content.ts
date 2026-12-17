type ChapterContent = Record<string, any>;

/** Normalize legacy LNReader strings upward into the official Nekori chapter contract. */
export function normalizeChapterContent(
  value: unknown,
  isNekoriPlugin?: boolean,
): ChapterContent {
  if (typeof value === 'string' && isNekoriPlugin !== true) {
    return {
      state: 'ready',
      type: 'novel',
      html: value,
      noCache: false,
      noPrefetch: false,
    };
  }
  if (isNekoriPlugin === false || !value || typeof value !== 'object')
    throw new Error('Invalid chapter response');
  const chapter = value as ChapterContent & { checkpointMessage?: string };
  if (
    (chapter.state !== 'ready' && chapter.state !== 'checkpoint') ||
    typeof chapter.type !== 'string' ||
    !['novel', 'mixed', 'image', 'video'].includes(chapter.type) ||
    typeof chapter.html !== 'string' ||
    (chapter.noCache !== undefined && typeof chapter.noCache !== 'boolean') ||
    (chapter.noPrefetch !== undefined &&
      typeof chapter.noPrefetch !== 'boolean') ||
    (chapter.checkpointMessage !== undefined &&
      typeof chapter.checkpointMessage !== 'string')
  ) {
    throw new Error('Invalid chapter response');
  }
  return chapter.state === 'checkpoint'
    ? { ...chapter, noCache: true, noPrefetch: true }
    : chapter;
}
