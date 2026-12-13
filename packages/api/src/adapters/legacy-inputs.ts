import type { LegacyPlugin } from '../runtime/types';
import {
  type FilterNode,
  InputType,
  type Option,
  type SettingNode,
  type Values,
} from '../sdk';

const types: Record<string, InputType> = {
  Text: InputType.Text,
  MultiText: InputType.MultiText,
  Picker: InputType.Picker,
  Select: InputType.Picker,
  Checkbox: InputType.Checkbox,
  CheckboxGroup: InputType.Checkbox,
  XCheckbox: InputType.XCheckbox,
  Switch: InputType.Switch,
};
// Old pickers can use a sentinel (often '') for the site's own default.
// Repair only the UI schema, not the options object passed back to the plugin.
function legacyOptions(
  raw: readonly (string | Option)[] | undefined,
  pickerDefault: unknown,
) {
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error('Options must be an array');
  const options = new Map<string, Option>();
  for (const entry of raw) {
    const option =
      typeof entry === 'string' ? { label: entry, value: entry } : entry;
    if (!options.has(option.value)) options.set(option.value, option);
  }
  if (typeof pickerDefault === 'string' && !options.has(pickerDefault))
    options.set(pickerDefault, {
      label: pickerDefault || 'Default',
      value: pickerDefault,
    });
  return [...options.values()];
}
/** Convert the historical dictionary once at the boundary; retain raw keys and values. */
export function legacyInputs(
  fields: LegacyPlugin = {},
  kind: 'filter' | 'setting' = 'setting',
): readonly SettingNode[] {
  return Object.entries(fields).map(([key, field]) => {
    const type = types[field.type ?? 'Text'];
    if (!type) throw new Error(`Unsupported legacy input type: ${field.type}`);
    let defaultValue = field.value;
    // Historical Switch settings sometimes used the empty string for "off".
    if (kind === 'setting' && type === InputType.Switch && defaultValue === '')
      defaultValue = false;
    // Published LNReader checkbox filters use '' for an empty selection.
    if (type === InputType.Checkbox && defaultValue === '') defaultValue = [];
    if (type === InputType.XCheckbox)
      defaultValue = {
        include: defaultValue?.include ?? [],
        exclude: defaultValue?.exclude ?? [],
      };
    const options = legacyOptions(
      field.options,
      type === InputType.Picker ? defaultValue : undefined,
    );
    return {
      type,
      key,
      label: field.label ?? key,
      defaultValue,
      ...(options ? { options } : {}),
      ...(field.autocomplete === true ? { autocomplete: true } : {}),
    } as SettingNode;
  });
}
export function legacyFilterPayload(plugin: LegacyPlugin, values?: Values) {
  const fields = plugin.filters;
  if (values === undefined) return fields;
  return Object.fromEntries(
    Object.entries(fields ?? {}).map(([key, field]: [string, any]) => [
      key,
      { ...field, value: values[key] ?? field.value },
    ]),
  );
}
export const legacyFilters = (plugin: LegacyPlugin) =>
  legacyInputs(plugin.filters, 'filter') as readonly FilterNode[];
