import { InputType, SettingPersistence } from './enums';
export type Awaitable<T> = T | Promise<T>;
export type Path = string; // Opaque source identity. NEVER URL-normalize this.
export type JsonValue =
  | string
  | boolean
  | number // Finite JSON number, not NaN/Infinity.
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export interface Exclusions {
  readonly include: readonly string[];
  readonly exclude: readonly string[];
}
export type InputValue =
  | string
  | boolean
  | number
  | readonly string[]
  | Exclusions;
export type Values = Readonly<Record<string, InputValue>>;
export interface Option {
  readonly label: string;
  readonly value: string; // May be "". Labels are not identities.
}

export type ValueField = { readonly key: string; readonly label: string } & (
  | {
      readonly type: InputType.Text;
      readonly defaultValue: string;
      readonly autocomplete?: boolean;
    }
  | {
      readonly type: InputType.MultiText;
      readonly defaultValue: readonly string[];
      readonly autocomplete?: boolean;
    }
  | { readonly type: InputType.Password; readonly defaultValue: string }
  | {
      readonly type: InputType.Number | InputType.Range;
      readonly defaultValue: number;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
    }
  | { readonly type: InputType.DateTime; readonly defaultValue: string }
  | { readonly type: InputType.Switch; readonly defaultValue: boolean }
  | {
      readonly type: InputType.Picker | InputType.Radio;
      readonly defaultValue: string;
      readonly options: readonly Option[];
    }
  | {
      // Like V2 Checkbox: an option GROUP, not a single boolean checkbox.
      readonly type: InputType.Checkbox;
      readonly defaultValue: readonly string[];
      readonly options: readonly Option[];
    }
  | {
      readonly type: InputType.XCheckbox;
      readonly defaultValue: Exclusions;
      readonly options: readonly Option[];
    }
  | { readonly type: InputType.Color; readonly defaultValue: string }
); // #RRGGBB
export type FilterNode =
  | ValueField
  | {
      readonly type: InputType.Group;
      readonly label: string;
      readonly children: readonly FilterNode[];
    }
  | { readonly type: InputType.Separator };
export type SettingNode =
  | (ValueField & {
      readonly persistence?: SettingPersistence;
      /** Host restart/reload guidance; does not defer writes or change observers. */
      readonly requiresRestart?: boolean;
    })
  | {
      readonly type: InputType.Group;
      readonly label: string;
      readonly children: readonly SettingNode[];
    }
  | { readonly type: InputType.Separator };
// Dynamic schemas cannot infer remote option values as compile-time literal unions.
// Leaf keys are unique; group/separator have no value, persistence or restart flag.
