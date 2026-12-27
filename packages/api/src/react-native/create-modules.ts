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
import {
  type CookieCapabilityBindings,
  createCookiePolicyFacade,
} from '../runtime/cookie-policy';
import type { ModuleCapabilities } from '../runtime/types';
import {
  NodeHtmlMarkdown,
  PostProcessResult,
  TranslatorCollection,
} from './node-html-markdown/index';

export interface ModuleBindings
  extends Omit<ModuleCapabilities, 'createCookies' | 'fetch'> {
  getUserAgent(): string;
  cookies: CookieCapabilityBindings;
}
/** Shared module surface for the pinned RN/Hermes host; native capabilities are injected. */
export function createReactNativeModules(
  bindings: ModuleBindings,
): Record<string, unknown> {
  const { getUserAgent, cookies } = bindings;
  return {
    htmlparser2: { Parser },
    cheerio: { load },
    dayjs,
    urlencode: { encode, decode },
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
  };
}
