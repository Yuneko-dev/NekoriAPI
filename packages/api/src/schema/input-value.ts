import { InputType } from '../sdk/enums';
import type { InputValue, ValueField } from '../sdk/input-types';
import { record, stringArray, text } from './assertions';
import { isReleasedAt } from './dates';
import { validateInputValue } from './values';

export function validateFieldValue(
  field: ValueField,
  value: unknown,
): asserts value is InputValue {
  validateInputValue(value);
  switch (field.type) {
    case InputType.Text:
    case InputType.Password:
      text(value, 'Input value');
      return;
    case InputType.MultiText:
      stringArray(value, 'Input value');
      return;
    case InputType.DateTime:
      text(value, 'Datetime value');
      if (!isReleasedAt(value)) throw new Error('Invalid datetime value');
      return;
    case InputType.Color:
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
        throw new Error('Color must be #RRGGBB');
      return;
    case InputType.Switch:
      if (typeof value !== 'boolean')
        throw new Error('Switch value must be boolean');
      return;
    case InputType.Number:
    case InputType.Range: {
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw new Error('Numeric value must be finite');
      if (
        (field.min !== undefined && value < field.min) ||
        (field.max !== undefined && value > field.max)
      )
        throw new Error('Numeric value is outside bounds');
      if (field.step !== undefined) {
        const steps = (value - (field.min ?? 0)) / field.step;
        if (
          !Number.isFinite(steps) ||
          Math.abs(steps - Math.round(steps)) > 1e-8
        )
          throw new Error('Numeric value does not match step');
      }
      return;
    }
    case InputType.Picker:
    case InputType.Radio:
      text(value, 'Selected option');
      if (!field.options.some(option => option.value === value))
        throw new Error('Unknown option value');
      return;
    case InputType.Checkbox:
      stringArray(value, 'Checkbox values');
      if (new Set(value).size !== value.length)
        throw new Error('Duplicate checkbox values');
      if (
        value.some(item => !field.options.some(option => option.value === item))
      )
        throw new Error('Unknown checkbox option');
      return;
    case InputType.XCheckbox:
      record(value, 'Exclusion value');
      stringArray(value.include, 'Included options');
      stringArray(value.exclude, 'Excluded options');
      if (
        [...value.include, ...value.exclude].some(
          item => !field.options.some(option => option.value === item),
        )
      )
        throw new Error('Unknown exclusion option');
      return;
  }
}
