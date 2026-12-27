import { defaultCover } from '../react-native/constants';
import { FilterTypes } from '../react-native/filter-types';
import type { RuntimeBindings } from '../runtime/types';
import { WorkStatus } from '../sdk';
import { createFetchHelpers } from './create-fetch';
import { isUrlAbsolute } from './is-absolute-url';
import { createNobleWrapper, type CryptoBindings } from './noble-wrapper';
import * as pluginError from './plugin-error';

const NovelStatus = { ...WorkStatus, STUB: WorkStatus.Stub };
const PluginContentType = {
  NOVEL: 'novel',
  IMAGE: 'image',
  VIDEO: 'video',
  MIXED: 'mixed',
};
const PluginContentWarning = { UNSPECIFIED: 0, SAFE: 1, MIXED: 2, NSFW: 3 };

/** Only the CommonJS resolver for older bundles requests these modules. */
export function createCompatibilityModules(
  fetchForModules: typeof fetch,
  fetchViaWebview: RuntimeBindings['fetchViaWebview'],
  hostUtils: unknown,
): Record<string, unknown> {
  const crypto = hostUtils as CryptoBindings | undefined;
  const helpers =
    crypto?.Buffer && crypto.NodeCrypto
      ? createNobleWrapper(crypto)
      : undefined;
  return {
    '@libs/fetch': Object.freeze({
      ...createFetchHelpers(fetchForModules),
      fetchViaWebview,
    }),
    '@libs/pluginError': pluginError,
    '@libs/isAbsoluteUrl': { isUrlAbsolute },
    '@libs/novelStatus': { NovelStatus },
    '@libs/filterInputs': { FilterTypes },
    '@libs/defaultCover': { defaultCover },
    '@libs/utils': helpers?.utils,
    '@libs/aes': helpers && { gcm: helpers.aes.gcm },
    '@nekori/aes': helpers?.aes,
    '@nekori/pluginMetadata': {
      ContentType: PluginContentType,
      ContentWarning: PluginContentWarning,
    },
  };
}
