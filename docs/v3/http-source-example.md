# Build an HTTP and HTML-parser source

This walkthrough connects real `ctx.fetch` requests, HTTP/error checks, Cheerio parsing and typed
V3 results. The domain and HTML below describe an illustrative site contract; replace the domain,
routes and selectors with those verified on your target site. It is not an existing live service.
The implementation has no embedded catalog/chapter data or fallback success on failed requests.

Start with the [author guide](README.md) for setup, operations and host constraints. The Android
and Electron developer hosts supply `cheerio` with its `load` export. Keep that import and
`@nekori/api/plugin` external when building for those hosts. Another host must supply equivalent
modules or you must bundle a compatible parser. Backend parsing has no browser DOM and does not
execute site scripts; use the [WebView guide](../webview.md) when rendering is necessary.

## Inspect the site's response contract

Before writing selectors, inspect actual HTTP responses, not only the browser's post-script DOM.
This example expects:

| Request | Response elements |
|---|---|
| `/popular?page=N&order=…`, `/latest?page=N&order=…` | `.work-card` rows, each with `a.title[href]`, optional `img[src]`; `a[rel="next"][href]` signals another page. |
| `/search?q=…&page=N&order=…` | Same work cards and next link. An empty `q` is a filter-only search. |
| Work `href` | `h1`, optional `.summary`, `.author` elements, `.chapter-list a[href]` in oldest-first order. The chapter list is complete. |
| Chapter `href` | `.chapter-content` containing readable chapter HTML. |

An example card is `<article class="work-card"><a class="title" href="/works/one">One</a></article>`.
An empty card list is a legitimate empty browse/search result under this site's contract. For a
real site, identify a reliable empty-state indicator too if missing cards could instead mean a
layout change. Verify chapter order explicitly; reverse a newest-first list once at parsing time.

The site's href strings are its identities. The example retains those exact strings in V3 data;
URL resolution below is used only for HTTP requests, artwork and external actions.

## Implement the source

Save this as a TypeScript source entry in your plugin repository and provide the declared icon.
Every network result is consumed inside the operation. Result/helper types expose shape mistakes
during compilation without pretending remote HTML has a known TypeScript type.

```ts
import { load } from 'cheerio';
import {
  assertNoChallenge, ChapterLayout, ChapterState, checkResponse, ContentWarning,
  createPluginError, definePlugin, HomepageType, InputType, NekoriEvents,
  PluginError, PluginLanguage,
  type Chapter, type Context, type Page, type Values, type Work,
} from '@nekori/api/plugin';

function requestUrl(ctx: Context, path: string): URL {
  // This site's identities are URL references. Never store this resolved spelling as path.
  return new URL(path, ctx.baseUrl);
}

async function readDocument(ctx: Context, url: URL) {
  const response = checkResponse(await ctx.fetch(url.href, {
    signal: ctx.signal,
    headers: { Accept: 'text/html' },
  }));
  const html = await response.text();
  const responseUrl = response.url || url.href;
  assertNoChallenge(html, url.href, responseUrl);
  return { html, responseUrl };
}

function required(value: string | undefined, field: string): string {
  if (value === undefined || value.trim() === '') {
    throw createPluginError(PluginError.InvalidResponse, {
      message: `Missing ${field}; the source markup may have changed.`,
    });
  }
  return value; // In particular, do not trim/normalize identity strings.
}

function parseWorkPage(html: string, responseUrl: string): Page<Work> {
  const $ = load(html);
  const items: Work[] = $('.work-card').toArray().map(card => {
    const anchor = $(card).find('a.title').first();
    const cover = $(card).find('img').first().attr('src');
    return {
      path: required(anchor.attr('href'), 'work path'),
      title: required(anchor.text().trim(), 'work title'),
      ...(cover ? { cover: new URL(cover, responseUrl).href } : {}),
    };
  });
  return { items, hasNextPage: $('a[rel="next"][href]').length > 0 };
}

function applyPage(url: URL, page: number, filters: Values): void {
  url.searchParams.set('page', String(page));
  // Values are a union; narrow them rather than asserting every field is a string.
  url.searchParams.set('order', filters.order === 'oldest' ? 'oldest' : 'newest');
}

export default definePlugin({
  apiVersion: 3,
  id: 'example-library',
  name: 'Example Library',
  version: '1.0.0',
  baseUrl: 'https://library.example.org',
  lang: PluginLanguage.English,
  contentWarning: ContentWarning.Unspecified,
  assets: { icon: 'icon.png' },
  getSettings: () => [{
    type: InputType.Switch,
    key: 'slow',
    label: 'Use slower requests',
    defaultValue: false,
    requiresRestart: true,
  }],
  rateLimits: ({ settings }) => [{
    permits: settings.slow === true ? 1 : 2,
    periodMs: 1000,
  }],
  getFilters: () => [{
    type: InputType.Picker,
    key: 'order',
    label: 'Order',
    defaultValue: 'newest',
    options: [
      { label: 'Newest', value: 'newest' },
      { label: 'Oldest', value: 'oldest' },
    ],
  }],
  renderHomepage: () => [
    { type: HomepageType.Popular },
    { type: HomepageType.Latest },
  ],
  async search({ ctx, query, page, filters }) {
    const url = requestUrl(ctx, '/search');
    url.searchParams.set('q', query);
    applyPage(url, page, filters);
    const result = await readDocument(ctx, url);
    return parseWorkPage(result.html, result.responseUrl);
  },
  async details({ ctx, path }) {
    const { html } = await readDocument(ctx, requestUrl(ctx, path));
    const $ = load(html);
    const chapters: Chapter[] = $('.chapter-list a[href]').toArray().map(node => ({
      path: required($(node).attr('href'), 'chapter path'),
      title: required($(node).text().trim(), 'chapter title'),
    }));
    return {
      path,
      title: required($('h1').first().text().trim(), 'work title'),
      summary: $('.summary').text().trim(),
      authors: $('.author').toArray().map(node => $(node).text().trim()).filter(Boolean),
      layout: ChapterLayout.Flat,
      chapters,
    };
  },
  async chapter({ ctx, path }) {
    const result = await readDocument(ctx, requestUrl(ctx, path));
    const $ = load(result.html);
    const content = $('.chapter-content').first();
    // Site-specific cleanup, not a general-purpose HTML security sanitizer.
    content.find('script, form, .advertisement').remove();
    content.find('img[src]').each((_, image) => {
      const src = $(image).attr('src');
      if (src) $(image).attr('src', new URL(src, result.responseUrl).href);
    });
    if (!content.text().trim()) {
      throw createPluginError(PluginError.EmptyContent);
    }
    return { state: ChapterState.Ready, html: required(content.html() ?? undefined, 'chapter HTML') };
  },
  resolveUrl: ({ ctx, path }) => requestUrl(ctx, path).href,
}, events => {
  events.handle(NekoriEvents.HomepageAction, async ({ ctx, action, page, filters }) => {
    if (action.type === HomepageType.Custom) {
      throw createPluginError(PluginError.InvalidResponse);
    }
    const url = requestUrl(ctx, action.type === HomepageType.Latest ? '/latest' : '/popular');
    applyPage(url, page, filters);
    const result = await readDocument(ctx, url);
    return parseWorkPage(result.html, result.responseUrl);
  });
});
```

