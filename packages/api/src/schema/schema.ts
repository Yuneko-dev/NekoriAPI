import { InputType, SettingPersistence } from '../sdk/enums';
import type {
  FilterNode,
  Option,
  SettingNode,
  ValueField,
  Values,
} from '../sdk/input-types';
import { member, record, text } from './assertions';
import { validateFieldValue } from './input-value';
import { cloneJsonValue, snapshotValues } from './values';

export type SchemaLeaf = Extract<SettingNode, ValueField>;
export type InputSchema = readonly (FilterNode | SettingNode)[];

export function validateOptions(
  value: unknown,
): asserts value is readonly Option[] {
  if (!Array.isArray(value)) throw new Error('Options must be an array');
  const seen = new Set<string>();
  for (const option of value) {
    record(option, 'Option');
    text(option.label, 'Option label');
    text(option.value, 'Option value');
    if (seen.has(option.value)) throw new Error('Duplicate option value');
    seen.add(option.value);
  }
}

/** One key namespace spans the complete schema tree. Validation never persists repairs. */
export function validateSchema(
  value: unknown,
  kind: 'filter' | 'setting' = 'filter',
): readonly SchemaLeaf[] {
  const data = cloneJsonValue(value);
  const leaves: SchemaLeaf[] = [];
  const keys = new Set<string>();
  const walk = (nodes: unknown, depth: number) => {
    if (!Array.isArray(nodes)) throw new Error('Schema must be an array');
    if (depth > 100) throw new Error('Schema nesting exceeds 100 levels');
    for (const node of nodes) {
      record(node, 'Schema node');
      member(node.type, Object.values(InputType), 'input type');
      if (node.type === InputType.Group || node.type === InputType.Separator) {
        for (const key of [
          'key',
          'defaultValue',
          'persistence',
          'requiresRestart',
        ])
          if (node[key] !== undefined)
            throw new Error(
              'Layout nodes cannot have values, persistence or restart flags',
            );
        if (node.type === InputType.Group) {
          text(node.label, 'Group label');
          walk(node.children, depth + 1);
        } else if (node.children !== undefined)
          throw new Error('Separator cannot have children');
        continue;
      }
      text(node.key, 'Input key', true);
      text(node.label, 'Input label');
      if (keys.has(node.key))
        throw new Error('Duplicate input key: ' + node.key);
      keys.add(node.key);
      if (node.children !== undefined)
        throw new Error('Leaf inputs cannot have children');
      if (node.persistence !== undefined) {
        if (kind !== 'setting')
          throw new Error('Filter nodes cannot declare persistence');
        member(
          node.persistence,
          Object.values(SettingPersistence),
          'setting persistence',
        );
      }
      if (node.requiresRestart !== undefined) {
        if (kind !== 'setting')
          throw new Error('Filter nodes cannot declare requiresRestart');
        if (typeof node.requiresRestart !== 'boolean')
          throw new Error('Setting requiresRestart must be boolean');
        if (
          node.requiresRestart &&
          node.persistence === SettingPersistence.Session
        )
          throw new Error('Session settings cannot require a restart');
      }
      if (
        node.autocomplete !== undefined &&
        ((node.type !== InputType.Text && node.type !== InputType.MultiText) ||
          typeof node.autocomplete !== 'boolean')
      )
        throw new Error(
          'Autocomplete requires a text or multitext input and boolean flag',
        );
      if (node.type === InputType.Number || node.type === InputType.Range) {
        for (const key of ['min', 'max', 'step'])
          if (
            node[key] !== undefined &&
            (typeof node[key] !== 'number' || !Number.isFinite(node[key]))
          )
            throw new Error('Numeric bounds and step must be finite');
        if (
          node.min !== undefined &&
          node.max !== undefined &&
          (node.min as number) > (node.max as number)
        )
          throw new Error('Numeric bounds are reversed');
        if (node.step !== undefined && (node.step as number) <= 0)
          throw new Error('Numeric step must be positive');
      }
      if (
        [
          InputType.Picker,
          InputType.Radio,
          InputType.Checkbox,
          InputType.XCheckbox,
        ].includes(node.type)
      )
        validateOptions(node.options);
      const leaf = node as unknown as SchemaLeaf;
      validateFieldValue(leaf, node.defaultValue);
      leaves.push(leaf);
    }
  };
  walk(data, 0);
  return leaves;
}

export function validateFilters(
  value: unknown,
): asserts value is readonly FilterNode[] {
  validateSchema(value, 'filter');
}
export function validateSettings(
  value: unknown,
): asserts value is readonly SettingNode[] {
  validateSchema(value, 'setting');
}

export function assertAutocompleteHandler(
  schema: InputSchema,
  available: boolean,
  kind: 'filter' | 'setting' = 'filter',
): void {
  if (
    !available &&
    validateSchema(schema, kind).some(
      leaf => 'autocomplete' in leaf && leaf.autocomplete,
    )
  )
    throw new Error('Autocomplete inputs require an InputAutocomplete handler');
}

/** Validate a complete submitted snapshot, preserving false/zero/empty values. */
export function validateValues(
  schema: InputSchema,
  value: unknown,
): asserts value is Values {
  const leaves = validateSchema(schema, 'setting');
  const values = snapshotValues(value);
  const keys = new Set(leaves.map(leaf => leaf.key));
  for (const key of Object.keys(values))
    if (!keys.has(key)) throw new Error('Unknown input key: ' + key);
  for (const leaf of leaves) {
    if (!Object.hasOwn(values, leaf.key))
      throw new Error('Missing input key: ' + leaf.key);
    validateFieldValue(leaf, values[leaf.key]);
  }
}

/** Invalid obsolete overrides fall back to defaults; the saved collection remains untouched. */
export function resolveValues(schema: InputSchema, saved: unknown): Values {
  const leaves = validateSchema(schema, 'setting');
  let overrides: Record<string, unknown>;
  try {
    record(saved, 'Saved values');
    overrides = saved;
  } catch {
    overrides = {};
  }
  const result: Record<string, unknown> = {};
  for (const leaf of leaves) {
    let value: unknown = leaf.defaultValue;
    if (Object.hasOwn(overrides, leaf.key)) {
      try {
        const descriptor = Object.getOwnPropertyDescriptor(overrides, leaf.key);
        if (!descriptor || !('value' in descriptor))
          throw new Error('Invalid saved accessor');
        const candidate = cloneJsonValue(descriptor.value);
        validateFieldValue(leaf, candidate);
        value = candidate;
      } catch {
        /* Keep authored raw data; only the effective snapshot uses the default. */
      }
    }
    Object.defineProperty(result, leaf.key, {
      value,
      enumerable: true,
      configurable: true,
    });
  }
  return snapshotValues(result);
}

export { validateFieldValue } from './input-value';
