import assert from 'node:assert/strict';
import test from 'node:test';
import init from '../src/index.ts';
import { createStorageBindings } from '../src/react-native/storage.ts';
import { v3Source } from './plugin-fixtures.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function persistence() {
  const saved = new Map(), commits = [];
  let failHostState = false, gate;
  const storage = createStorageBindings({
    async loadPluginStorage(id) { return JSON.stringify(saved.get(id) ?? { database: {}, localStorage: '{}', sessionStorage: '{}' }); },
    async applyPluginStorageMutation(id, input) {
      const batch = JSON.parse(input); commits.push(batch);
      if (gate) await gate.promise;
      if (failHostState && batch.some(value => value.type === 'hostState')) throw new Error('native commit failed');
      const next = structuredClone(saved.get(id) ?? { database: {}, localStorage: '{}', sessionStorage: '{}' });
      for (const value of batch) {
        if (value.type === 'set') next.database[value.key] = value.value;
        if (value.type === 'delete') delete next.database[value.key];
        if (value.type === 'clear') next.database = {};
        if (value.type === 'hostState') next.hostState = value.value;
        if (value.type === 'webStorage') { next.localStorage = value.localStorage; next.sessionStorage = value.sessionStorage; }
      }
      saved.set(id, next);
    },
  });
  return { storage, saved, commits, fail(value) { failHostState = value; }, gate(value) { gate = value; } };
}
const methods = `
  async getSettings(){return [
    {type:'switch',key:'persistent',label:'Persistent',defaultValue:false},
    {type:'text',key:'session',label:'Session',defaultValue:'default',persistence:'session'},
    {type:'text',key:'edition',label:'Edition',defaultValue:'default',persistence:'until-update'},
    {type:'password',key:'password',label:'Password',defaultValue:''},
    {type:'text',key:'__PRIVATE_token',label:'Private',defaultValue:''},
  ]},
`;
const rpc = (runtime, method, args = {}, options) => runtime.call(method.includes('.') ? method : `plugin.${method}`, { id: 'fixture', ...args }, options);
const activate = (runtime, code, artifactId, expectedArtifactId = null, transitionId = artifactId) => rpc(runtime, 'host.activationCommit', { code, artifactId, expectedArtifactId, transitionId });

