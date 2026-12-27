import { load } from 'cheerio';
import {
  decode as decodeHtmlEntities,
  encode as encodeHtmlEntities,
} from 'html-entities';
import { Parser } from 'htmlparser2';
import { Buffer } from 'react-native-nitro-buffer';
import NodeCrypto, {
  createCipheriv,
  createDecipheriv,
} from 'react-native-quick-crypto';
import { decode, encode } from 'urlencode';

import { createCompatibilityModules } from '../legacy/compatibility-modules';
import dayjs from '../legacy/dayjs';
import {
  type CookieCapabilityBindings,
  createCookiePolicyFacade,
} from '../runtime/cookie-policy';
import type { ModuleCapabilities } from '../runtime/types';
import { WorkStatus } from '../sdk';
import { defaultCover } from './constants';
import { FilterTypes } from './filter-types';
import {
  NodeHtmlMarkdown,
  PostProcessResult,
  TranslatorCollection,
} from './node-html-markdown/index';

const NovelStatus = { ...WorkStatus, STUB: WorkStatus.Stub };
const PluginContentType = {
  NOVEL: 'novel',
  IMAGE: 'image',
  VIDEO: 'video',
  MIXED: 'mixed',
};
const PluginContentWarning = { UNSPECIFIED: 0, SAFE: 1, MIXED: 2, NSFW: 3 };
export interface ModuleBindings
  extends Omit<
    ModuleCapabilities,
    'createCookies' | 'createCompatibilityModules'
  > {
  getUserAgent(): string;
  cookies: CookieCapabilityBindings;
}
/** Shared module surface for the pinned RN/Hermes host; native capabilities are injected. */
export function createReactNativeModules(bindings: ModuleBindings) {
  const { getUserAgent, cookies, fetch: fetchDelegate } = bindings;
  const compatibility = createCompatibilityModules(
    { Buffer, NodeCrypto: { createCipheriv, createDecipheriv } },
    fetchDelegate,
    { getUserAgent, isLNReader: bindings.isLNReader },
  );
  const packages: Record<string, unknown> = {
    htmlparser2: { Parser },
    cheerio: { load },
    dayjs: dayjs,
    urlencode: { encode, decode },
    '@libs/novelStatus': { NovelStatus },
    ...compatibility,
    '@libs/filterInputs': { FilterTypes },
    '@libs/defaultCover': { defaultCover },
    '@libs/aes': { gcm: compatibility['@nekori/aes'].gcm },
  };

  const nekoriPackages: Record<string, unknown> = {
    'node-html-markdown': {
      NodeHtmlMarkdown,
      PostProcessResult,
      TranslatorCollection,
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
  };

  return { ...packages, ...nekoriPackages };
}
