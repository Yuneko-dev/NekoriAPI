import {
  assertContextCurrent,
  flattenSettings,
} from '../runtime/operation-context';
import {
  cloneJsonValue,
  type Context,
  type FilterNode,
  InputType,
  NekoriEvents,
  resolveValues,
  snapshotValues,
  validateFilters,
  validateValues,
  type Values,
} from '../sdk';
import { FilterSchemaError } from '../sdk/guards';

export function filterValues(
  nodes: readonly FilterNode[],
  value: unknown,
): Values {
  validateFilters(nodes);
  if (value === undefined) return resolveValues(nodes, {});
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid filter values');
  const merged = { ...resolveValues(nodes, {}), ...snapshotValues(value) };
  validateValues(nodes, merged);
  return resolveValues(nodes, merged);
}
export function suggestionValues(
  nodes: readonly (FilterNode | import('../sdk').SettingNode)[],
  values: unknown,
  effective: Values,
): Values {
  if (values === undefined) return effective;
  const merged = { ...effective, ...snapshotValues(values) };
  validateValues(nodes, merged);
  return snapshotValues(merged);
}
export async function filtersFor(
  plugin: { getFilters?: (ctx: Context) => unknown },
  ctx: Context,
  dispatcher: {
    hasRequest(
      event: NekoriEvents.HomepageAction | NekoriEvents.FilterAutocomplete,
    ): boolean;
  },
  optionalDefaults = false,
): Promise<readonly FilterNode[]> {
  let raw: unknown;
  try {
    raw = await plugin.getFilters?.(ctx);
  } catch (error) {
    // A separate dynamic filter endpoint can be offline on the homepage.
    // Never suppress cancellation or validation of a returned schema.
    if (
      !optionalDefaults ||
      error instanceof FilterSchemaError ||
      (error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError'))
    )
      throw error;
    assertContextCurrent(ctx);
    return [];
  }
  const nodes = cloneJsonValue(raw ?? []);
  validateFilters(nodes);
  if (
    flattenSettings(nodes as readonly any[]).some(
      node =>
        (node.type === InputType.Text || node.type === InputType.MultiText) &&
        node.autocomplete,
    ) &&
    !dispatcher.hasRequest(NekoriEvents.FilterAutocomplete)
  )
    throw new Error(
      'Autocomplete filters require a FilterAutocomplete request handler',
    );
  return nodes as readonly FilterNode[];
}