test('production Ready and base resolution run once across install, attach and concurrent operations; restart sees new settings', { timeout: 5000 }, async () => {
  const backend = persistence(), resolved = [], seen = [], reports = [];
  let ready = deferred(), modulePolicy;
  const probe = {
    resolve(value) { resolved.push(value); return value; },
    ready(ctx) {
      seen.push({ base: ctx.baseUrl, active: !ctx.signal.aborted, artifact: backend.saved.get('fixture')?.hostState?.artifactId });
      ctx.storage.set('ready-count', seen.length);
    },
  };
  const makeRuntime = () => init({
    storage: backend.storage,
    onDeliveryReport(report) { reports.push(report); if (report.event === 'ready') ready.resolve(); },
    modules: caps => { modulePolicy = caps.getRequestPolicy; return { '@fixture/probe': probe }; },
  });
  const code = v3Source({
    manifest: { hostPermissions: [] },
    methods: `
      async getSettings() {return [{ type:'text', key:'mirror', label:'Address', defaultValue:'https://b.invalid' }]},
      async resolveBaseUrl({settings}) {await Promise.resolve(); return require('@fixture/probe').resolve(settings.mirror)},
    `,
    registration: `events.on(NekoriEvents.Ready, ({ctx}) => require('@fixture/probe').ready(ctx));`,
  });
  let runtime = makeRuntime();
  await runtime.load('fixture', code, 'inspect:fixture');
  await runtime.remove('inspect:fixture');
  assert.deepEqual(resolved, []); assert.deepEqual(seen, []);
  await activate(runtime, code, 'one');
  await ready.promise;
  const first = runtime.get('fixture');
  assert.equal(first.metadata.baseUrl, 'https://b.invalid');
  assert.deepEqual(seen, [{ base: 'https://b.invalid', active: true, artifact: 'one' }]);
  assert.deepEqual(modulePolicy().rules.map(rule => rule.host).sort(), ['b.invalid', 'example.org']);
  await activate(runtime, code, 'one', 'one', 'redelivery');
  await Promise.all([rpc(runtime, 'load', { code, artifactId: 'one' }), rpc(runtime, 'load', { code, artifactId: 'one' })]);
  assert.equal(runtime.get('fixture'), first);
  await rpc(runtime, 'settingSet', { storageKey: 'mirror', value: 'https://c.invalid' });
  const [meta, chapter, capabilities] = await Promise.all([
    rpc(runtime, 'metadata'), rpc(runtime, 'chapter', {path:'/chapter', work:'/book'}), rpc(runtime, 'host.capabilities'),
  ]);
  assert.equal(meta.baseUrl, 'https://b.invalid');
  assert.equal(JSON.parse(chapter.html).baseUrl, 'https://b.invalid');
  assert.equal(JSON.parse(chapter.html).settings.mirror, 'https://c.invalid');
  assert.deepEqual(capabilities.requestPolicy, modulePolicy());
  assert.deepEqual(resolved, ['https://b.invalid']); assert.equal(seen.length, 1);
  await runtime.remove('fixture');
  assert.equal(JSON.parse(backend.saved.get('fixture').database['ready-count']).value, 1);
  ready = deferred(); runtime = makeRuntime();
  await runtime.load('fixture', code, 'fixture', true, { artifactId: 'one' });
  await ready.promise;
  assert.deepEqual(modulePolicy().rules.map(rule => rule.host).sort(), ['c.invalid', 'example.org']);
  assert.deepEqual(resolved, ['https://b.invalid', 'https://c.invalid']);
  ready = deferred();
  await activate(runtime, code, 'two', 'one');
  await ready.promise;
  assert.deepEqual(seen.map(event => event.artifact), ['one','one','two']);
  assert.equal(reports.filter(report => report.event === 'ready' && report.status === 'delivered').length, 3);
});

test('Ready uses the bootstrap schema without calling getSettings a second time', {timeout: 5000}, async () => {
  const delivered = deferred();
  let reads = 0;
  const runtime = init({
    modules: { '@fixture/probe': {
      read() { if (++reads > 1) throw new Error('second lookup failed'); },
      ready(settings) { delivered.resolve(settings); },
    } },
  });
  await runtime.load('fixture', v3Source({
    methods: `async getSettings(){ require('@fixture/probe').read();return [{type:'switch', key:'flag', label:'Flag', defaultValue:true}] },`,
    registration: `events.on(NekoriEvents.Ready, ({ctx})=>require('@fixture/probe').ready(ctx.settings));`,
  }));
  assert.deepEqual(await delivered.promise, { flag:true });
  assert.equal(reads, 1);
});

test('Ready is post-commit only, detached from the screen and cannot roll back an accepted plugin', { timeout: 5000 }, async () => {
  const backend = persistence(), started = deferred(), release = deferred(), finished = deferred(), reports = [];
  let calls = 0, active;
  const runtime = init({
    storage: backend.storage,
    modules: { '@fixture/probe': { async check(ctx) { calls++; started.resolve(); await release.promise; active = !ctx.signal.aborted; throw new Error('sensitive data'); } } },
    onDeliveryReport(event) { reports.push(event); if (event.event === 'ready') finished.resolve(); },
  });
  const code = v3Source({ registration: `events.on(NekoriEvents.Ready, ({ctx})=>require('@fixture/probe').check(ctx));` });
  await assert.rejects(runtime.load('fixture', v3Source({ methods: `async resolveBaseUrl(){throw new Error('cannot resolve')},`, registration: `events.on(NekoriEvents.Ready, ({ctx})=>require('@fixture/probe').check(ctx));` })), /cannot resolve/);
  backend.fail(true);
  await assert.rejects(activate(runtime, code, 'bad'), /commit failed/);
  assert.equal(calls, 0);
  backend.fail(false);
  const caller = new AbortController();
  await rpc(runtime, 'host.activationCommit', { code, artifactId: 'good', expectedArtifactId: null, transitionId: 'accepted' }, { signal: caller.signal });
  await started.promise;
  caller.abort(); release.resolve(); await finished.promise;
  assert.equal(active, true);
  assert.equal(calls, 1);
  assert.deepEqual(reports, [{event:'ready',delivered:0,failed:1,status:'failed'}]);
  assert.equal(backend.saved.get('fixture').hostState.artifactId, 'good');
  assert.deepEqual(await rpc(runtime, 'homepage'), [{type:'popular'}]);
});

