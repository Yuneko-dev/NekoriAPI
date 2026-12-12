import { flattenSettings, V3_SETTINGS_KEY } from '../runtime/operation-context';
import {
  cloneJsonValue,
  type Context,
  resolveValues,
  type SettingNode,
  validateFieldValue,
} from '../sdk';

export function saveSetting(
  ctx: Context,
  schema: readonly SettingNode[],
  args: any,
) {
  const leaf = flattenSettings(schema).find(
    node => node.key === args.storageKey,
  );
  if (!leaf) throw new Error(`Unknown setting: ${args.storageKey}`);
  if (leaf.persistence && leaf.persistence !== 'persistent')
    throw new Error(
      `TODO: ${leaf.persistence} setting writes require native lifecycle support`,
    );
  validateFieldValue(leaf, args.value);
  const resolved = resolveValues([leaf], { [leaf.key]: args.value });
  const saved = ctx.storage.get(V3_SETTINGS_KEY);
  const overrides =
    saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  ctx.storage.set(
    V3_SETTINGS_KEY,
    cloneJsonValue({ ...overrides, [leaf.key]: resolved[leaf.key] }),
  );
  return null;
}
