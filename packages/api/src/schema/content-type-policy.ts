import { ContentType } from '../sdk/enums';

/** Zero-allocation runtime membership check for ContentType. */
export function isContentType(value: unknown): value is ContentType {
  return (
    value === ContentType.Novel ||
    value === ContentType.Image ||
    value === ContentType.Video ||
    value === ContentType.Mixed
  );
}

/**
 * Tier 1 -> Tier 2:
 * - Mixed plugins allow works of any content type.
 * - Single-type plugins require works to match pluginDefault.
 */
export function isAllowedWorkContentType(
  value: ContentType,
  pluginDefault: ContentType,
): boolean {
  return pluginDefault === ContentType.Mixed || value === pluginDefault;
}

/**
 * Tier 1 -> Tier 2 -> Tier 3:
 * - Single-type plugins require chapters to match pluginDefault.
 * - Mixed plugins:
 *   - Unknown work type allows any chapter type (cold calls / missing hints).
 *   - Mixed works allow mixed | image | video (forbid novel).
 *   - Single-type works require chapters to match knownWorkType.
 */
export function isAllowedChapterContentType(
  value: ContentType,
  pluginDefault: ContentType,
  knownWorkType?: ContentType,
): boolean {
  if (pluginDefault !== ContentType.Mixed) return value === pluginDefault;
  if (knownWorkType === undefined) return true;
  if (knownWorkType === ContentType.Mixed) return value !== ContentType.Novel;
  return value === knownWorkType;
}

export function assertWorkContentType(
  value: unknown,
  pluginDefault?: ContentType,
): asserts value is ContentType {
  if (!isContentType(value)) throw new Error('Invalid work content type');
  if (
    pluginDefault !== undefined &&
    !isAllowedWorkContentType(value, pluginDefault)
  )
    throw new Error(
      `Work content type "${value}" is incompatible with plugin defaultContentType "${pluginDefault}"`,
    );
}

export function assertChapterContentType(
  value: unknown,
  pluginDefault?: ContentType,
  knownWorkType?: ContentType,
  invalidMessage = 'Invalid chapter content type',
): asserts value is ContentType {
  if (!isContentType(value)) throw new Error(invalidMessage);
  if (
    pluginDefault !== undefined &&
    !isAllowedChapterContentType(value, pluginDefault, knownWorkType)
  )
    throw new Error(
      knownWorkType !== undefined && pluginDefault === ContentType.Mixed
        ? `Chapter content type "${value}" is incompatible with work contentType "${knownWorkType}"`
        : `Chapter content type "${value}" is incompatible with plugin defaultContentType "${pluginDefault}"`,
    );
}