test('retry a failed protected write before preparing a second setting so revisions and notices are not overwritten', {timeout:5000}, async () => {
  const backend = persistence(), seen = [], delivered = deferred();
  const runtime = init({
    storage: backend.storage,
    modules: { '@fixture/probe': { note(key) { seen.push(key); if (seen.length === 2) delivered.resolve(); } } },
  });
  const code = v3Source({ methods, registration: `events.on(NekoriEvents.SettingChange, ({key})=>require('@fixture/probe').note(key));` });
  await activate(runtime, code, 'one');
  backend.fail(true);
  await assert.rejects(rpc(runtime, 'settingSet', { storageKey: 'persistent', value: true }), /commit failed/);
  assert.deepEqual(seen, []);
  backend.fail(false);
  await rpc(runtime, 'settingSet', { storageKey: 'edition', value: 'saved' });
  await delivered.promise;
  const durable = backend.saved.get('fixture').hostState;
  assert.equal(durable.persistent.persistent, true);
  assert.equal(durable.untilUpdate.edition, 'saved');
  assert.deepEqual(seen, ['persistent', 'edition']);
});

test('workflow session overrides are isolated from other workflows/background and survive same-artifact reload', async () => {
  const runtime = init(), code = v3Source({ methods });
  await activate(runtime, code, 'one');
  const a = await rpc(runtime, 'host.sessionBegin'), b = await rpc(runtime, 'host.sessionBegin');
  await rpc(runtime, 'settingSet', { storageKey: 'session', value: 'A' }, a);
  await rpc(runtime, 'settingSet', { storageKey: 'session', value: 'B' }, b);
  assert.equal((await rpc(runtime, 'settings', {}, a)).values.session, 'A');
  assert.equal((await rpc(runtime, 'settings', {}, b)).values.session, 'B');
  assert.equal((await rpc(runtime, 'settings')).values.session, 'default');
  await runtime.load('fixture', code, 'fixture', true, { artifactId: 'one' });
  assert.equal((await rpc(runtime, 'settings', {}, a)).values.session, 'A');
  await rpc(runtime, 'host.sessionEnd', a);
  await assert.rejects(rpc(runtime, 'settings', {}, a), /workflow|session/i);
  assert.equal((await rpc(runtime, 'settings', {}, b)).values.session, 'B');
});

test('until-update resets only on accepted changed activation, never on same/restart/inspection', async () => {
  const backend = persistence(), code = v3Source({ methods });
  let runtime = init({ storage: backend.storage });
  await activate(runtime, code, 'one');
  await rpc(runtime, 'settingSet', { storageKey: 'persistent', value: true });
  await rpc(runtime, 'settingSet', { storageKey: 'edition', value: 'saved' });
  await activate(runtime, code, 'one', 'one', 'same');
  assert.equal((await rpc(runtime, 'settings')).values.edition, 'saved');
  await runtime.load('fixture', code, 'inspect:fixture');
  await runtime.remove('inspect:fixture');
  assert.equal((await rpc(runtime, 'settings')).values.edition, 'saved');
  await runtime.remove('fixture');
  runtime = init({ storage: backend.storage });
  await runtime.load('fixture', code, 'fixture', true, { artifactId: 'one' });
  assert.equal((await rpc(runtime, 'settings')).values.edition, 'saved');
  await activate(runtime, code, 'asset-only-two', 'one');
  const result = (await rpc(runtime, 'settings')).values;
  assert.equal(result.edition, 'default'); assert.equal(result.persistent, true);
  await activate(runtime, code, 'one', 'asset-only-two', 'revert');
  assert.equal((await rpc(runtime, 'settings')).values.edition, 'default');
});

