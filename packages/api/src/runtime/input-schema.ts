import { flattenSettings } from '../runtime/operation-context';
import {
  type Context,
  type FilterNode,
  InputType,
  NekoriEvents,
  resolveValues,
  validateFilters,
  validateValues,
  type Values,
} from '../sdk';

export function filterValues(
  nodes: readonly FilterNode[],
  value: unknown,
  legacy = false,
): Values {
  validateFilters(nodes);
  if (value === undefined) return resolveValues(nodes, {});
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid filter values');
  const unwrapped = Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      field && typeof field === 'object' && 'type' in field && 'value' in field
        ? field.value
        : field,
    ]),
  );
  if (legacy)
    for (const leaf of flattenSettings(nodes)) {
      const field = unwrapped[leaf.key];
      if (
        leaf.type === InputType.XCheckbox &&
        field &&
        typeof field === 'object'
      )
        unwrapped[leaf.key] = {
          include: field.include ?? [],
          exclude: field.exclude ?? [],
        };
    }
  const merged = { ...resolveValues(nodes, {}), ...unwrapped };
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
  const nodes = (await plugin.getFilters?.(ctx)) ?? [];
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
