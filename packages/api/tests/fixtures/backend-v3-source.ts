// Authored plugin input, not a bundled SDK or a runtime test double.
// Compile to CommonJS with @nekori/api/plugin left external for the host.
import {
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  definePlugin,
  type FilterNode,
  HomepageType,
  InputType,
  NekoriEvents,
  OutputTarget,
  PluginLanguage,
  type PluginDefinition,
  type SettingNode,
  WorkStatus,
} from '@nekori/api/plugin';

const workPath = '//works//opaque/?q=%2F//value#part';
const chapterPath = (page: number) =>
  `chapter:${page}//raw?file=%2F#fragment`;
const cover = 'https://backend-fixture.invalid/covers//work.png';
const homepage = [
  {
    type: HomepageType.Custom,
    title: 'Curated shelf',
    value: 'shelf//curated?sort=0#raw',
  },
  {
    type: HomepageType.Custom,
    title: 'Staff picks',
    value: 'shelf:staff//picks#raw',
  },
] as const;

// A single authored tree is valid for both read-only definition requests.
// Lifetime, write/event, permission and cancellation matrices belong elsewhere.
const inputs: readonly FilterNode[] = [
  {
    type: InputType.Text,
    key: 'title.raw//key#fragment',
    label: 'Title',
    defaultValue: '',
    autocomplete: false,
  },
  { type: InputType.Separator },
  {
    type: InputType.Group,
    label: 'Rich values',
    children: [
      {
        type: InputType.Password,
        key: 'password',
        label: 'Password (empty fixture value)',
        defaultValue: '',
      },
      {
        type: InputType.MultiText,
        key: 'tags',
        label: 'Tags',
        defaultValue: ['one, two', 'opaque//tag#value'],
        autocomplete: false,
      },
      {
        type: InputType.Number,
        key: 'count',
        label: 'Count',
        defaultValue: 0,
        min: 0,
        max: 100,
        step: 1,
      },
      {
        type: InputType.Range,
        key: 'weight',
        label: 'Weight',
        defaultValue: 0.5,
        min: 0,
        max: 1,
        step: 0.25,
      },
      {
        type: InputType.DateTime,
        key: 'published',
        label: 'Published',
        defaultValue: '2026-12-12T00:00:00.000Z',
      },
      {
        type: InputType.Switch,
        key: 'enabled',
        label: 'Enabled',
        defaultValue: false,
      },
      {
        type: InputType.Color,
        key: 'accent',
        label: 'Accent',
        defaultValue: '#Aa00Bb',
      },
      {
        type: InputType.Group,
        label: 'Choices',
        children: [
          {
            type: InputType.Picker,
            key: 'sort',
            label: 'Sort',
            defaultValue: '',
            options: [
              { label: 'No order', value: '' },
              { label: 'Source order', value: 'raw//sort#value' },
            ],
          },
          {
            type: InputType.Radio,
            key: 'format',
            label: 'Format',
            defaultValue: 'text/raw#value',
            options: [
              { label: 'Novel text', value: 'text/raw#value' },
              { label: 'Mixed content', value: 'mixed/value' },
            ],
          },
          {
            type: InputType.Checkbox,
            key: 'flags',
            label: 'Flags',
            defaultValue: [],
            options: [
              { label: 'First flag', value: 'flag,one' },
              { label: 'Second flag', value: 'flag/two' },
            ],
          },
          { type: InputType.Separator },
          {
            type: InputType.XCheckbox,
            key: 'genres',
            label: 'Genres',
            defaultValue: { include: ['genre,one'], exclude: ['genre/two'] },
            options: [
              { label: 'First genre', value: 'genre,one' },
              { label: 'Second genre', value: 'genre/two' },
            ],
          },
        ],
      },
    ],
  },
];

const browsePages: number[] = [];
const searchPages: number[] = [];
const detailPaths: string[] = [];
const chapterPages: number[] = [];
const escapeText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const definition: PluginDefinition = {
  apiVersion: 3,
  id: 'backend-v3-fixture',
  name: 'Public SDK backend fixture',
  version: '3.0.0',
  lang: PluginLanguage.English,
  baseUrl: 'https://backend-fixture.invalid/library//',
  defaultContentType: ContentType.Novel,
  contentWarning: ContentWarning.Safe,
  hostPermissions: ['https://backend-fixture.invalid/*'],
  outputTarget: OutputTarget.JavaScript,
  assets: {
    icon: 'static/backend-v3/icon.png',
    customJS: 'static/backend-v3/reader/bootstrap.js',
    customCSS: 'static/backend-v3/reader/theme.css',
  },
  imageRequestInit: {
    method: 'GET',
    headers: { Referer: 'https://backend-fixture.invalid/library//' },
  },
  renderHomepage() {
    return homepage;
  },
  getFilters() {
    return inputs;
  },
  getSettings() {
    return inputs.map((node): SettingNode => 'key' in node
      ? { ...node, requiresRestart: true }
      : node);
  },
  async search({ query, page, filters }) {
    searchPages.push(page);
    return {
      items: [{
        path: workPath,
        title: JSON.stringify({ query, page, filters, requestedPages: [...searchPages] }),
        cover,
        contentType: ContentType.Novel,
      }],
      hasNextPage: false,
    };
  },
  async details({ path }) {
    detailPaths.push(path);
    return {
      path,
      title: 'A title, not a delimiter',
      cover,
      contentType: ContentType.Novel,
      alternativeNames: ['One, two', 'Slash / identity'],
      authors: ['Author, One', 'Author / Two'],
      artists: [],
      genres: ['Speculative, Fiction', 'A/B'],
      summary: 'Ordinary source text & punctuation.',
      status: WorkStatus.Ongoing,
      ratingOutOfFive: 0,
      layout: ChapterLayout.Paged,
      totalPages: 12,
      chapters: [{
        path: chapterPath(1),
        title: 'Opening chapter',
        cover: 'https://backend-fixture.invalid/covers//chapter-1.png',
        contentType: ContentType.Novel,
        number: 0,
        releasedAt: '2026-12-12T00:00:00.000Z',
        scanlators: ['Team, One', 'Team / Two'],
      }],
    };
  },
  async getChapterPage({ path, page }) {
    chapterPages.push(page);
    return {
      chapters: [{
        path: chapterPath(page),
        title: JSON.stringify({
          path,
          page,
          requestedPages: [...chapterPages],
          detailPaths: [...detailPaths],
        }),
        number: page,
      }],
    };
  },
  async chapter({ path, work }) {
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      html: '<p>Authored V3 chapter.</p><pre>' + escapeText(JSON.stringify({
        path,
        work,
        requestedPages: [...chapterPages],
        detailPaths: [...detailPaths],
      })) + '</pre>',
      noCache: false,
      noPrefetch: false,
    };
  },
  async resolveUrl({ ctx, path, kind }) {
    return `${ctx.baseUrl}open?kind=${kind}&identity=${encodeURIComponent(path)}`;
  },
};

export default definePlugin(definition, events => {
  events.handle(NekoriEvents.HomepageAction, async ({ ctx, action, page, filters }) => {
    browsePages.push(page);
    return {
      items: [{
        path: workPath,
        title: JSON.stringify({
          action,
          page,
          filters,
          settings: ctx.settings,
          requestedPages: [...browsePages],
        }),
        cover,
        contentType: ContentType.Novel,
      }],
      hasNextPage: false,
    };
  });
});
