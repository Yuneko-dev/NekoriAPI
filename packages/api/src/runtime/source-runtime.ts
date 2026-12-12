import { workDto } from '../adapters/host-dto';
import type { LegacyCompatibility } from '../adapters/legacy-adapter';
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
  type OperationSource,
  resolveValues,
  type SourcePlugin,
  validatePluginDefinition,
  validateWorkPage,
} from '../sdk';
import { filtersFor, filterValues } from './input-schema';
import { SourceContent } from './source-content';
import { v3Metadata } from './source-metadata';
import { saveSetting } from './source-settings';

export class SourceRuntime {
  readonly plugin: OperationSource;
  readonly facade: LegacyPlugin;
  private readonly dispatcher: ReturnType<typeof createPluginDispatcher>;
  private readonly content: SourceContent;

  constructor(
    raw: LegacyPlugin,
    readonly key: string,
    private readonly bindings: RuntimeBindings,
    options: LoadOptions = {},
    private readonly compatibility?: LegacyCompatibility,
  ) {
    if (!compatibility) validatePluginDefinition(raw);
    this.plugin = raw as OperationSource;
    this.dispatcher = createPluginDispatcher(this.plugin);
    this.facade =
      compatibility?.metadata() ??
      v3Metadata(raw as SourcePlugin, bindings, options);
    this.content = new SourceContent(this.plugin, !!compatibility);
  }

  async call(method: string, args: any): Promise<unknown> {
    return runOperation(
      this.plugin,
      this.key,
      this.bindings,
      async (ctx, settingsSchema) => {
        switch (method) {
          case 'metadata':
            return {
              ...(this.compatibility?.metadata() ?? this.facade),
              site: ctx.baseUrl,
              baseUrl: ctx.baseUrl,
            };
          case 'homepage':
            return this.plugin.renderHomepage(ctx);
          case 'settingsDefinitions':
            return settingsSchema;
          case 'settings':
            return { definitions: settingsSchema, values: ctx.settings };
          case 'filterDefinitions':
            return filtersFor(this.plugin, ctx, this.dispatcher);
          case 'filters': {
            const nodes = await filtersFor(this.plugin, ctx, this.dispatcher);
            return { definitions: nodes, values: resolveValues(nodes, {}) };
          }
          case 'settingSet':
            return this.compatibility
              ? this.compatibility.saveSetting(args.storageKey, args.value)
              : saveSetting(ctx, settingsSchema, args);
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
              filters: filterValues(schema, args.filters, !!this.compatibility),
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
            if (!leaf?.autocomplete && !this.compatibility)
              throw new Error('Filter does not declare autocomplete');
            const suggestions = await this.dispatcher.request(
              NekoriEvents.FilterInput,
              {
                ctx,
                key: args.filterKey,
                query: args.query,
                values: filterValues(
                  schema,
                  args.values ?? args.filters,
                  !!this.compatibility,
                ),
              },
            );
            return { suggestions };
          }
          default:
            return this.content.call(ctx, method, args);
        }
      },
      !!this.compatibility,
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
      filters: filterValues(schema, args.filters, !!this.compatibility),
      ...(this.compatibility && args.filters === undefined
        ? { compatibility: { useDeclaredFilters: true } }
        : {}),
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
