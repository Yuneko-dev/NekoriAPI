import { flattenSettings } from '../runtime/operation-context';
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
): Promise<readonly FilterNode[]> {
  const nodes = cloneJsonValue((await plugin.getFilters?.(ctx)) ?? []);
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