test('abandoned pre-ack activation resets cannot replay on later ordinary retry after file rollback', async () => {
  const backend = persistence(), runtime = init({ storage: backend.storage }), code = v3Source({ methods });
  await activate(runtime, code, 'old');
  await rpc(runtime, 'settingSet', { storageKey: 'edition', value: 'keep' });
  backend.fail(true);
  const candidate = v3Source({ methods: methods.replace('async getSettings(){', "async getSettings({storage}){storage.set('ordinary-retained','yes');") });
  await assert.rejects(activate(runtime, candidate, 'failed-new', 'old'), /commit failed/);
  assert.equal(backend.saved.get('fixture').hostState.artifactId, 'old');
  backend.fail(false);
  // Installer has restored old files. Its next load must not retry the abandoned reset.
  await runtime.load('fixture', code, 'fixture', true, { artifactId: 'old' });
  await rpc(runtime, 'details', { path: 'raw//work#id' });
  assert.equal(backend.saved.get('fixture').hostState.artifactId, 'old');
  assert.equal((await rpc(runtime, 'settings')).values.edition, 'keep');
  assert.equal(JSON.parse(backend.saved.get('fixture').database['ordinary-retained']).value, 'yes');
});

test('settings backup is a private-aware keyed patch, foreign annotation preserves local until values', async () => {
  const runtime = init(), code = v3Source({ methods });
  await activate(runtime, code, 'local');
  for (const [storageKey, value] of [['persistent', true], ['password', 'secret'], ['__PRIVATE_token', 'token'], ['edition', 'local-value']]) await rpc(runtime, 'settingSet', { storageKey, value });
  const { sessionId } = await rpc(runtime, 'host.sessionBegin');
  await rpc(runtime, 'settingSet', { storageKey: 'session', value: 'never-backup' }, { sessionId });
  const ordinary = await rpc(runtime, 'host.settingsExport', { includePrivatePreferences: false });
  assert.deepEqual(ordinary.persistent, { persistent: true });
  assert.deepEqual(ordinary.untilUpdate, { artifactId: 'local', values: { edition: 'local-value' } });
  assert.equal(JSON.stringify(ordinary).includes('never-backup'), false);
  await rpc(runtime, 'host.settingsRestore', { snapshot: { schemaVersion: 1, pluginId: 'fixture', persistent: { persistent: false }, untilUpdate: { artifactId: 'foreign', values: { edition: 'foreign-value' } } } });
  let values = (await rpc(runtime, 'settings', {}, { sessionId })).values;
  assert.equal(values.persistent, false); assert.equal(values.password, 'secret'); assert.equal(values.__PRIVATE_token, 'token'); assert.equal(values.edition, 'local-value'); assert.equal(values.session, 'never-backup');
  await rpc(runtime, 'host.settingsRestore', { snapshot: { schemaVersion: 1, pluginId: 'fixture', persistent: {} } });
  values = (await rpc(runtime, 'settings')).values;
  assert.equal(values.edition, 'local-value');
  await assert.rejects(rpc(runtime, 'host.settingsRestore', { snapshot: { schemaVersion: 1, pluginId: 'fixture', persistent: { persistent: true, session: 'invalid-lifetime' } } }));
  assert.equal((await rpc(runtime, 'settings')).values.persistent, false);
});

