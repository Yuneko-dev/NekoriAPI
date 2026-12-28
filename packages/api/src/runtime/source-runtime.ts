import type { LegacyCompatibility } from '../adapters/legacy-adapter';
import {
  flattenSettings,
  type OperationOptions,
  runOperation,
} from '../runtime/operation-context';
import type {
  LegacyPlugin,
  LoadOptions,
  RuntimeBindings,
} from '../runtime/types';
import { compileRequestPolicy } from '../schema/host-permissions';
import {
  assertPageNumber,
  cloneJsonValue,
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
import { filtersFor, filterValues, suggestionValues } from './input-schema';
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
    this.content = new SourceContent(
      this.plugin,
      !!compatibility,
      this.identity.defaultContentType,
    );
  }

  get declaredBaseUrl(): string {
    return this.identity.baseUrl;
  }

  get declaredName(): string {
    return this.identity.name;
  }

  async metadata(
    options: OperationOptions,
  ): Promise<import('./loaded-source').RuntimeMetadata> {
    return (await this.call(
      'metadata',
      {},
      options,
    )) as import('./loaded-source').RuntimeMetadata;
  }

  async call(
    method: string,
    args: any,
    options: OperationOptions,
  ): Promise<unknown> {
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
            if (this.compatibility)
              return this.compatibility.saveSetting(
                args.storageKey,
                args.value,
              );
            {
              const prepared = saveSetting(
                options.state,
                settingsSchema,
                options.snapshot,
                args,
                options.depth,
              );
              if (prepared) options.setting?.(prepared);
              return null;
            }
          case 'settingsExport': {
            if (typeof args.includePrivatePreferences !== 'boolean')
              throw new Error('Backup privacy option must be boolean');
            const raw = this.compatibility
              ? Object.fromEntries(
                  flattenSettings(settingsSchema).flatMap(leaf => {
                    const value = ctx.storage.get(leaf.key);
                    return value === undefined ? [] : [[leaf.key, value]];
                  }),
                )
              : undefined;
            return options.state.export(
              settingsSchema,
              args.includePrivatePreferences,
              this.bindings.isPrivateSettingKey ??
                (key => key.startsWith('__PRIVATE_')),
              raw as any,
            );
          }
          case 'settingsReset':
            if (this.compatibility) {
              for (const leaf of flattenSettings(settingsSchema))
                ctx.storage.delete(leaf.key);
            } else {
              options.state.reset(settingsSchema, options.snapshot);
            }
            return null;
          case 'settingsRestore':
            options.state.restore(
              settingsSchema,
              args.snapshot,
              this.compatibility
                ? (key, value) => {
                    ctx.storage.set(key, cloneJsonValue(value));
                  }
                : undefined,
            );
            return null;
          case 'capabilities':
            return {
              documentStorage: this.compatibility?.documentStorage === true,
              requestPolicy: this.requestPolicy(
                ctx.baseUrl,
                options.declaredPermissions,
              ),
            };
          case 'homepageAction':
            return this.browse(ctx, args);
          case 'search': {
            if (!this.plugin.search)
              throw new Error('Plugin does not implement search');
            assertPageNumber(args.page);
            // Plain keyword searches must not activate advanced search defaults.
            const filters =
              args.filters === undefined
                ? Object.freeze({})
                : filterValues(
                    await filtersFor(this.plugin, ctx, this.dispatcher),
                    args.filters,
                  );
            const value = await this.plugin.search({
              ctx,
              query: args.query,
              page: args.page,
              filters,
            });
            const policyDefault = this.compatibility
              ? undefined
              : this.identity.defaultContentType;
            validateWorkPage(args.page, value, policyDefault);
            const result = canonical.workPage(value, args.page, policyDefault);
            this.content.rememberWorks(ctx, result.items);
            return result;
          }
          case 'filterSuggestions': {
            const kind = args.kind ?? 'filter';
            if (kind !== 'filter' && kind !== 'setting')
              throw new Error('Unknown input schema kind');
            const schema =
              kind === 'setting'
                ? settingsSchema
                : await filtersFor(this.plugin, ctx, this.dispatcher);
            const leaf = flattenSettings(schema).find(
              node => node.key === args.filterKey,
            );
            if (
              !leaf?.autocomplete &&
              (kind === 'setting' || !this.compatibility)
            )
              throw new Error('Input does not declare autocomplete');
            const suggestions = await this.dispatcher.request(
              NekoriEvents.InputAutocomplete,
              {
                ctx,
                kind,
                key: args.filterKey,
                query: args.query,
                values:
                  kind === 'setting'
                    ? suggestionValues(schema, args.values, ctx.settings)
                    : filterValues(
                        schema as import('../sdk').FilterNode[],
                        args.values,
                      ),
              },
            );
            return { suggestions: canonical.options(suggestions) };
          }
          case 'details':
            return this.content.details(ctx, args.path);
          case 'getChapterPage':
            return this.content.page(ctx, args.path, args.page);
          case 'chapter':
            return this.content.chapter(
              ctx,
              args.path,
              args.work,
              this.requestPolicy(ctx.baseUrl, options.declaredPermissions)
                .rules,
              args.contentHints,
              this.bindings.capabilities,
            );
          case 'resolveUrl':
            return this.content.resolveUrl(ctx, args.path, args.kind);
          default:
            throw new Error(`Unsupported source operation: ${method}`);
        }
      },
      !!this.compatibility,
      options,
    );
  }

  private requestPolicy(baseUrl: string, permissions?: readonly string[]) {
    return compileRequestPolicy(permissions, this.declaredBaseUrl, baseUrl);
  }
  hasObservers(event: keyof import('../sdk/plugin-types').BroadcastMap) {
    return this.dispatcher.hasObservers(event);
  }
  async emit(
    event: keyof import('../sdk/plugin-types').BroadcastMap,
    change: any,
    options: OperationOptions,
  ) {
    return runOperation(
      this.plugin,
      this.key,
      this.bindings,
      ctx => this.dispatcher.emit(event, Object.freeze({ ...change, ctx })),
      !!this.compatibility,
      options,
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
    const schema = await filtersFor(
      this.plugin,
      ctx,
      this.dispatcher,
      !this.compatibility && args.filters === undefined,
    );
    const value = await this.dispatcher.request(NekoriEvents.HomepageAction, {
      ctx,
      action,
      page: args.page,
      filters: filterValues(schema, args.filters),
      ...(this.compatibility && args.filters === undefined
        ? { compatibility: { useDeclaredFilters: true } }
        : {}),
    });
    const policyDefault = this.compatibility
      ? undefined
      : this.identity.defaultContentType;
    const result = canonical.workPage(value, args.page, policyDefault);
    this.content.rememberWorks(ctx, result.items);
    return result;
  }
}
