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
export async function filtersFor(
  plugin: { getFilters?: (ctx: Context) => unknown },
  ctx: Context,
  dispatcher: {
    hasRequest(
      event: NekoriEvents.HomepageAction | NekoriEvents.FilterInput,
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
    !dispatcher.hasRequest(NekoriEvents.FilterInput)
  )
    throw new Error(
      'Autocomplete filters require a FilterInput request handler',
    );
  return nodes as readonly FilterNode[];
}
