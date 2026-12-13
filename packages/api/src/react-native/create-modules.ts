import { load } from 'cheerio';
import {
  decode as decodeHtmlEntities,
  encode as encodeHtmlEntities,
} from 'html-entities';
import { Parser } from 'htmlparser2';
import { Buffer } from 'react-native-nitro-buffer';
import NodeCrypto from 'react-native-quick-crypto';
import { decode, encode } from 'urlencode';

import dayjs from '../legacy/dayjs';
import { isUrlAbsolute } from '../legacy/is-absolute-url';
import {
  type CookieCapabilityBindings,
  createCookiePolicyFacade,
} from '../runtime/cookie-policy';
import type { ModuleCapabilities } from '../runtime/types';
import { WorkStatus } from '../sdk';
import { defaultCover } from './constants';
import { createFetchHelpers } from './create-fetch';
import { FilterTypes } from './filter-types';
import {
  bytesToUtf8,
  cbc,
  cfb,
  ctr,
  ecb,
  gcm,
  utf8ToBytes,
} from './noble-wrapper';
import {
  NodeHtmlMarkdown,
  PostProcessResult,
  TranslatorCollection,
} from './node-html-markdown/index';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  httpError,
  isChallengeHtml,
  isPluginError,
  PluginError,
} from './plugin-error';

const NovelStatus = { ...WorkStatus, STUB: WorkStatus.Stub };
const PluginContentType = {
  NOVEL: 'novel',
  IMAGE: 'image',
  VIDEO: 'video',
  MIXED: 'mixed',
};
const PluginContentWarning = { UNSPECIFIED: 0, SAFE: 1, MIXED: 2, NSFW: 3 };
export interface ModuleBindings
  extends Omit<ModuleCapabilities, 'createCookies'> {
  getUserAgent(): string;
  cookies: CookieCapabilityBindings;
}
/** Shared module surface for the pinned RN/Hermes host; native capabilities are injected. */
export function createReactNativeModules(bindings: ModuleBindings) {
  const { getUserAgent, cookies, fetch: fetchDelegate } = bindings;
  const { fetchApi, fetchText, fetchProto } = createFetchHelpers(
    getUserAgent,
    fetchDelegate,
    bindings.isLNReader,
  );
  const packages: Record<string, unknown> = {
    htmlparser2: { Parser },
    cheerio: { load },
    dayjs: dayjs,
    urlencode: { encode, decode },
    '@libs/novelStatus': { NovelStatus },
    '@libs/pluginError': {
      PluginError,
      createPluginError,
      httpError,
      checkResponse,
      isChallengeHtml,
      assertNoChallenge,
      isPluginError,
    },
    '@libs/fetch': { fetchApi, fetchText, fetchProto },
    '@libs/isAbsoluteUrl': { isUrlAbsolute },
    '@libs/filterInputs': { FilterTypes },
    '@libs/defaultCover': { defaultCover },
    '@libs/aes': { gcm },
    '@libs/utils': { utf8ToBytes, bytesToUtf8 },
  };

  const nekoriPackages: Record<string, unknown> = {
    'node-html-markdown': {
      NodeHtmlMarkdown,
      PostProcessResult,
      TranslatorCollection,
    },
    /**
     * @deprecated Use "@nekori/utils > NodeCrypto" instead
     */
    '@nekori/aes': {
      ctr,
      ecb,
      cbc,
      cfb,
      gcm,
    },
    '@nekori/utils': {
      Buffer,
      NodeCrypto,
      encodeHtmlEntities,
      decodeHtmlEntities,
      getUserAgent,
    },
    '@nekori/cookie': createCookiePolicyFacade(cookies, bindings),
    '@nekori/pluginMetadata': {
      ContentType: PluginContentType,
      ContentWarning: PluginContentWarning,
    },
    '@nekori/webview': {
      solveCloudflare: async () => false,
      solveCloudflareTurnstile: async () => {
        throw new Error('solveCloudflareTurnstile not implemented');
      },
    },
  };

  return { ...packages, ...nekoriPackages };
}
