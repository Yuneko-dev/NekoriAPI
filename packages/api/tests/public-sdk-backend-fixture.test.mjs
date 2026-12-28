import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Normal pnpm test already registers register-typescript.mjs. Map only the public
// root to source; do not substitute the SDK required by the authored artifact.
// Set NEKORI_PUBLIC_SDK_FIXTURE_DIST=1 to use built exports without this mapping.
const rootHook = process.env.NEKORI_PUBLIC_SDK_FIXTURE_DIST === '1'
  ? undefined
  : registerHooks({
    resolve(specifier, context, nextResolve) {
      return nextResolve(
        specifier === '@nekori/api'
          ? new URL('../src/index.ts', import.meta.url).href
          : specifier,
        context,
      );
    },
  });
let api;
try {
  api = await import('@nekori/api');
} finally {
  rootHook?.deregister();
}
const { default: init, NEKORI_API_VERSION } = api;

const fixtureUrl = new URL('./fixtures/backend-v3-source.ts', import.meta.url);
const fixturePath = fileURLToPath(fixtureUrl);
const fixtureText = readFileSync(fixtureUrl, 'utf8');
const id = 'backend-v3-fixture';
const workPath = '//works//opaque/?q=%2F//value#part';
const chapterPath = page => `chapter:${page}//raw?file=%2F#fragment`;
const cover = 'https://backend-fixture.invalid/covers//work.png';
const textKey = 'title.raw//key#fragment';
const homepage = [
  { type: 'custom', title: 'Curated shelf', value: 'shelf//curated?sort=0#raw' },
  { type: 'custom', title: 'Staff picks', value: 'shelf:staff//picks#raw' },
];
const defaults = {
  [textKey]: '',
  password: '',
  tags: ['one, two', 'opaque//tag#value'],
  count: 0,
  weight: 0.5,
  published: '2026-12-12T00:00:00.000Z',
  enabled: false,
  accent: '#Aa00Bb',
  sort: '',
  format: 'text/raw#value',
  flags: [],
  genres: { include: ['genre,one'], exclude: ['genre/two'] },
};
const definitions = [
  { type: 'text', key: textKey, label: 'Title', defaultValue: '', autocomplete: false },
  { type: 'separator' },
  {
    type: 'group', label: 'Rich values', children: [
      { type: 'password', key: 'password', label: 'Password (empty fixture value)', defaultValue: '' },
      { type: 'multitext', key: 'tags', label: 'Tags', defaultValue: defaults.tags, autocomplete: false },
      { type: 'number', key: 'count', label: 'Count', defaultValue: 0, min: 0, max: 100, step: 1 },
      { type: 'range', key: 'weight', label: 'Weight', defaultValue: 0.5, min: 0, max: 1, step: 0.25 },
      { type: 'datetime', key: 'published', label: 'Published', defaultValue: defaults.published },
      { type: 'switch', key: 'enabled', label: 'Enabled', defaultValue: false },
      { type: 'color', key: 'accent', label: 'Accent', defaultValue: '#Aa00Bb' },
      {
        type: 'group', label: 'Choices', children: [
          {
            type: 'picker', key: 'sort', label: 'Sort', defaultValue: '', options: [
              { label: 'No order', value: '' },
              { label: 'Source order', value: 'raw//sort#value' },
            ],
          },
          {
            type: 'radio', key: 'format', label: 'Format', defaultValue: 'text/raw#value', options: [
              { label: 'Novel text', value: 'text/raw#value' },
              { label: 'Mixed content', value: 'mixed/value' },
            ],
          },
          {
            type: 'checkbox', key: 'flags', label: 'Flags', defaultValue: [], options: [
              { label: 'First flag', value: 'flag,one' },
              { label: 'Second flag', value: 'flag/two' },
            ],
          },
          { type: 'separator' },
          {
            type: 'xcheckbox', key: 'genres', label: 'Genres', defaultValue: defaults.genres, options: [
              { label: 'First genre', value: 'genre,one' },
              { label: 'Second genre', value: 'genre/two' },
            ],
          },
        ],
      },
    ],
  },
];

