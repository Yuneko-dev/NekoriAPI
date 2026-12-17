import { resolveAssetOutputPath } from '../schema/assets';
import {
  validateChapterPage,
  validateChapterResult,
  validateDetails,
  validateHomepage,
  validateWorkPage,
} from '../schema/content';
import { validatePluginDefinition } from '../schema/manifest';
import {
  assertAutocompleteHandler,
  validateFilters,
  validateSettings,
} from '../schema/schema';
import type { Context, SettingsDefinitionContext } from './context-types';
import { ContentType, NekoriEvents } from './enums';
import { FilterSchemaError, guardMethod, guardPageMethod } from './guards';
import { resolvePluginLanguage } from './language';
import type {
  PluginDefinition,
  PluginEvents,
  SourcePlugin,
} from './plugin-types';
import { type Callback, registries, type Registry } from './registry';
import { runWithSignal } from './signal';
export function definePlugin(
  definition: PluginDefinition,
  register: (events: PluginEvents) => undefined,
): SourcePlugin {
  validatePluginDefinition(definition);
  if (definition.lang !== null && definition.lang !== undefined)
    resolvePluginLanguage(definition.lang, '');
  resolveAssetOutputPath(definition.id, definition.assets.icon);
  for (const path of [definition.assets.customJS, definition.assets.customCSS])
    if (path !== undefined) resolveAssetOutputPath(definition.id, path);
  const pluginDefault = definition.defaultContentType ?? ContentType.Novel;
  const registry: Registry = {
    requests: new Map(),
    broadcasts: new Map(),
    pluginDefault,
  };
  let sealed = false;
  const events: PluginEvents = {
    handle(event, handler) {
      if (sealed) throw new Error('Plugin registration is sealed');
      if (
        event !== NekoriEvents.HomepageAction &&
        event !== NekoriEvents.InputAutocomplete
      )
        throw new Error('Use .on for broadcasts');
      if (registry.requests.has(event))
        throw new Error('Duplicate request handler: ' + event);
      if (typeof handler !== 'function')
        throw new Error('Request handler must be a function');
      registry.requests.set(event, handler as Callback);
      return this;
    },
    on(event, listener) {
      if (sealed) throw new Error('Plugin registration is sealed');
      if (
        event !== NekoriEvents.Ready &&
        event !== NekoriEvents.SettingChange &&
        event !== NekoriEvents.StorageChange
      )
        throw new Error('Use .handle for requests');
      if (typeof listener !== 'function')
        throw new Error('Broadcast listener must be a function');
      const listeners = registry.broadcasts.get(event) ?? [];
      listeners.push(listener as Callback);
      registry.broadcasts.set(event, listeners);
      return this;
    },
  };
  try {
    const registration: unknown = register(events);
    if (registration !== undefined) {
      // Observe invalid async callbacks too, including any late sealed-registration error.
      void Promise.resolve(registration).catch(() => undefined);
      throw new Error('Registration must be synchronous and return nothing');
    }
    if (!registry.requests.has(NekoriEvents.HomepageAction))
      throw new Error('HomepageAction handler is required');
  } finally {
    sealed = true; // Captured references cannot register later, even after a failure.
  }
  const plugin: SourcePlugin = Object.freeze({
    ...definition,
    renderHomepage(this: SourcePlugin, ctx: Context) {
      return runWithSignal(ctx.signal, async () => {
        const entries = await definition.renderHomepage.call(this, ctx);
        validateHomepage(entries);
        return entries;
      });
    },
    details: guardMethod(
      async function (this: SourcePlugin, input) {
        const result = await definition.details.call(this, input);
        validateDetails(
          result,
          typeof definition.getChapterPage === 'function',
          pluginDefault,
        );
        return result;
      },
      (input: Parameters<PluginDefinition['details']>[0]) => input.ctx.signal,
    ),
    chapter: guardMethod(
      async function (this: SourcePlugin, input) {
        const result = await definition.chapter.call(this, input);
        validateChapterResult(result, pluginDefault);
        return result;
      },
      (input: Parameters<PluginDefinition['chapter']>[0]) => input.ctx.signal,
    ),
    ...(definition.getFilters === undefined
      ? {}
      : {
          getFilters: guardMethod(
            async function (this: SourcePlugin, ctx) {
              const nodes = await definition.getFilters!.call(this, ctx);
              try {
                validateFilters(nodes);
                assertAutocompleteHandler(
                  nodes,
                  registry.requests.has(NekoriEvents.InputAutocomplete),
                );
              } catch (error) {
                throw new FilterSchemaError(
                  error instanceof Error ? error.message : 'Invalid filters',
                );
              }
              return nodes;
            },
            (ctx: Context) => ctx.signal,
          ),
        }),
    ...(definition.getSettings === undefined
      ? {}
      : {
          getSettings: guardMethod(
            async function (this: SourcePlugin, ctx) {
              const nodes = await definition.getSettings!.call(this, ctx);
              validateSettings(nodes);
              assertAutocompleteHandler(
                nodes,
                registry.requests.has(NekoriEvents.InputAutocomplete),
                'setting',
              );
              return nodes;
            },
            (ctx: SettingsDefinitionContext) => ctx.signal,
          ),
        }),
    ...(definition.resolveBaseUrl === undefined
      ? {}
      : {
          resolveBaseUrl: guardMethod(
            definition.resolveBaseUrl,
            input => input.signal,
          ),
        }),
    ...(definition.search === undefined
      ? {}
      : {
          search: guardPageMethod(definition.search, (page, result) =>
            validateWorkPage(page, result, pluginDefault),
          ),
        }),
    ...(definition.getChapterPage === undefined
      ? {}
      : {
          getChapterPage: guardPageMethod(
            definition.getChapterPage,
            (_page, result) => validateChapterPage(result, pluginDefault),
          ),
        }),
    ...(definition.resolveUrl === undefined
      ? {}
      : {
          resolveUrl: guardMethod(
            definition.resolveUrl,
            input => input.ctx.signal,
          ),
        }),
  }); // Shallow, NOT a deep/security freeze.
  registries.set(plugin, registry);
  return plugin;
}
