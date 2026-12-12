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
import * as canonical from './canonical-output';
import { filtersFor, filterValues } from './input-schema';
import { freezeMetadata } from './loaded-source';
import { SourceContent } from './source-content';
import { v3Metadata } from './source-metadata';
import { saveSetting } from './source-settings';

export class SourceRuntime {
  readonly plugin: OperationSource;
  private readonly identity: import('./loaded-source').RuntimeMetadata;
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
    this.identity =
      compatibility?.metadata() ??
      v3Metadata(raw as SourcePlugin, bindings, options);
    this.content = new SourceContent(this.plugin);
  }

  async metadata(): Promise<import('./loaded-source').RuntimeMetadata> {
    return (await this.call(
      'metadata',
      {},
    )) as import('./loaded-source').RuntimeMetadata;
  }

  async call(method: string, args: any): Promise<unknown> {
    return runOperation(
      this.plugin,
      this.key,
      this.bindings,
      async (ctx, settingsSchema) => {
        switch (method) {
          case 'metadata':
            return freezeMetadata({
              ...(this.compatibility?.metadata() ?? this.identity),
              baseUrl: ctx.baseUrl,
            });
          case 'homepage':
            return canonical.homepage(await this.plugin.renderHomepage(ctx));
          case 'settings':
            return {
              definitions: canonical.schema(settingsSchema),
              values: ctx.settings,
            };
          case 'filters': {
            const nodes = await filtersFor(this.plugin, ctx, this.dispatcher);
            return {
              definitions: canonical.schema(nodes),
              values: resolveValues(nodes, {}),
            };
          }
          case 'settingSet':
            return this.compatibility
              ? this.compatibility.saveSetting(args.storageKey, args.value)
              : saveSetting(ctx, settingsSchema, args);
          case 'homepageAction':
            return this.browse(ctx, args);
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
            const result = canonical.workPage(value, args.page);
            this.content.rememberWorks(result.items);
            return result;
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
                values: filterValues(schema, args.values),
              },
            );
            return { suggestions: canonical.options(suggestions) };
          }
          case 'details':
            return this.content.details(ctx, args.path);
          case 'getChapterPage':
            return this.content.page(ctx, args.path, args.page);
          case 'chapter':
            return this.content.chapter(ctx, args.path, args.work);
          case 'resolveUrl':
            return this.content.resolveUrl(ctx, args.path, args.kind);
          default:
            throw new Error(`Unsupported source operation: ${method}`);
        }
      },
      !!this.compatibility,
    );
  }

  private async browse(ctx: Context, args: any) {
    const homepage = canonical.homepage(await this.plugin.renderHomepage(ctx));
    const action = args.action;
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
      ...(this.compatibility && args.filters === undefined
        ? { compatibility: { useDeclaredFilters: true } }
        : {}),
    });
    const result = canonical.workPage(value, args.page);
    this.content.rememberWorks(result.items);
    return result;
  }
}
