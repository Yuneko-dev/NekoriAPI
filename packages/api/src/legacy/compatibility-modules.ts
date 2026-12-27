import * as pluginError from '../sdk/plugin-error';
import { createFetchHelpers } from './create-fetch';
import { isUrlAbsolute } from './is-absolute-url';
import { createNobleWrapper, type CryptoBindings } from './noble-wrapper';

/** Module names shared by the development host and Android. Fetch belongs to one loaded source. */
export function createCompatibilityModules(
  crypto: CryptoBindings,
  fetch: typeof globalThis.fetch,
  native?: { getUserAgent(): string; isLNReader?: () => boolean },
) {
  const { aes, utils } = createNobleWrapper(crypto);
  return {
    '@libs/pluginError': { ...pluginError },
    '@libs/isAbsoluteUrl': { isUrlAbsolute },
    '@libs/fetch': createFetchHelpers(
      fetch,
      native && { ...native, Buffer: crypto.Buffer },
    ),
    '@libs/utils': utils,
    '@nekori/aes': aes,
  };
}
