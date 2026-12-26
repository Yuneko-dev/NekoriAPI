import {
  type Change,
  ChangeCause,
  cloneJsonValue,
  type InputValue,
  type JsonValue,
  resolveValues,
  type SettingNode,
  snapshotValues,
  validateFieldValue,
  validateSchema,
  type Values,
} from '../sdk';
import { jsonEqual } from './storage-journal';
import type { StorageBindings, StorageCommitReceipt } from './types';

export const V3_SETTINGS_KEY = '__nekori_api_v3_settings';
type Bag = Record<string, JsonValue>;
type Durable = {
  schemaVersion: 1;
  revision: number;
  persistent: Bag;
  untilUpdate: Bag;
  artifactId?: string;
  transitionId?: string;
  untilArtifactId?: string;
};
type Session = {
  values: Bag;
  revision: number;
  schema: readonly SettingNode[];
};
export interface SettingsSnapshot {
  readonly durable: Durable;
  readonly sessionId?: string;
  readonly session?: Session;
  readonly sessionValues: Bag;
  readonly sessionRevision: number;
  readonly cacheKey: string;
}
export interface SettingsNotice {
  readonly change: Change<InputValue>;
  readonly snapshot: SettingsSnapshot;
  readonly schema?: readonly SettingNode[];
}
export interface SettingsBackup {
  readonly schemaVersion: 1;
  readonly pluginId: string;
  readonly persistent: Values;
  readonly untilUpdate?: {
    readonly artifactId: string;
    readonly values: Values;
  };
}
export interface PreparedSession {
  publish(): readonly SettingsNotice[];
}
function bag(input: unknown): Bag {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Invalid settings collection');
  return cloneJsonValue(input) as Bag;
}
function immutable<T>(input: T): T {
  return cloneJsonValue(input, true) as T;
}
function fields(schema: readonly SettingNode[]) {
  return validateSchema(schema, 'setting');
}
function set(target: Bag, key: string, value: JsonValue) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}
function canonical(
  input: unknown,
  field?: ReturnType<typeof fields>[number],
): InputValue | undefined {
  try {
    const value = snapshotValues({ value: input }).value;
    if (field) validateFieldValue(field, value);
    return value;
  } catch {
    return undefined;
  }
}
function delta(
  key: string,
  old: unknown,
  next: unknown,
  cause: ChangeCause,
  field?: ReturnType<typeof fields>[number],
): Change<InputValue> | undefined {
  const before = canonical(old, field),
    after = canonical(next, field);
  if (jsonEqual(before, after)) return undefined;
  return immutable({
    key,
    oldValue:
      before === undefined
        ? { present: false }
        : { present: true, value: before },
    newValue:
      after === undefined
        ? { present: false }
        : { present: true, value: after },
    cause,
  }) as Change<InputValue>;
}

function removals(
  values: Bag | Values,
  schema: readonly SettingNode[],
  cause: ChangeCause,
) {
  const leaves = fields(schema);
  return Object.keys(values).flatMap(key => {
    const change = delta(
      key,
      values[key],
      undefined,
      cause,
      leaves.find(leaf => leaf.key === key),
    );
    return change ? [change] : [];
  });
}

