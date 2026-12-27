import { adaptLegacy } from '../adapters/legacy-adapter';
import {
  normalizeCatalog,
  normalizeCatalogMetadata,
} from '../catalog/normalize';
import { createCompatibilityModules } from '../legacy/compatibility-modules';
import {
  assertHostPermission,
  compileRequestPolicy,
  snapshotHostPermissions,
} from '../schema/host-permissions';
import {
  CancelReason,
  cloneJsonValue,
  NekoriEvents,
  OperationCancelledError,
  type SourcePlugin,
} from '../sdk';
import { bindOperationStorage } from '../sdk/operation-storage';
import { requestInitWithSignal, runWithSignal } from '../sdk/signal';
import { createWebViewAPI } from '../webview/api';
import { createLNReaderWebViewFetch } from '../webview/lnreader';
import { createWebViewQueue } from '../webview/lnreader-queue';
import { ChangeDelivery, reportDelivery } from './change-delivery';
import { createCookiePolicyFacade } from './cookie-policy';
import { evaluateSource } from './evaluate';
import { type LoadedSource, loadedSource } from './loaded-source';
import { createMemoryStorage } from './memory-storage';
import { methods } from './methods';
import { type OperationOptions } from './operation-context';
import { rateLimitedFetch } from './rate-limited-fetch';
import {
  type PreparedSession,
  type SettingsNotice,
  type SettingsSnapshot,
  SettingsState,
  V3_SETTINGS_KEY,
} from './settings-state';
import { SourceRuntime } from './source-runtime';
import type {
  HostBindings,
  LoadOptions,
  RuntimeBindings,
  RuntimeCallOptions,
  StorageCommitReceipt,
} from './types';
export { methods } from './methods';

type Entry = {
  id: string;
  key: string;
  code: string;
  options: LoadOptions;
  validateId: boolean;
  controller: AbortController;
  closed: boolean;
  inspect: boolean;
  settings: SettingsState;
  queue: ChangeDelivery;
  active: Set<Promise<unknown>>;
  runtime: SourceRuntime;
  source: LoadedSource;
  bindings: RuntimeBindings;
  permissions?: readonly string[];
  policy?: ReturnType<typeof compileRequestPolicy>;
  resolvedBaseUrl?: string;
  readySchema?: OperationOptions['deliverySchema'];
};

