import {
  type Change,
  ChangeCause,
  cloneJsonValue,
  type JsonValue,
  type PluginStorage,
} from '../sdk';
import type {
  StorageBindings,
  StorageCommitPreview,
  StorageCommitReceipt,
} from './types';

export interface StorageHost {
  loadPluginStorage(id: string): Promise<string>;
  applyPluginStorageMutation(id: string, mutations: string): Promise<unknown>;
}
type Stored = { created: number; expires?: number; value: JsonValue };
export type StorageMutation =
  | { type: 'set'; key: string; value: string }
  | { type: 'delete'; key: string }
  | { type: 'clear' }
  | { type: 'webStorage'; localStorage: string; sessionStorage: string }
  | { type: 'hostState'; value: JsonValue };
type Mutation = {
  wire: StorageMutation;
  cause: ChangeCause;
  depth: number;
  owner?: string;
};
type State = {
  id: string;
  values: Map<string, Stored>;
  committed: Map<string, Stored>;
  mutations: Mutation[];
  hostState?: JsonValue;
  discarded: Set<string>;
  local?: Record<string, string>;
  session?: Record<string, string>;
  isLNReader?: () => boolean;
};

export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const one = Object.keys(a),
    two = Object.keys(b);
  return (
    one.length === two.length &&
    one.every(
      key =>
        Object.hasOwn(b, key) && jsonEqual((a as any)[key], (b as any)[key]),
    )
  );
}
function keyString(key: unknown): asserts key is string {
  if (typeof key !== 'string') throw new Error('Storage key must be a string');
}
function web(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return Object.fromEntries(
        Object.entries(parsed).map(([key, item]) => [key, String(item)]),
      );
  } catch {
    /* Historical invalid document snapshots are empty. */
  }
  return {};
}
function stored(value: string): Stored {
  try {
    const parsed = JSON.parse(value);
    if (
      parsed &&
      typeof parsed.created === 'number' &&
      Number.isFinite(parsed.created) &&
      Object.hasOwn(parsed, 'value')
    )
      return {
        created: parsed.created,
        ...(typeof parsed.expires === 'number'
          ? { expires: parsed.expires }
          : {}),
        value: cloneJsonValue(parsed.value),
      };
  } catch {
    /* Historical bare strings remain strings. */
  }
  return { created: 0, value };
}
function apply(values: Map<string, Stored>, mutation: StorageMutation) {
  if (mutation.type === 'clear') values.clear();
  else if (mutation.type === 'delete') values.delete(mutation.key);
  else if (mutation.type === 'set')
    values.set(mutation.key, stored(mutation.value));
}

