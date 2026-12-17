import { assertPageNumber, validateWorkPage } from '../schema/content';
import { validateOptions } from '../schema/schema';
import type { Page, Work } from './content-types';
import { NekoriEvents } from './enums';
import type { BroadcastMap, OperationSource, RequestMap } from './plugin-types';
import { registries } from './registry';
import { runWithSignal } from './signal';
export function createPluginDispatcher(plugin: OperationSource) {
  const registry = registries.get(plugin);
  if (!registry) throw new Error('Unknown plugin instance');
  return {
    hasObservers(event: keyof BroadcastMap): boolean {
      return (registry.broadcasts.get(event)?.length ?? 0) > 0;
    },
    hasRequest(event: keyof RequestMap): boolean {
      return registry.requests.has(event);
    },
    async request<K extends keyof RequestMap>(
      event: K,
      input: RequestMap[K]['input'],
    ): Promise<RequestMap[K]['output']> {
      if (
        event !== NekoriEvents.HomepageAction &&
        event !== NekoriEvents.InputAutocomplete
      )
        throw new Error('Not a request event');
      const handler = registry.requests.get(event);
      if (!handler) throw new Error('Missing request handler: ' + event);
      return (await runWithSignal(input.ctx.signal, async () => {
        if (event === NekoriEvents.HomepageAction) {
          const { page } =
            input as RequestMap[NekoriEvents.HomepageAction]['input'];
          assertPageNumber(page);
          const result = (await handler(input as never)) as Page<Work>;
          validateWorkPage(page, result, registry.pluginDefault);
          return result;
        }
        const options = await handler(input as never);
        validateOptions(options);
        return options;
      })) as RequestMap[K]['output'];
    },
    async emit<K extends keyof BroadcastMap>(event: K, input: BroadcastMap[K]) {
      if (
        event !== NekoriEvents.Ready &&
        event !== NekoriEvents.SettingChange &&
        event !== NekoriEvents.StorageChange
      )
        throw new Error('Not a broadcast event');
      const deliveries = await Promise.allSettled(
        (registry.broadcasts.get(event) ?? []).map(listener =>
          runWithSignal(input.ctx.signal, () => listener(input as never)),
        ),
      );
      // Report errors to the host; never turn observer failure into a failed committed write.
      // Real diagnostics MUST redact authored data, cookie/header/token values and stacks.
      return {
        delivered: deliveries.filter(result => result.status === 'fulfilled')
          .length,
        failures: deliveries.flatMap(result =>
          result.status === 'rejected' ? [result.reason as unknown] : [],
        ),
      };
    },
  };
}

/** Compatibility alias for reference consumers. */
export const createDemoHost = createPluginDispatcher;
