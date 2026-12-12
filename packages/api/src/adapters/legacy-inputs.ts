import type { LegacyPlugin } from '../runtime/types';
import {
  type FilterNode,
  InputType,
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
/** Convert the historical dictionary once at the boundary; retain raw keys and values. */
export function legacyInputs(
  fields: LegacyPlugin = {},
): readonly SettingNode[] {
  return Object.entries(fields).map(([key, field]) => {
    const type = types[field.type ?? 'Text'];
    if (!type) throw new Error(`Unsupported legacy input type: ${field.type}`);
    let defaultValue = field.value;
    if (type === InputType.XCheckbox)
      defaultValue = {
        include: defaultValue?.include ?? [],
        exclude: defaultValue?.exclude ?? [],
      };
    const options = field.options?.map((option: any) =>
      typeof option === 'string' ? { label: option, value: option } : option,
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
  legacyInputs(plugin.filters) as readonly FilterNode[];
