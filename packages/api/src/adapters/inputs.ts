import { flattenSettings } from '../runtime/operation-context';
import {
  type Context,
  type FilterNode,
  InputType,
  NekoriEvents,
  resolveValues,
  type SettingNode,
  validateFilters,
  validateSchema,
  validateValues,
  type Values,
} from '../sdk';

const filterTypes: Record<string, string> = {
  text: 'Text',
  multitext: 'MultiText',
  picker: 'Picker',
  checkbox: 'Checkbox',
  xcheckbox: 'XCheckbox',
  switch: 'Switch',
};
const settingTypes: Record<string, string> = {
  text: 'Text',
  picker: 'Select',
  checkbox: 'CheckboxGroup',
  switch: 'Switch',
};

export function nativeInputs(
  nodes: readonly FilterNode[] | readonly SettingNode[],
  values: Values,
  settings = false,
) {
  const result: Record<string, any> = Object.create(null);
  for (const leaf of validateSchema(nodes, settings ? 'setting' : 'filter')) {
    const type = (settings ? settingTypes : filterTypes)[leaf.type];
    let reason: string | undefined;
    if (!type)
      reason = `TODO: native ${
        settings ? 'settings' : 'filters'
      } UI does not support input type ${leaf.type}`;
    if (
      settings &&
      'persistence' in leaf &&
      leaf.persistence &&
      leaf.persistence !== 'persistent'
    )
      reason = `TODO: native settings UI does not support ${leaf.persistence} persistence`;
    Object.defineProperty(result, leaf.key, {
      value: reason
        ? {
            type: 'Unsupported',
            label: leaf.label,
            reason,
            value: values[leaf.key],
          }
        : { ...leaf, type, value: values[leaf.key] },
      enumerable: true,
    });
  }
  return result;
}
export function filterValues(
  nodes: readonly FilterNode[],
  value: unknown,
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
