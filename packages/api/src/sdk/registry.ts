import type { ContentType } from './enums';
import type { Awaitable } from './input-types';
import type { BroadcastMap, OperationSource, RequestMap } from './plugin-types';
export type Callback = (input: never) => Awaitable<unknown>;
export type Registry = {
  requests: Map<keyof RequestMap, Callback>;
  broadcasts: Map<keyof BroadcastMap, Callback[]>;
  pluginDefault?: ContentType;
};
export const registries = new WeakMap<OperationSource, Registry>();