/** One sync JSON store/journal for memory and native persistence. Host state is a separate namespace. */
export function createStorageJournal(host: StorageHost): StorageBindings {
  const states = new Map<string, State>();
  const writers = new Map<string, Promise<unknown>>();
  const reservations = new Set<string>();
  let sequence = 0;
  const state = (key: string) => {
    const value = states.get(key);
    if (!value) throw new Error('Plugin storage is not hydrated');
    return value;
  };
  function expire(value: State, key: string, depth: number) {
    const entry = value.values.get(key);
    if (
      entry?.expires !== undefined &&
      (value.isLNReader?.()
        ? entry.expires !== 0 && entry.expires < Date.now()
        : entry.expires <= Date.now())
    ) {
      value.values.delete(key);
      value.mutations.push({
        wire: { type: 'delete', key },
        cause: ChangeCause.Expired,
        depth,
      });
    }
  }
  function module(
    key: string,
    options: NonNullable<Parameters<StorageBindings['module']>[1]> = {},
  ) {
    const value = state(key),
      depth = options.depth ?? 0;
    if (options.isLNReader) value.isLNReader = options.isLNReader;
    const documentSnapshot = (data: Record<string, string> | undefined) =>
      data ? { ...data } : options.isLNReader?.() ? undefined : {};
    const storage = {
      get(name: string, raw = false) {
        keyString(name);
        expire(value, name, depth);
        const item = value.values.get(name);
        if (!item) return undefined;
        const copy = cloneJsonValue(item.value);
        return raw
          ? {
              created: new Date(item.created),
              ...(item.expires === undefined
                ? {}
                : { expires: new Date(item.expires) }),
              value: copy,
            }
          : copy;
      },
      set(name: string, input: JsonValue | undefined, expires?: Date | number) {
        keyString(name);
        if (
          input === undefined ||
          (input === null && !options.isLNReader?.())
        ) {
          storage.delete(name);
          return;
        }
        let copy: JsonValue;
        try {
          copy = cloneJsonValue(input);
        } catch {
          throw new Error('Plugin storage requires JSON without cyclic data');
        }
        const millis = expires instanceof Date ? expires.getTime() : expires;
        if (
          millis !== undefined &&
          (typeof millis !== 'number' ||
            !Number.isFinite(millis) ||
            !Number.isFinite(new Date(millis).getTime()))
        )
          throw new Error('Storage expiry must be an absolute timestamp');
        const item: Stored = {
          created: Date.now(),
          value: copy,
          ...(millis === undefined ? {} : { expires: millis }),
        };
        const serialized = JSON.stringify(item);
        value.values.set(name, item);
        value.mutations.push({
          wire: { type: 'set', key: name, value: serialized },
          cause: ChangeCause.Plugin,
          depth,
        });
      },
      delete(name: string) {
        keyString(name);
        value.values.delete(name);
        value.mutations.push({
          wire: { type: 'delete', key: name },
          cause: ChangeCause.Plugin,
          depth,
        });
      },
      getAllKeys() {
        if (!options.isLNReader?.())
          for (const name of value.values.keys()) expire(value, name, depth);
        return [...value.values.keys()];
      },
      clearAll() {
        value.values.clear();
        value.mutations.push({
          wire: { type: 'clear' },
          cause: ChangeCause.Plugin,
          depth,
        });
      },
    } as PluginStorage;
    return {
      storage,
      localStorage: { get: () => documentSnapshot(value.local) },
      sessionStorage: { get: () => documentSnapshot(value.session) },
    };
  }
  async function flush(
    key: string,
    beforeCommit?: (preview: StorageCommitPreview) => void,
  ): Promise<StorageCommitReceipt | null> {
    const value = states.get(key);
    if (!value) return null;
    const previous = writers.get(value.id) ?? Promise.resolve();
    const write = previous
      .catch(() => undefined)
      .then(async () => {
        // LNReader keeps expired keys listed until the plugin reads them.
        if (!value.isLNReader?.())
          for (const name of value.values.keys()) expire(value, name, 0);
        const batch = value.mutations
          .splice(0)
          .filter(item => !item.owner || !value.discarded.has(item.owner));
        if (!batch.length) return null;
        if (key.startsWith('inspect:')) return null;
        const next = new Map(value.committed),
          causes = new Map<string, ChangeCause>();
        let hostState: JsonValue | undefined,
          depth = 0;
        for (const item of batch) {
          depth = Math.max(depth, item.depth);
          if (item.wire.type === 'clear')
            for (const name of next.keys()) causes.set(name, item.cause);
          else if (item.wire.type === 'set' || item.wire.type === 'delete')
            causes.set(item.wire.key, item.cause);
          else if (item.wire.type === 'hostState')
            hostState = cloneJsonValue(item.wire.value, true);
          apply(next, item.wire);
        }
        const changes: Change<JsonValue>[] = [];
        for (const [name, cause] of causes) {
          const old = value.committed.get(name),
            current = next.get(name);
          if (
            Boolean(old) === Boolean(current) &&
            jsonEqual(old?.value, current?.value)
          )
            continue;
          changes.push(
            cloneJsonValue(
              {
                key: name,
                oldValue: old
                  ? { present: true, value: old.value }
                  : { present: false },
                newValue: current
                  ? { present: true, value: current.value }
                  : { present: false },
                cause,
              },
              true,
            ) as unknown as Change<JsonValue>,
          );
        }
        try {
          beforeCommit?.({
            changes,
            ...(hostState === undefined ? {} : { hostState }),
            depth,
          });
          await host.applyPluginStorageMutation(
            value.id,
            JSON.stringify(batch.map(item => item.wire)),
          );
        } catch (error) {
          value.mutations.unshift(
            ...batch.filter(
              item => !item.owner || !value.discarded.has(item.owner),
            ),
          );
          throw error;
        }
        value.committed = next;
        if (hostState !== undefined) value.hostState = hostState;
        return Object.freeze({
          commitId: String(++sequence),
          changes: Object.freeze(changes),
          ...(hostState === undefined ? {} : { hostState }),
        });
      });
    writers.set(value.id, write);
    try {
      return await write;
    } finally {
      if (writers.get(value.id) === write) writers.delete(value.id);
    }
  }
  return {
    async hydrate(id, key) {
      if (states.has(key) || reservations.has(key))
        throw new Error('Storage context is still owned');
      reservations.add(key);
      try {
        const snapshot = JSON.parse(await host.loadPluginStorage(id));
        const values = new Map<string, Stored>(
          Object.entries(snapshot.database).map(([name, input]) => [
            name,
            stored(String(input)),
          ]),
        );
        states.set(key, {
          id,
          values,
          committed: new Map(values),
          mutations: [],
          discarded: new Set(),
          ...(snapshot.hostState === undefined
            ? {}
            : { hostState: cloneJsonValue(snapshot.hostState, true) }),
          local: web(snapshot.localStorage),
          session: web(snapshot.sessionStorage),
        });
      } finally {
        reservations.delete(key);
      }
    },
    module,
    flush,
    remove(key) {
      states.delete(key);
    },
    getHostState(key) {
      const input = state(key).hostState;
      return input === undefined ? undefined : cloneJsonValue(input, true);
    },
    stageHostState(key, input, owner, depth = 0) {
      const value = state(key);
      // A new explicit installer attempt may reuse its transition token after revalidation.
      // Previously queued deltas were removed by discardHostState and cannot retry implicitly.
      value.discarded.delete(owner);
      value.mutations.push({
        wire: { type: 'hostState', value: cloneJsonValue(input) },
        owner,
        cause: ChangeCause.Host,
        depth,
      });
    },
    discardHostState(key, owner) {
      const value = state(key);
      value.discarded.add(owner);
      value.mutations = value.mutations.filter(item => item.owner !== owner);
    },
    get: (key, name) => module(key).storage.get(name),
    async set(key, name, input) {
      module(key).storage.set(name, input as JsonValue);
      await flush(key);
    },
    async setWebStorage(key, local, session) {
      const value = state(key);
      value.local = { ...local };
      value.session = { ...session };
      value.mutations.push({
        wire: {
          type: 'webStorage',
          localStorage: JSON.stringify(local),
          sessionStorage: JSON.stringify(session),
        },
        cause: ChangeCause.Host,
        depth: 0,
      });
    },
  };
}