/** The only lifetime owner. Native storage carries opaque protected state, never session values. */
export class SettingsState {
  private durable: Durable;
  private readonly sessions = new Map<string, Session>();
  private readonly notices = new Map<
    number,
    { changes: readonly Change<InputValue>[]; resetSessionId?: string }
  >();
  private lastSchema: readonly SettingNode[] = [];
  private serial = 0;
  private attached = false;
  constructor(
    readonly id: string,
    private readonly storage: StorageBindings,
    readonly key: string,
    input?: JsonValue,
  ) {
    if (input === undefined) {
      let persistent: Bag = {};
      try {
        const old = storage.module(key).storage.get(V3_SETTINGS_KEY);
        if (old !== undefined) persistent = bag(old);
      } catch {
        /* Keep malformed historical bytes in their original store. */
      }
      this.durable = immutable({
        schemaVersion: 1,
        revision: 0,
        persistent,
        untilUpdate: {},
      });
    } else {
      const value = bag(input);
      if (
        Object.keys(value).some(
          key =>
            ![
              'schemaVersion',
              'revision',
              'persistent',
              'untilUpdate',
              'artifactId',
              'transitionId',
              'untilArtifactId',
            ].includes(key),
        ) ||
        value.schemaVersion !== 1 ||
        !Number.isSafeInteger(value.revision) ||
        (value.revision as number) < 0
      )
        throw new Error('Invalid protected settings state');
      for (const name of ['artifactId', 'transitionId', 'untilArtifactId'])
        if (value[name] !== undefined && typeof value[name] !== 'string')
          throw new Error('Invalid protected settings identity');
      this.durable = immutable({
        ...value,
        persistent: bag(value.persistent),
        untilUpdate: bag(value.untilUpdate),
      }) as unknown as Durable;
    }
  }
  get artifactId() {
    return this.durable.artifactId;
  }
  get transitionId() {
    return this.durable.transitionId;
  }
  get verifiedArtifactId() {
    return this.attached ? this.artifactId : undefined;
  }
  capture(sessionId?: string, preview?: Durable): SettingsSnapshot {
    const session =
      sessionId === undefined ? undefined : this.sessions.get(sessionId);
    if (sessionId !== undefined && !session)
      throw new Error('Unknown or closed source session');
    const durable = preview ?? this.durable;
    return {
      durable,
      ...(sessionId === undefined ? {} : { sessionId, session }),
      sessionValues: immutable(session?.values ?? {}),
      sessionRevision: session?.revision ?? 0,
      cacheKey: JSON.stringify([
        durable.revision,
        sessionId ?? null,
        session?.revision ?? 0,
      ]),
    };
  }
  assertCurrent(snapshot: SettingsSnapshot) {
    if (
      snapshot.durable !== this.durable ||
      (snapshot.sessionId !== undefined &&
        (this.sessions.get(snapshot.sessionId) !== snapshot.session ||
          snapshot.session?.revision !== snapshot.sessionRevision))
    )
      throw new Error('Source settings snapshot was replaced');
  }
  begin(sessionId: string) {
    this.sessions.set(sessionId, { values: {}, revision: 0, schema: [] });
  }
  end(sessionId: string): readonly SettingsNotice[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    this.sessions.delete(sessionId);
    const snapshot = this.capture();
    return removals(session.values, session.schema, ChangeCause.SessionEnd).map(
      change => ({ change, snapshot, schema: session.schema }),
    );
  }
  endAll() {
    return [...this.sessions.keys()].flatMap(id => this.end(id));
  }
  rememberSchema(schema: readonly SettingNode[], snapshot: SettingsSnapshot) {
    if (snapshot.durable !== this.durable) return;
    if (snapshot.sessionId === undefined) this.lastSchema = schema;
    if (snapshot.session) snapshot.session.schema = schema;
  }
  saved(snapshot: SettingsSnapshot): Values {
    const result: Bag = {};
    for (const source of [
      snapshot.durable.persistent,
      this.until(snapshot),
      snapshot.sessionValues,
    ])
      for (const key of Object.keys(source)) {
        const value = canonical(source[key]);
        if (value !== undefined) set(result, key, value as JsonValue);
      }
    return snapshotValues(result);
  }
  private until(snapshot: SettingsSnapshot): Bag {
    const value = snapshot.durable;
    return value.artifactId &&
      (value.untilArtifactId ?? value.artifactId) === value.artifactId
      ? value.untilUpdate
      : {};
  }
  values(schema: readonly SettingNode[], snapshot: SettingsSnapshot): Values {
    const saved: Bag = {};
    for (const leaf of fields(schema)) {
      const lifetime = leaf.persistence ?? 'persistent';
      const source =
        lifetime === 'session'
          ? snapshot.sessionValues
          : lifetime === 'until-update'
          ? this.until(snapshot)
          : snapshot.durable.persistent;
      if (Object.hasOwn(source, leaf.key))
        set(saved, leaf.key, source[leaf.key]);
    }
    return resolveValues(schema, saved);
  }
  prepare(
    schema: readonly SettingNode[],
    snapshot: SettingsSnapshot,
    key: unknown,
    input: unknown,
    depth: number,
  ): PreparedSession | undefined {
    this.assertCurrent(snapshot);
    if (typeof key !== 'string')
      throw new Error('Setting key must be a string');
    const leaf = fields(schema).find(item => item.key === key);
    if (!leaf) throw new Error('Unknown setting');
    validateFieldValue(leaf, input);
    const value = cloneJsonValue(input),
      lifetime = leaf.persistence ?? 'persistent';
    if (lifetime === 'session') {
      if (!snapshot.session)
        throw new Error('Session setting requires a foreground workflow');
      const session = snapshot.session,
        before = snapshot.sessionValues[key];
      return {
        publish: () => {
          this.assertCurrent(snapshot);
          const change = delta(key, before, value, ChangeCause.User, leaf);
          if (!change) return [];
          set(session.values, key, value);
          session.revision++;
          return [{ change, snapshot: this.capture(snapshot.sessionId) }];
        },
      };
    }
    if (lifetime === 'until-update' && !this.verifiedArtifactId)
      throw new Error('Until-update settings require an accepted artifact');
    const name = lifetime === 'until-update' ? 'untilUpdate' : 'persistent';
    const next = cloneJsonValue(this.durable) as unknown as Durable;
    const change = delta(key, next[name][key], value, ChangeCause.User, leaf);
    if (!change) return undefined;
    set(next[name], key, value);
    if (name === 'untilUpdate') next.untilArtifactId = next.artifactId;
    this.stage(next, [change], `setting:${++this.serial}`, depth);
    return undefined;
  }
  reset(schema: readonly SettingNode[], snapshot: SettingsSnapshot) {
    this.assertCurrent(snapshot);
    const { persistent, untilUpdate } = this.durable;
    if (
      !Object.keys(persistent).length &&
      !Object.keys(untilUpdate).length &&
      !Object.keys(snapshot.sessionValues).length
    )
      return;
    const next = { ...this.durable, persistent: {}, untilUpdate: {} };
    delete next.untilArtifactId;
    this.stage(
      next,
      removals(this.saved(this.capture()), schema, ChangeCause.Host),
      `reset:${++this.serial}`,
      0,
      snapshot.sessionId,
    );
  }
  private stage(
    next: Durable,
    changes: readonly Change<InputValue>[],
    owner: string,
    depth: number,
    resetSessionId?: string,
  ) {
    if (!this.storage.stageHostState)
      throw new Error('Host storage does not support protected settings state');
    next.revision = this.durable.revision + 1;
    this.notices.set(next.revision, { changes, resetSessionId });
    this.storage.stageHostState(
      this.key,
      next as unknown as JsonValue,
      owner,
      depth,
    );
  }
  accept(receipt: StorageCommitReceipt): readonly SettingsNotice[] {
    if (receipt.hostState === undefined) return [];
    const next = receipt.hostState as unknown as Durable;
    if (next.schemaVersion !== 1 || !Number.isSafeInteger(next.revision))
      throw new Error('Invalid acknowledged settings state');
    if (next.revision <= this.durable.revision) return [];
    const pending = this.notices.get(next.revision);
    this.durable = immutable(next);
    this.notices.delete(next.revision);
    const snapshot = this.capture();
    const notices = (pending?.changes ?? []).map(change => ({
      change,
      snapshot,
    }));
    // A failed flush can be retried by another call. Clear the workflow only on this revision's ACK.
    const id = pending?.resetSessionId;
    const session = id && this.sessions.get(id);
    if (session) {
      const changes = removals(
        session.values,
        session.schema,
        ChangeCause.Host,
      );
      session.values = {};
      session.revision++;
      const reset = this.capture(id);
      for (const change of changes) notices.push({ change, snapshot: reset });
    }
    return notices;
  }
  attach(artifactId?: string) {
    if (this.artifactId !== undefined && artifactId === undefined)
      throw new Error('Accepted artifact requires verified load attachment');
    if (artifactId !== undefined && artifactId !== this.artifactId)
      throw new Error('Artifact does not match accepted settings state');
    if (artifactId !== undefined) this.attached = true;
  }
  activationPreview(artifactId: string) {
    const next = cloneJsonValue(this.durable) as unknown as Durable;
    if (artifactId !== this.artifactId) {
      next.untilUpdate = {};
      delete next.untilArtifactId;
    }
    next.artifactId = artifactId;
    return this.capture(undefined, next);
  }
  stageActivation(
    artifactId: string,
    expected: string | null,
    transitionId: string,
  ) {
    if ((this.artifactId ?? null) !== expected)
      throw new Error('Activation predecessor changed');
    if (this.transitionId === transitionId || this.artifactId === artifactId)
      return false;
    const next = cloneJsonValue(this.durable) as unknown as Durable;
    const changes = removals(
      this.until(this.capture()),
      this.lastSchema,
      ChangeCause.PluginUpdate,
    );
    next.artifactId = artifactId;
    next.transitionId = transitionId;
    next.untilUpdate = {};
    delete next.untilArtifactId;
    this.stage(next, changes, `activation:${transitionId}`, 0);
    return true;
  }
  activationAccepted() {
    this.attached = true;
  }
  abandonActivation(transitionId: string) {
    this.storage.discardHostState?.(this.key, `activation:${transitionId}`);
    this.notices.delete(this.durable.revision + 1);
  }
  export(
    schema: readonly SettingNode[],
    includePrivate: boolean,
    isPrivate: (key: string) => boolean,
    legacy?: Values,
  ): SettingsBackup {
    const leaves = fields(schema);
    const pick = (source: Bag | Values, lifetime: string): Values => {
      const result: Bag = {};
      for (const leaf of leaves) {
        if (
          (leaf.persistence ?? 'persistent') !== lifetime ||
          (!includePrivate && (leaf.type === 'password' || isPrivate(leaf.key)))
        )
          continue;
        const value = canonical(source[leaf.key], leaf);
        if (value !== undefined) set(result, leaf.key, value as JsonValue);
      }
      return snapshotValues(result);
    };
    const persistent = pick(legacy ?? this.durable.persistent, 'persistent');
    const result: SettingsBackup = {
      schemaVersion: 1,
      pluginId: this.id,
      persistent,
      ...(this.artifactId
        ? {
            untilUpdate: {
              artifactId: this.artifactId,
              values: pick(this.until(this.capture()), 'until-update'),
            },
          }
        : {}),
    };
    return immutable(result);
  }
  restore(
    schema: readonly SettingNode[],
    packet: unknown,
    legacyWrite?: (key: string, value: InputValue) => void,
  ) {
    const value = bag(packet);
    if (
      Object.keys(value).some(
        key =>
          !['schemaVersion', 'pluginId', 'persistent', 'untilUpdate'].includes(
            key,
          ),
      ) ||
      value.schemaVersion !== 1 ||
      value.pluginId !== this.id
    )
      throw new Error('Invalid settings backup');
    const persistent = snapshotValues(value.persistent);
    let until: Values | undefined, association: string | undefined;
    if (value.untilUpdate !== undefined) {
      const update = bag(value.untilUpdate);
      if (
        Object.keys(update).some(
          key => key !== 'artifactId' && key !== 'values',
        ) ||
        typeof update.artifactId !== 'string' ||
        !update.artifactId
      )
        throw new Error('Invalid settings backup association');
      until = snapshotValues(update.values);
      association = update.artifactId;
    }
    const leaves = fields(schema);
    for (const [source, lifetime] of [
      [persistent, 'persistent'],
      [until ?? {}, 'until-update'],
    ] as const)
      for (const key of Object.keys(source)) {
        const leaf = leaves.find(item => item.key === key);
        if (!leaf || (leaf.persistence ?? 'persistent') !== lifetime)
          throw new Error('Invalid restored setting');
        validateFieldValue(leaf, source[key]);
      }
    if (legacyWrite) {
      for (const key of Object.keys(persistent))
        legacyWrite(key, persistent[key]);
      return;
    }
    const next = cloneJsonValue(this.durable) as unknown as Durable,
      changes: Change<InputValue>[] = [];
    for (const [source, target] of [
      [persistent, 'persistent'],
      [
        association === this.verifiedArtifactId ? until ?? {} : {},
        'untilUpdate',
      ],
    ] as const) {
      for (const key of Object.keys(source)) {
        const leaf = leaves.find(item => item.key === key);
        const eligible =
          target === 'persistent' || association === this.verifiedArtifactId;
        const change = eligible
          ? delta(key, next[target][key], source[key], ChangeCause.Host, leaf)
          : undefined;
        set(next[target], key, cloneJsonValue(source[key]));
        if (change) changes.push(change);
      }
    }
    if (
      until &&
      association === this.verifiedArtifactId &&
      Object.keys(until).length
    )
      next.untilArtifactId = association;
    if (!jsonEqual(next, this.durable))
      this.stage(next, changes, `restore:${++this.serial}`, 0);
  }
}