/** One canonical source pipeline, one lifetime owner, captured-generation finalization. */
export function init(host: HostBindings = {}) {
  const storage = host.storage ?? createMemoryStorage();
  const bindings: RuntimeBindings = { ...host, storage };
  const webViewQueue = createWebViewQueue();
  const entries = new Map<string, Entry>();
  const owners = new Map<string, SettingsState>();
  const lanes = new Map<string, Promise<unknown>>();
  const saves = new Map<string, Promise<unknown>>();
  const sessions = new Map<string, Entry['settings']>();
  let sessionSequence = 0;
  const nonce = `${Date.now().toString(36)}:${Math.random()
    .toString(36)
    .slice(2)}`;
  function active(entry: Entry) {
    if (entry.closed || entry.controller.signal.aborted)
      throw new OperationCancelledError(CancelReason.ScopeClosed);
  }
  function checkSignal(signal?: AbortSignal) {
    if (signal?.aborted) throw new OperationCancelledError(signal.reason);
  }
  function entry(key: string, id?: string) {
    const value = entries.get(key);
    if (!value || (id !== undefined && value.id !== id))
      throw new Error('Plugin is not loaded for this owner');
    return value;
  }
  function lane<T>(
    map: Map<string, Promise<unknown>>,
    key: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const next = (map.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(operation);
    map.set(key, next);
    void next.then(
      () => {
        if (map.get(key) === next) map.delete(key);
      },
      () => {
        if (map.get(key) === next) map.delete(key);
      },
    );
    return next;
  }
  function track<T>(value: Entry, promise: Promise<T>): Promise<T> {
    value.active.add(promise);
    void promise.then(
      () => value.active.delete(promise),
      () => value.active.delete(promise),
    );
    return promise;
  }
  function signals(value: Entry, parent?: AbortSignal) {
    const controller = new AbortController();
    const unlink: (() => void)[] = [];
    for (const signal of [value.controller.signal, parent]) {
      if (!signal) continue;
      const abort = () => controller.abort(signal.reason);
      if (signal.aborted) abort();
      else {
        signal.addEventListener('abort', abort, { once: true });
        unlink.push(() => signal.removeEventListener('abort', abort));
      }
    }
    return {
      signal: controller.signal,
      dispose: () => unlink.forEach(remove => remove()),
    };
  }
  function options(
    value: Entry,
    snapshot: SettingsSnapshot,
    signal: AbortSignal,
    depth = 0,
  ): OperationOptions {
    return {
      state: value.settings,
      snapshot,
      signal,
      sessionId: snapshot.sessionId,
      depth,
      declaredPermissions: value.permissions,
      resolvedBaseUrl: value.resolvedBaseUrl,
      assertActive: () => active(value),
    };
  }
  function emit(
    value: Entry,
    changes: readonly SettingsNotice[],
    receipt: StorageCommitReceipt | undefined,
    snapshot: SettingsSnapshot,
    ticket: ReturnType<ChangeDelivery['reserve']> | undefined,
    depth: number,
    ready = false,
  ) {
    if (!value.runtime) {
      ticket?.release();
      return;
    }
    const events = [
      ...(ready && value.runtime.hasObservers(NekoriEvents.Ready)
        ? [
            {
              event: NekoriEvents.Ready as const,
              change: {},
              snapshot,
              schema: value.readySchema,
            },
          ]
        : []),
      ...(value.runtime.hasObservers(NekoriEvents.SettingChange)
        ? changes
        : []
      ).map(notice => ({
        event: NekoriEvents.SettingChange as const,
        change: notice.change,
        snapshot: notice.snapshot,
        schema: notice.schema,
      })),
      ...(value.runtime.hasObservers(NekoriEvents.StorageChange)
        ? receipt?.changes ?? []
        : []
      )
        .filter(change => change.key !== V3_SETTINGS_KEY)
        .map(change => ({
          event: NekoriEvents.StorageChange as const,
          change,
          snapshot,
          schema: undefined,
        })),
    ];
    if (ready) value.readySchema = undefined;
    if (!events.length || value.inspect) {
      ticket?.release();
      return;
    }
    const closed = () => {
      for (const item of events)
        reportDelivery(
          host.onDeliveryReport,
          { event: item.event, delivered: 0, failed: 1, status: 'closed' },
          host.warn,
        );
    };
    if (value.closed) {
      ticket?.release();
      closed();
      return;
    }
    const reservation = ticket ?? value.queue.reserve(depth);
    reservation.enqueue(async () => {
      const run = (async () => {
        for (const item of events) {
          if (value.closed) {
            closed();
            break;
          }
          try {
            const operation = options(
              value,
              item.snapshot,
              value.controller.signal,
              depth + 1,
            );
            const result = await value.runtime.emit(
              item.event,
              cloneJsonValue(item.change, true),
              {
                ...operation,
                timeoutMs: host.limits?.deliveryTimeoutMs ?? 5000,
                deliverySchema: item.schema,
              },
            );
            reportDelivery(
              host.onDeliveryReport,
              {
                event: item.event,
                delivered: result.delivered,
                failed: result.failures.length,
                status: result.failures.length ? 'failed' : 'delivered',
              },
              host.warn,
            );
          } catch {
            reportDelivery(
              host.onDeliveryReport,
              {
                event: item.event,
                delivered: 0,
                failed: 1,
                status: value.closed ? 'closed' : 'failed',
              },
              host.warn,
            );
          } finally {
            try {
              await finalize(value);
            } catch {
              reportDelivery(
                host.onDeliveryReport,
                {
                  event: item.event,
                  delivered: 0,
                  failed: 1,
                  status: 'failed',
                },
                host.warn,
              );
            }
          }
        }
      })();
      await track(value, run);
    }, closed);
  }
  async function finalize(
    value: Entry,
    externalRoot = false,
    acknowledge?: (
      notices: readonly SettingsNotice[],
      receipt: StorageCommitReceipt,
      ticket: ReturnType<ChangeDelivery['reserve']> | undefined,
      depth: number,
    ) => void,
  ) {
    let ticket: ReturnType<ChangeDelivery['reserve']> | undefined,
      depth = 0;
    try {
      const receipt = await storage.flush(value.key, preview => {
        // A later explicit host request is a new causal root; an observer-finalizer retry is not.
        depth = externalRoot ? 0 : preview.depth;
        if (
          !value.inspect &&
          ((preview.changes.some(change => change.key !== V3_SETTINGS_KEY) &&
            value.runtime?.hasObservers(NekoriEvents.StorageChange)) ||
            (preview.hostState !== undefined &&
              value.runtime?.hasObservers(NekoriEvents.SettingChange)))
        )
          ticket = value.queue.reserve(depth, value.closed);
      });
      if (!receipt) {
        ticket?.release();
        return;
      }
      const notices = value.settings.accept(receipt);
      if (acknowledge) acknowledge(notices, receipt, ticket, depth);
      else
        emit(value, notices, receipt, value.settings.capture(), ticket, depth);
    } catch (error) {
      ticket?.release();
      throw error;
    }
  }
  function invoke(
    value: Entry,
    method: string,
    args: any,
    call: RuntimeCallOptions = {},
  ): Promise<unknown> {
    const writesSettings = [
      'settingSet',
      'settingsRestore',
      'settingsReset',
    ].includes(method);
    const execute = async () => {
      active(value);
      if (method === 'settingsReset' && value.inspect)
        throw new Error('Inspection cannot reset plugin settings');
      if (
        call.sessionId !== undefined &&
        sessions.get(call.sessionId) !== value.settings
      )
        throw new Error('Invalid source workflow owner');
      const snapshot = value.settings.capture(call.sessionId),
        linked = signals(value, call.signal);
      let prepared: PreparedSession | undefined,
        failed = true,
        result: unknown;
      try {
        result = await value.runtime.call(method, args, {
          ...options(value, snapshot, linked.signal),
          setting: change => {
            prepared = change;
          },
        });
        failed = false;
      } finally {
        try {
          await finalize(value, true);
          if (!failed && prepared) {
            const ticket = value.queue.reserve(0);
            try {
              const changes = prepared.publish();
              emit(
                value,
                changes,
                undefined,
                value.settings.capture(call.sessionId),
                ticket,
                0,
              );
            } catch (error) {
              ticket.release();
              throw error;
            }
          }
        } finally {
          linked.dispose();
        }
      }
      active(value);
      checkSignal(call.signal);
      if (!writesSettings) value.settings.assertCurrent(snapshot);
      return result;
    };
    // A previously failed protected write must be acknowledged before a new snapshot
    // is taken, otherwise both edits can stage the same revision and lose a setting.
    const operation = writesSettings
      ? lane(saves, value.id, async () => {
          await finalize(value, true);
          return execute();
        })
      : execute();
    return track(value, operation);
  }
  async function settle(value: Entry) {
    value.closed = true;
    value.controller.abort(CancelReason.ScopeClosed);
    value.queue.close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled([...value.active]),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('Plugin finalizers are busy')),
            host.limits?.drainTimeoutMs ?? 10000,
          );
        }),
      ]);
      await finalize(value, true);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  async function retire(value: Entry, terminal: boolean) {
    await settle(value);
    if (terminal) {
      const ended = value.settings.endAll();
      emit(value, ended, undefined, value.settings.capture(), undefined, 0);
      for (const [token, owner] of sessions)
        if (owner === value.settings) sessions.delete(token);
    }
    await storage.remove(value.key);
    if (entries.get(value.key) === value) entries.delete(value.key);
  }
  async function prepare(
    id: string,
    code: string,
    key: string,
    validateId: boolean,
    loadOptions: LoadOptions,
    state?: SettingsState,
    previewArtifact?: string,
    parentSignal?: AbortSignal,
    expectedArtifactId?: string | null,
  ): Promise<Entry> {
    if (typeof code !== 'string')
      throw new Error('Plugin code must be CommonJS text');
    checkSignal(parentSignal);
    await storage.hydrate(id, key);
    let settings: SettingsState;
    try {
      checkSignal(parentSignal);
      settings =
        state ??
        (key.startsWith('inspect:') ? undefined : owners.get(id)) ??
        new SettingsState(id, storage, key, storage.getHostState?.(key));
      // A cold activation checks the persisted predecessor before executing the
      // candidate. Ordinary loads still need a verified attachment to that artifact.
      if (previewArtifact !== undefined) {
        if ((settings.artifactId ?? null) !== expectedArtifactId)
          throw new Error('Activation predecessor changed');
      } else if (!key.startsWith('inspect:') && !state)
        settings.attach(loadOptions.artifactId);
    } catch (error) {
      await storage.remove(key);
      throw error;
    }
    const value = {
      id,
      key,
      code,
      options: { ...loadOptions },
      validateId,
      controller: new AbortController(),
      closed: false,
      inspect: key.startsWith('inspect:'),
      settings,
      queue: new ChangeDelivery(
        host.limits?.deliveryBatches,
        host.limits?.deliveryDepth,
      ),
      active: new Set<Promise<unknown>>(),
    } as Entry;
    const assertActive = () => active(value);
    const rawFetch = bindings.fetch ?? globalThis.fetch;
    const fallbackSignals = new WeakMap<AbortSignal, AbortSignal>();
    const streamSignal = (caller?: AbortSignal) => {
      const generation = value.controller.signal;
      if (!caller || caller === generation) return generation;
      if (
        typeof AbortSignal !== 'undefined' &&
        typeof AbortSignal.any === 'function'
      ) {
        try {
          return AbortSignal.any([generation, caller]);
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          // A structural abort event target may not pass a platform's brand check.
        }
      }
      // Without native composition keep streams and clones cancellable without probing the body.
      // A shared caller needs just one compatibility link until caller abort or generation unload.
      const cached = fallbackSignals.get(caller);
      if (cached) return cached;
      const link = signals(value, caller);
      if (link.signal.aborted) link.dispose();
      else {
        fallbackSignals.set(caller, link.signal);
        link.signal.addEventListener(
          'abort',
          () => {
            fallbackSignals.delete(caller);
            link.dispose();
          },
          { once: true },
        );
      }
      return link.signal;
    };
    const fetchForModules: typeof fetch = (input, init) => {
      const pending = (async () => {
        assertActive();
        const caller =
          init?.signal ||
          (typeof Request !== 'undefined' && input instanceof Request
            ? input.signal
            : undefined);
        checkSignal(caller);
        // A host that explicitly resolves only after transport completion can release the link
        // at that boundary. Never apply that assumption to an arbitrary streaming fetch.
        const link =
          caller && bindings.fetch?.responseBodyBuffered === true
            ? signals(value, caller)
            : undefined;
        const signal = link?.signal ?? streamSignal(caller);
        try {
          return await runWithSignal(
            signal,
            () =>
              Reflect.apply(rawFetch, bindings.fetch ? host : globalThis, [
                input,
                requestInitWithSignal(init, signal),
              ]) as Promise<Response>,
          );
        } finally {
          link?.dispose();
        }
      })();
      void pending.catch(() => undefined);
      return pending;
    };
    const getRequestPolicy = () => {
      assertActive();
      if (!value.policy)
        throw new Error('Plugin capabilities are not initialized');
      return value.policy;
    };
    // CommonJS dependencies may be imported before the exported source declares its format.
    let nekori = host.v3Only === true;
    const isLNReader = () => !nekori;
    const modules =
      typeof host.modules === 'function'
        ? host.modules({
            enforceHostPermissions:
              host.capabilities?.enforceHostPermissions === true,
            fetch: fetchForModules,
            isLNReader,
            assertActive,
            getRequestPolicy,
            createCompatibilityModules: crypto =>
              createCompatibilityModules(crypto, fetchForModules),
            createCookies: native =>
              createCookiePolicyFacade(native, {
                enforceHostPermissions:
                  host.capabilities?.enforceHostPermissions === true,
                assertActive,
                getRequestPolicy,
              }),
          })
        : host.modules;
    const scopedStorage = {
      ...storage,
      module: (
        runtimeKey: string,
        scopeOptions?: Parameters<typeof storage.module>[1],
      ) => {
        assertActive();
        const original = storage.module(runtimeKey, scopeOptions);
        return {
          ...original,
          storage: bindOperationStorage(original.storage, assertActive),
        };
      },
    };
    const webviewApi = createWebViewAPI(host.webview, {
      getUserAgent: host.getUserAgent,
      signal: value.controller.signal,
      assertActive,
      requireUrl: url => {
        if (host.capabilities?.enforceHostPermissions === true)
          assertHostPermission(getRequestPolicy().rules, url);
      },
    });
    value.bindings = {
      ...bindings,
      webviewApi,
      fetchViaWebview: createLNReaderWebViewFetch(
        webviewApi,
        () => value.resolvedBaseUrl ?? value.runtime?.declaredBaseUrl ?? '',
        webViewQueue,
      ),
      modules,
      storage: scopedStorage,
      isLNReader,
    };
    try {
      const raw = evaluateSource(code, key, value.bindings, () => {
        nekori = true;
      });
      if (validateId && raw.id !== id) throw new Error('Plugin id mismatch');
      const apiVersion = raw.apiVersion;
      nekori ||=
        apiVersion !== undefined ||
        raw.minApiVersion !== undefined ||
        raw.isNekoriPlugin === true;
      if ((host.v3Only || apiVersion !== undefined) && apiVersion !== 3)
        throw new Error('Unsupported plugin API version');
      const legacy =
        apiVersion !== 3 ? adaptLegacy(raw, key, value.bindings) : undefined;
      value.runtime = new SourceRuntime(
        legacy?.plugin ?? raw,
        key,
        value.bindings,
        loadOptions,
        legacy?.compatibility,
      );
      value.permissions = snapshotHostPermissions(raw.hostPermissions);
      const declaredBaseUrl = value.runtime.declaredBaseUrl;
      value.policy = compileRequestPolicy(value.permissions, declaredBaseUrl);
      // Each generation owns its fetch binding. Reattaching the same artifact keeps the queue.
      const limits =
        legacy || value.inspect ? undefined : (raw as SourcePlugin).rateLimits;
      if (limits !== undefined && typeof limits !== 'function')
        value.bindings.fetch = rateLimitedFetch(rawFetch, limits);
      // Inspection reads static metadata only; it must not run the production resolver.
      if (value.inspect && !legacy) value.resolvedBaseUrl = declaredBaseUrl;
      const snapshot =
        previewArtifact === undefined
          ? settings.capture()
          : settings.activationPreview(previewArtifact);
      const linked = signals(value, parentSignal);
      let metadata: Awaited<ReturnType<SourceRuntime['metadata']>>;
      try {
        metadata = await value.runtime.metadata({
          ...options(value, snapshot, linked.signal),
          // Ready reuses this schema. A dynamic limit needs the initial getSettings result first.
          context: (ctx, schema) => {
            value.readySchema = schema;
            if (typeof limits === 'function')
              value.bindings.fetch = rateLimitedFetch(
                rawFetch,
                limits(
                  Object.freeze({
                    settings: ctx.settings,
                    baseUrl: ctx.baseUrl,
                  }),
                ),
              );
          },
        });
      } finally {
        linked.dispose();
      }
      if (!legacy) value.resolvedBaseUrl = metadata.baseUrl;
      value.policy = compileRequestPolicy(
        value.permissions,
        declaredBaseUrl,
        metadata.baseUrl,
      );
      value.source = loadedSource(
        metadata,
        async (method, args, call: RuntimeCallOptions = {}) => {
          if (entry(key) !== value)
            throw new Error('Plugin source was replaced');
          return invoke(value, method, args, call);
        },
      );
      return value;
    } catch (error) {
      value.closed = true;
      value.controller.abort();
      value.queue.close();
      try {
        await finalize(value);
        await storage.remove(key);
      } catch (cleanupError) {
        entries.set(key, value);
        if (!value.inspect) owners.set(id, settings);
        throw cleanupError;
      }
      throw error;
    }
  }
  async function load(
    id: string,
    code: string,
    key = id,
    validateId = true,
    loadOptions: LoadOptions = {},
    call: RuntimeCallOptions = {},
  ): Promise<LoadedSource> {
    return lane(lanes, `owner:${id}`, async () => {
      checkSignal(call.signal);
      if (
        !key.startsWith('inspect:') &&
        [...entries.values()].some(
          value => value.id === id && value.key !== key && !value.inspect,
        )
      )
        throw new Error('Plugin already has a production runtime owner');
      const old = entries.get(key);
      // Startup scans and foreground attachment both load the same accepted artifact.
      if (
        old &&
        !old.closed &&
        !old.inspect &&
        old.id === id &&
        old.validateId === validateId &&
        loadOptions.artifactId &&
        old.settings.verifiedArtifactId === loadOptions.artifactId &&
        old.code === code &&
        old.options.language === loadOptions.language &&
        old.options.languageDirectory === loadOptions.languageDirectory
      )
        return old.source;
      if (old) await retire(old, false);
      const value = await prepare(
        id,
        code,
        key,
        validateId,
        loadOptions,
        undefined,
        undefined,
        call.signal,
      );
      try {
        checkSignal(call.signal);
        let committed = false;
        const publish = (
          notices: readonly SettingsNotice[],
          receipt?: StorageCommitReceipt,
          ticket?: ReturnType<ChangeDelivery['reserve']>,
          depth = 0,
        ) => {
          committed = true;
          entries.set(key, value);
          if (!value.inspect) owners.set(id, value.settings);
          emit(
            value,
            notices,
            receipt,
            value.settings.capture(),
            ticket,
            depth,
            true,
          );
        };
        await finalize(value, false, publish);
        if (!committed) publish([]);
        return value.source;
      } catch (error) {
        await retire(value, false);
        throw error;
      }
    });
  }
  async function remove(key: string) {
    return lane(lanes, `owner:${entries.get(key)?.id ?? key}`, async () => {
      const value = entries.get(key);
      if (value) await retire(value, true);
    });
  }
  async function activate(args: any): Promise<null> {
    const key = args.key ?? args.id;
    return lane(lanes, `owner:${args.id}`, async () => {
      if (
        key.startsWith('inspect:') ||
        typeof args.artifactId !== 'string' ||
        !args.artifactId ||
        typeof args.transitionId !== 'string' ||
        !args.transitionId ||
        (args.expectedArtifactId !== null &&
          typeof args.expectedArtifactId !== 'string')
      )
        throw new Error('Invalid activation transition');
      const old = entries.get(key),
        state = old?.settings ?? owners.get(args.id);
      if (state?.transitionId === args.transitionId && old && !old.closed)
        return null;
      if (state?.artifactId === args.artifactId && old && !old.closed)
        return null;
      if (state && (state.artifactId ?? null) !== args.expectedArtifactId)
        throw new Error('Activation predecessor changed');
      if (old) await retire(old, false);
      let candidate: Entry | undefined;
      let staged = false;
      let notification:
        | {
            notices: readonly SettingsNotice[];
            receipt: StorageCommitReceipt;
            ticket: ReturnType<ChangeDelivery['reserve']> | undefined;
            depth: number;
          }
        | undefined;
      try {
        candidate = await prepare(
          args.id,
          args.code,
          key,
          true,
          {
            language: args.language,
            languageDirectory: args.languageDirectory,
          },
          state,
          args.artifactId,
          undefined,
          args.expectedArtifactId,
        );
        const changed = candidate.settings.artifactId !== args.artifactId;
        staged = candidate.settings.stageActivation(
          args.artifactId,
          args.expectedArtifactId,
          args.transitionId,
        );
        await finalize(candidate, true, (notices, receipt, ticket, depth) => {
          notification = { notices, receipt, ticket, depth };
        });
        // No fallible await after acknowledgement: install ownership, end sessions and publish now.
        candidate.settings.activationAccepted();
        let ended: readonly SettingsNotice[] = [];
        if (changed) {
          ended = candidate.settings.endAll();
          for (const [token, owner] of sessions)
            if (owner === candidate.settings) sessions.delete(token);
        }
        entries.set(key, candidate);
        owners.set(args.id, candidate.settings);
        emit(
          candidate,
          [...(notification?.notices ?? []), ...ended],
          notification?.receipt,
          candidate.settings.capture(),
          notification?.ticket,
          notification?.depth ?? 0,
          true,
        );
        return null;
      } catch (error) {
        const owner = candidate?.settings ?? state;
        notification?.ticket?.release();
        if (staged) owner?.abandonActivation(args.transitionId);
        if (candidate) {
          candidate.closed = true;
          candidate.controller.abort();
          candidate.queue.close();
          entries.set(key, candidate);
          owners.set(args.id, candidate.settings);
        }
        // Discard only tagged activation hostState; ordinary plugin mutations remain retryable.
        throw error;
      }
    });
  }
  async function call(
    method: string,
    args: any,
    callOptions: RuntimeCallOptions = {},
  ): Promise<unknown> {
    if (!methods.includes(method))
      throw new Error('Unsupported runtime method');
    if (method === 'pluginCatalog.normalize') return normalizeCatalog(args);
    if (method === 'pluginCatalog.normalizeMetadata')
      return normalizeCatalogMetadata(args);
    if (
      !args ||
      typeof args !== 'object' ||
      typeof args.id !== 'string' ||
      (args.key !== undefined && typeof args.key !== 'string')
    )
      throw new Error('Plugin call requires id');
    const key = args.key ?? args.id;
    if (method === 'plugin.load')
      return (
        await load(
          args.id,
          args.code,
          key,
          args.validateId ?? true,
          {
            language: args.language,
            languageDirectory: args.languageDirectory,
            artifactId: args.artifactId,
          },
          callOptions,
        )
      ).metadata;
    if (method === 'plugin.unload') {
      await remove(key);
      return null;
    }
    if (method === 'host.activationCommit') {
      checkSignal(callOptions.signal);
      return activate(args);
    }
    const value = entry(key, args.id);
    if (method === 'host.sessionBegin') {
      active(value);
      checkSignal(callOptions.signal);
      if (value.inspect)
        throw new Error('Inspection does not own foreground sessions');
      const sessionId = `${nonce}:${++sessionSequence}`;
      value.settings.begin(sessionId);
      sessions.set(sessionId, value.settings);
      return Object.freeze({ sessionId });
    }
    if (method === 'host.sessionEnd') {
      if (typeof args.sessionId !== 'string')
        throw new Error('Session token is required');
      const owner = sessions.get(args.sessionId);
      if (!owner) return null;
      if (owner !== value.settings)
        throw new Error('Invalid source workflow owner');
      let ticket: ReturnType<ChangeDelivery['reserve']>;
      try {
        ticket = value.queue.reserve(0);
      } catch {
        const ended = value.settings.end(args.sessionId);
        sessions.delete(args.sessionId);
        for (const _notice of ended)
          reportDelivery(
            host.onDeliveryReport,
            {
              event: NekoriEvents.SettingChange,
              delivered: 0,
              failed: 1,
              status: value.closed ? 'closed' : 'failed',
            },
            host.warn,
          );
        return null;
      }
      const notices = value.settings.end(args.sessionId);
      sessions.delete(args.sessionId);
      emit(value, notices, undefined, value.settings.capture(), ticket, 0);
      return null;
    }
    if (method === 'host.documentStorageSet') {
      return track(
        value,
        (async () => {
          try {
            active(value);
            checkSignal(callOptions.signal);
            if (
              !((await invoke(value, 'capabilities', {}, callOptions)) as any)
                .documentStorage ||
              !storage.setWebStorage
            )
              throw new Error('Source does not support document storage');
            await storage.setWebStorage(
              key,
              args.localStorage ?? {},
              args.sessionStorage ?? {},
            );
            return null;
          } finally {
            await finalize(value);
          }
        })(),
      );
    }
    const operation = method.startsWith('host.')
      ? method.slice(5)
      : method.slice(7);
    return invoke(value, operation, args, callOptions);
  }
  return Object.freeze({
    methods,
    load,
    get: (key: string) => entry(key).source,
    remove,
    call,
  });
}
export default init;
