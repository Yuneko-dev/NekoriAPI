import type { Awaitable } from './input-types';
import type { BroadcastMap, RequestMap, SourcePlugin } from './plugin-types';
export type Callback = (input: never) => Awaitable<unknown>;
export type Registry = {
  requests: Map<keyof RequestMap, Callback>;
  broadcasts: Map<keyof BroadcastMap, Callback[]>;
};
export const registries = new WeakMap<SourcePlugin, Registry>();