test('native acknowledgement precedes effective settings and detached SettingChange, failures do not broadcast', async () => {
  const backend = persistence(), seen = [], event = deferred();
  const runtime = init({ storage: backend.storage, modules: { '@fixture/probe': { note(input) { seen.push(input); event.resolve(); } } } });
  await activate(runtime, v3Source({ methods, registration: `events.on(NekoriEvents.SettingChange, value => require('@fixture/probe').note(value));` }), 'one');
  const gate = deferred(); backend.gate(gate);
  const save = rpc(runtime, 'settingSet', { storageKey: 'persistent', value: true });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(seen.length, 0);
  gate.resolve(); backend.gate(undefined); await save; await event.promise;
  assert.deepEqual(seen[0].oldValue, { present: false });
  assert.deepEqual(seen[0].newValue, { present: true, value: true });
  assert.equal(Object.isFrozen(seen[0].newValue), true);
  assert.equal(seen[0].ctx.settings.persistent, true);
  backend.fail(true);
  await assert.rejects(rpc(runtime, 'settingSet', { storageKey: 'edition', value: 'failed' }));
  assert.equal(seen.length, 1);
});

test('settings autocomplete uses the same kind-aware request handler without persisting drafts', async () => {
  const runtime = init();
  await runtime.load('fixture', v3Source({ methods: `
    async getSettings(){return [{type:'text',key:'same',label:'Setting',defaultValue:'saved',autocomplete:true}]},
    async getFilters(){return [{type:'text',key:'same',label:'Filter',defaultValue:'filter',autocomplete:true}]},
  `, registration: `events.handle(NekoriEvents.InputAutocomplete,({kind,key,values})=>[{label:kind,value:values[key]}]);` }));
  assert.deepEqual(await rpc(runtime, 'filterSuggestions', { kind: 'setting', filterKey: 'same', query: 'q', values: { same: 'draft' } }), { suggestions: [{ label: 'setting', value: 'draft' }] });
  assert.equal((await rpc(runtime, 'settings')).values.same, 'saved');
  assert.deepEqual(await rpc(runtime, 'filterSuggestions', { filterKey: 'same', query: 'q' }), { suggestions: [{ label: 'filter', value: 'filter' }] });
  await assert.rejects(rpc(runtime, 'filterSuggestions', { kind: 'unknown', filterKey: 'same', query: 'q' }));
});

test('host signal cancellation revokes only its managed fetch and prevents stale storage after completion', async () => {
  const arrived = deferred(), aborted = deferred(), context = deferred();
  const runtime = init({ fetch: (_url, options) => new Promise((_resolve, reject) => { arrived.resolve(); options.signal.addEventListener('abort', () => { aborted.resolve(); reject(new DOMException('aborted', 'AbortError')); }, { once: true }); }), modules: { '@fixture/probe': { note: value => context.resolve(value) } } });
  await runtime.load('fixture', v3Source({ methods: `async search({ctx}){require('@fixture/probe').note(ctx);await ctx.fetch(ctx.baseUrl+'/slow');return {items:[],hasNextPage:false}}` }));
  const controller = new AbortController();
  const result = rpc(runtime, 'search', { query: '', page: 1 }, { signal: controller.signal });
  await arrived.promise; controller.abort();
  await assert.rejects(result, /cancel|abort/i); await aborted.promise;
  const ctx = await context.promise;
  assert.throws(() => ctx.storage.set('late', true), /cancel|abort|closed/i);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(rpc(runtime, 'homepage', {}, { signal: cancelled.signal }), /cancel|abort/i);
  assert.deepEqual(await rpc(runtime, 'homepage'), [{ type: 'popular' }]);
});

