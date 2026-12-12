import type { SettingNode } from '../sdk';
import type {
  PreparedSession,
  SettingsSnapshot,
  SettingsState,
} from './settings-state';

export function saveSetting(
  state: SettingsState,
  schema: readonly SettingNode[],
  snapshot: SettingsSnapshot,
  args: any,
  depth = 0,
): PreparedSession | undefined {
  return state.prepare(schema, snapshot, args.storageKey, args.value, depth);
}
