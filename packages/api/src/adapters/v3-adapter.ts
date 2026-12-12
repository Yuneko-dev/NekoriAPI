import { flattenSettings, runOperation } from '../runtime/operation-context';
import type {
  LegacyPlugin,
  LoadOptions,
  RuntimeBindings,
} from '../runtime/types';
import {
  assertPageNumber,
  type Context,
  createPluginDispatcher,
  HomepageType,
  NekoriEvents,
  resolveValues,
  type SourcePlugin,
  validatePluginDefinition,
  validateWorkPage,
} from '../sdk';
import { workDto } from './host-dto';
import { filtersFor, filterValues, nativeInputs } from './inputs';
import { V3Content } from './v3-content';
import { v3Metadata } from './v3-metadata';
import { saveSetting } from './v3-settings';

export class V3Adapter {
  readonly plugin: SourcePlugin;
  readonly facade: LegacyPlugin;
  private readonly dispatcher: ReturnType<typeof createPluginDispatcher>;
  private readonly content: V3Content;

  constructor(
    raw: LegacyPlugin,
    readonly key: string,
    private readonly bindings: RuntimeBindings,
    options: LoadOptions = {},
  ) {
    validatePluginDefinition(raw);
    this.plugin = raw;
    this.dispatcher = createPluginDispatcher(raw);
    this.facade = v3Metadata(raw, bindings, options);
    this.content = new V3Content(raw);
  }

  async call(method: string, args: any): Promise<unknown> {
    return runOperation(
      this.plugin,
      this.key,
      this.bindings,
      async (ctx, settingsSchema) => {
        switch (method) {
          case 'metadata':
            return { ...this.facade, site: ctx.baseUrl };
          case 'homepage':
            return this.plugin.renderHomepage(ctx);
          case 'settingsDefinitions':
            return settingsSchema;
          case 'settings':
            return nativeInputs(settingsSchema, ctx.settings, true);
          case 'filterDefinitions':
            return filtersFor(this.plugin, ctx, this.dispatcher);
          case 'filters': {
            const nodes = await filtersFor(this.plugin, ctx, this.dispatcher);
            return nativeInputs(nodes, resolveValues(nodes, {}));
          }
          case 'settingSet':
            return saveSetting(ctx, settingsSchema, args);
          case 'popularNovels':
          case 'homepageAction':
            return this.browse(ctx, method, args);
          case 'searchNovels':
          case 'search': {
            if (!this.plugin.search)
              throw new Error('Plugin does not implement search');
            const schema = await filtersFor(this.plugin, ctx, this.dispatcher);
            assertPageNumber(args.page);
            const value = await this.plugin.search({
              ctx,
              query: args.query,
              page: args.page,
              filters: filterValues(schema, args.filters),
            });
            validateWorkPage(args.page, value);
            this.content.rememberWorks(value.items);
            return method === 'search'
              ? value
              : {
                  novels: value.items.map(workDto),
                  hasNextPage: value.hasNextPage,
                  totalPages: value.totalPages,
                };
          }
          case 'filterSuggestions': {
            const schema = await filtersFor(this.plugin, ctx, this.dispatcher);
            const leaf = flattenSettings(schema).find(
              node => node.key === args.filterKey,
            );
            if (!leaf?.autocomplete)
              throw new Error('Filter does not declare autocomplete');
            const suggestions = await this.dispatcher.request(
              NekoriEvents.FilterInput,
              {
                ctx,
                key: args.filterKey,
                query: args.query,
                values: filterValues(schema, args.values ?? args.filters),
              },
            );
            return { suggestions };
          }
          default:
            return this.content.call(ctx, method, args);
        }
      },
    );
  }

  private async browse(ctx: Context, method: string, args: any) {
    const homepage = await this.plugin.renderHomepage(ctx);
    const type = args.showLatestNovels
      ? HomepageType.Latest
      : HomepageType.Popular;
    const action = method === 'homepageAction' ? args.action : { type };
    if (
      !homepage.some(
        entry =>
          entry.type === action?.type &&
          (entry.type !== HomepageType.Custom || entry.value === action.value),
      )
    )
      throw new Error(
        `Plugin homepage does not declare selected action ${action?.type}`,
      );
    const schema = await filtersFor(this.plugin, ctx, this.dispatcher);
    const value = await this.dispatcher.request(NekoriEvents.HomepageAction, {
      ctx,
      action,
      page: args.page,
      filters: filterValues(schema, args.filters),
    });
    this.content.rememberWorks(value.items);
    return method === 'homepageAction'
      ? value
      : {
          novels: value.items.map(workDto),
          hasNextPage: value.hasNextPage,
          totalPages: value.totalPages,
        };
  }
}