test('host settings reset clears all V3 overrides after acknowledgement and only the selected workflow', { timeout: 5000 }, async () => {
  const backend = persistence(), seen = [], state = { obsolete: true };
  const complete = deferred();
  const runtime = init({
    storage: backend.storage,
    modules: { '@fixture/probe': { state, note(value) {
      if (value.cause !== 'host') return;
      seen.push(value);
      if (seen.length === 7) complete.resolve();
    } } },
  });
  const code = v3Source({
    methods: methods.replace('return [', `return [
      ...(require('@fixture/probe').state.obsolete ? [
        {type:'text',key:'obsolete',label:'Obsolete',defaultValue:''},
        {type:'text',key:'oldEdition',label:'Old edition',defaultValue:'',persistence:'until-update'},
      ] : []),`),
    registration: `events.on(NekoriEvents.SettingChange, value => require('@fixture/probe').note(value));`,
  });
  await activate(runtime, code, 'one');
  const a = await rpc(runtime, 'host.sessionBegin'), b = await rpc(runtime, 'host.sessionBegin');
  for (const [storageKey, value] of [['persistent', true], ['edition', 'saved'], ['password', 'secret'], ['__PRIVATE_token', 'token'], ['obsolete', 'old'], ['oldEdition', 'old']]) {
    await rpc(runtime, 'settingSet', { storageKey, value });
  }
  for (const [session, value] of [[a, 'A'], [b, 'B']]) {
    await rpc(runtime, 'settingSet', { storageKey: 'session', value }, session);
  }
  state.obsolete = false;
  const before = structuredClone(backend.saved.get('fixture').hostState);
  const entered = deferred(), gate = deferred();
  backend.gate({ get promise() { entered.resolve(); return gate.promise; } });
  const reset = rpc(runtime, 'host.settingsReset', {}, a);
  await entered.promise;
  assert.deepEqual(backend.saved.get('fixture').hostState, before);
  assert.deepEqual(seen, []);
  gate.resolve(); backend.gate(undefined);
  assert.equal(await reset, null);
  await complete.promise;
  const durable = backend.saved.get('fixture').hostState;
  assert.deepEqual(durable.persistent, {});
  assert.deepEqual(durable.untilUpdate, {});
  assert.equal(durable.artifactId, before.artifactId);
  assert.equal(durable.transitionId, before.transitionId);
  const defaults = { persistent: false, session: 'default', edition: 'default', password: '', __PRIVATE_token: '' };
  assert.deepEqual((await rpc(runtime, 'settings', {}, a)).values, defaults);
  assert.deepEqual((await rpc(runtime, 'settings', {}, b)).values, { ...defaults, session: 'B' });
  assert.deepEqual(seen.map(value => value.key).sort(),
    ['__PRIVATE_token', 'edition', 'obsolete', 'oldEdition', 'password', 'persistent', 'session']);
  for (const event of seen) {
    assert.deepEqual(event.newValue, { present: false });
    assert.equal(event.oldValue.present, true);
    assert.deepEqual(event.ctx.settings, defaults);
  }
  assert.deepEqual((await rpc(runtime, 'host.settingsExport', { includePrivatePreferences: true })).persistent, {});
});

test('reset retry clears the selected session on commit and background resets leave sessions alone', async () => {
  const backend = persistence(), runtime = init({ storage: backend.storage });
  await activate(runtime, v3Source({ methods }), 'one');
  const a = await rpc(runtime, 'host.sessionBegin'), b = await rpc(runtime, 'host.sessionBegin');
  await rpc(runtime, 'settingSet', { storageKey: 'session', value: 'A' }, a);
  await rpc(runtime, 'settingSet', { storageKey: 'session', value: 'B' }, b);
  await rpc(runtime, 'settingSet', { storageKey: 'persistent', value: true });
  backend.fail(true);
  await assert.rejects(rpc(runtime, 'host.settingsReset', {}, a), /commit failed/);
  assert.deepEqual(backend.saved.get('fixture').hostState.persistent, { persistent: true });
  backend.fail(false);
  // The journal retries the rejected commit before the next write.
  await rpc(runtime, 'settingSet', { storageKey: 'password', value: 'after-retry' });
  assert.deepEqual(backend.saved.get('fixture').hostState.persistent, { password: 'after-retry' });
  assert.equal((await rpc(runtime, 'settings', {}, a)).values.session, 'default');
  await rpc(runtime, 'host.settingsReset');
  assert.deepEqual(backend.saved.get('fixture').hostState.persistent, {});
  assert.equal((await rpc(runtime, 'settings', {}, b)).values.session, 'B');
});