const diagnosticHost = {
  getCurrentDirectory: ts.sys.getCurrentDirectory,
  getCanonicalFileName: value => value,
  getNewLine: () => '\n',
};
function emitFixture() {
  const result = ts.transpileModule(fixtureText, {
    fileName: fixturePath,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  assert.equal(
    result.diagnostics?.length ?? 0,
    0,
    ts.formatDiagnosticsWithColorAndContext(result.diagnostics ?? [], diagnosticHost),
  );
  return result.outputText;
}
const call = (runtime, method, args = {}) =>
  runtime.call(`plugin.${method}`, { id, ...args });

async function loadFixture(t) {
  const requests = [];
  const warnings = [];
  const runtime = init({
    getUserAgent: () => 'NekoriPublicSdkFixture/1',
    fetch: async input => {
      requests.push(String(input));
      throw new Error('The public SDK fixture must not access the network');
    },
    warn: message => warnings.push(message),
  });
  t.after(async () => {
    await runtime.remove(id);
    assert.deepEqual(requests, [], 'fixture has no network dependency');
    assert.deepEqual(warnings, [], 'production evaluator resolved the public SDK');
  });
  // No modules map: production load supplies its real SDK, including its registry.
  const loaded = await runtime.load(id, emitFixture());
  return { runtime, loaded };
}
function assertFrozenTree(value) {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  for (const child of Object.values(value)) assertFrozenTree(child);
}
const escapeText = text =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('authored fixture type-checks against the public plugin declaration entry', () => {
  const options = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const resolved = ts.resolveModuleName('@nekori/api/plugin', fixturePath, options, ts.sys).resolvedModule;
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const declaration = new URL('../' + manifest.exports['./plugin'].types, import.meta.url);
  assert.ok(resolved, 'public SDK self-reference must resolve without compiler path aliases');
  assert.equal(realpathSync(resolved.resolvedFileName), realpathSync(fileURLToPath(declaration)));
  const program = ts.createProgram([fixturePath], options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(
    diagnostics.length,
    0,
    ts.formatDiagnosticsWithColorAndContext(diagnostics, diagnosticHost),
  );
});

test('TypeScript emits reproducible CommonJS with only the public SDK require external', () => {
  const emitted = emitFixture();
  assert.equal(emitFixture(), emitted);
  const file = ts.createSourceFile('backend-v3-source.cjs', emitted, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  const requires = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      assert.equal(node.arguments.length, 1);
      assert.ok(ts.isStringLiteral(node.arguments[0]));
      requires.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.deepEqual(requires, ['@nekori/api/plugin']);
  assert.match(emitted, /exports\.default\s*=/);
  assert.doesNotMatch(emitted, /function\s+definePlugin\s*\(/);
});

test('public root load returns the real frozen canonical handle and exact metadata identity', async t => {
  const { runtime, loaded } = await loadFixture(t);
  assert.equal(NEKORI_API_VERSION, 3);
  assert.strictEqual(runtime.get(id), loaded);
  assert.ok(Object.isFrozen(loaded));
  const operations = [
    'homepage', 'homepageAction', 'search', 'details', 'getChapterPage', 'chapter',
    'filters', 'settings', 'settingSet', 'filterSuggestions', 'resolveUrl',
  ];
  assert.deepEqual(Object.keys(loaded).sort(), ['metadata', ...operations].sort());
  for (const name of operations) {
    assert.equal(typeof loaded[name], 'function');
    assert.ok(Object.isFrozen(loaded[name]));
  }
  assert.deepEqual(loaded.metadata, {
    apiVersion: 3,
    isLNReader: false,
    id,
    name: 'Public SDK backend fixture',
    version: '3.0.0',
    lang: 'English',
    baseUrl: 'https://backend-fixture.invalid/library//',
    defaultContentType: 'novel',
    contentWarning: 1,
    hostPermissions: ['https://backend-fixture.invalid/*'],
    assets: {
      icon: 'static/backend-v3/icon.png',
      customJS: 'static/backend-v3/reader/bootstrap.js',
      customCSS: 'static/backend-v3/reader/theme.css',
    },
    imageRequestInit: {
      method: 'GET',
      headers: {
        Referer: 'https://backend-fixture.invalid/library//',
        'User-Agent': 'NekoriPublicSdkFixture/1',
      },
    },
  });
  assertFrozenTree(loaded.metadata);
  assert.deepEqual(await call(runtime, 'metadata'), loaded.metadata);
  assert.throws(() => { loaded.metadata.assets.icon = 'replaced.png'; }, TypeError);
  assert.equal(runtime.get(id).metadata.assets.icon, 'static/backend-v3/icon.png');
});

test('real SDK dispatcher preserves custom-only homepage actions, direct pages and independent search', async t => {
  const { runtime, loaded } = await loadFixture(t);
  assert.deepEqual(await loaded.homepage(), homepage);
  assert.deepEqual(await call(runtime, 'homepage'), homepage);
  for (const type of ['popular', 'latest']) {
    await assert.rejects(loaded.homepageAction({ action: { type }, page: 1 }), /declare|homepage/i);
  }
  const firstAction = { type: 'custom', value: homepage[1].value };
  const changedFilters = { ...defaults, [textKey]: 'typed//filter#raw', enabled: true, weight: 0 };
  const first = await loaded.homepageAction({
    action: firstAction,
    page: 8,
    filters: { [textKey]: changedFilters[textKey], enabled: true, weight: 0 },
  });
  assert.equal(first.hasNextPage, false);
  assert.equal(first.items[0].path, workPath);
  assert.deepEqual(JSON.parse(first.items[0].title), {
    action: firstAction, page: 8, filters: changedFilters, settings: defaults, requestedPages: [8],
  });
  const secondAction = { type: 'custom', value: homepage[0].value };
  const second = await call(runtime, 'homepageAction', { action: secondAction, page: 13 });
  assert.deepEqual(JSON.parse(second.items[0].title), {
    action: secondAction, page: 13, filters: defaults, settings: defaults, requestedPages: [8, 13],
  });
  assert.equal(second.hasNextPage, false);
  const query = 'not-an-action//?q=%2F#typed';
  const search = await loaded.search({ query, page: 5 });
  assert.equal(search.hasNextPage, false);
  assert.equal(search.items[0].path, workPath);
  assert.deepEqual(JSON.parse(search.items[0].title), {
    query, page: 5, filters: {}, requestedPages: [5],
  });
  const advanced = await loaded.search({ query: '', page: 7, filters: {} });
  assert.deepEqual(JSON.parse(advanced.items[0].title), {
    query: '', page: 7, filters: defaults, requestedPages: [5, 7],
  });
});

test('canonical filter and setting reads retain every rich input kind, nested order and plain defaults', async t => {
  const { runtime, loaded } = await loadFixture(t);
  const expected = { definitions, values: defaults };
  assert.deepEqual(await call(runtime, 'filters'), expected);
  assert.deepEqual(await loaded.filters(), expected);
  const settings = { ...expected, definitions: definitions.map(node => 'key' in node
    ? { ...node, requiresRestart: true }
    : node) };
  assert.deepEqual(await call(runtime, 'settings'), settings);
  assert.deepEqual(await loaded.settings(), settings);
});

test('direct chapter page N and canonical chapter content retain raw owning identities and primitive data', async t => {
  const { runtime, loaded } = await loadFixture(t);
  // First content operation is page 9: neither details nor pages 1..8 are prerequisites.
  const page = await call(runtime, 'getChapterPage', { path: workPath, page: 9 });
  assert.equal(page.chapters.length, 1);
  assert.equal(page.chapters[0].path, chapterPath(9));
  assert.equal(page.chapters[0].number, 9);
  assert.deepEqual(JSON.parse(page.chapters[0].title), {
    path: workPath, page: 9, requestedPages: [9], detailPaths: [],
  });
  assert.equal(page.chapters[0].page, undefined, 'source page is not a volume label');
  const details = await loaded.details({ path: workPath });
  assert.deepEqual(details, {
    path: workPath,
    title: 'A title, not a delimiter',
    cover,
    contentType: 'novel',
    alternativeNames: ['One, two', 'Slash / identity'],
    authors: ['Author, One', 'Author / Two'],
    artists: [],
    genres: ['Speculative, Fiction', 'A/B'],
    summary: 'Ordinary source text & punctuation.',
    status: 'Ongoing',
    ratingOutOfFive: 0,
    layout: 'paged',
    totalPages: 12,
    chapters: [{
      path: chapterPath(1),
      title: 'Opening chapter',
      cover: 'https://backend-fixture.invalid/covers//chapter-1.png',
      contentType: 'novel',
      number: 0,
      releasedAt: '2026-12-12T00:00:00.000Z',
      scanlators: ['Team, One', 'Team / Two'],
    }],
  });
  const echo = { path: chapterPath(9), work: workPath, requestedPages: [9], detailPaths: [workPath] };
  const expectedContent = {
    state: 'ready',
    contentType: 'novel',
    html: '<p>Authored V3 chapter.</p><pre>' + escapeText(JSON.stringify(echo)) + '</pre>',
    noCache: false,
    noPrefetch: false,
  };
  const content = await loaded.chapter({ path: chapterPath(9), work: workPath });
  assert.deepEqual(content, expectedContent);
  assert.deepEqual(await call(runtime, 'chapter', { path: chapterPath(9), work: workPath }), expectedContent);
  assert.deepEqual(JSON.parse(JSON.stringify(content)), content);
  assert.ok(Object.values(content).every(value => ['string', 'boolean'].includes(typeof value)));
  for (const [kind, path] of [['work', workPath], ['chapter', chapterPath(9)]]) {
    assert.deepEqual(await loaded.resolveUrl({ path, kind }), {
      url: `https://backend-fixture.invalid/library//open?kind=${kind}&identity=${encodeURIComponent(path)}`,
    });
  }
  assert.equal(details.path, workPath, 'resolving an external URL never rewrites stored identity');
});