## Adapt deliberately

- **Pagination:** this example derives the next page from a real next link and sends the requested
  page on every call. It does not use a global cursor or prefetch the next page. If your site uses
  cursor-only pagination, design independent page access deliberately; do not silently depend on
  a previous operation still being in memory.
- **Chapter lists:** Flat is correct only because the example site's details page contains all
  chapters. For server-paged lists use `ChapterLayout.Paged`, return source page 1 and exact
  `totalPages` in details, and implement `getChapterPage({ctx,path,page})` → `{chapters}`. Volume
  labels belong in each chapter's `page` string. See [result contracts](README.md#results-and-chapter-pagination).
- **Request policy:** this source declares a factory so `slow` applies after initial settings load.
  Switch defaults to Persistent. Changing it requires a new load/restart. To limit initial dynamic
  settings requests too, use static rules instead. See [request-limit behavior](README.md#request-limits).
- **Chapter HTML:** the text guard suits a prose-only source. For image/video content, check the
  appropriate content and return the correct `ContentType` rather than requiring prose. Resolve
  additional resource attributes such as `srcset` according to the real site if needed. Avoid
  including site navigation or ads; preserve readable markup, links and the site's content policy.
- **Authentication:** this example throws on HTTP errors and detected challenge pages. If user
  interaction is needed, add a bounded [plugin WebView workflow](../webview.md), or return a reader
  checkpoint when interaction belongs in chapter content. Do not hide failures as empty success.

## Verify the finished bundle

Type-check with strict TypeScript and build using your source repository's CommonJS builder,
keeping the SDK external. Test actual saved HTTP responses against your parser, then load the
compiled bundle in the V3 host. The code above is a complete entry; the example domain still needs
replacing before network integration can be tested.

Check a populated page, a legitimate empty page, the final page and an independently requested
later page; verify the exact href bytes survive in work/chapter results. Exercise missing required
elements, 404/429, challenge HTML, response-body failures and cancellation. Test both setting values
with a fresh load and confirm concurrent calls share the declared request budget.

Continue with the [full build/debugging checklist](README.md#build-and-debugging-checklist),
[operation types](../../packages/api/src/sdk/plugin-types.ts),
[result types](../../packages/api/src/sdk/content-types.ts) and
[package reference](../../packages/api/README.md).
