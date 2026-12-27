import { parse as parseProto } from 'protobufjs';

import type { CryptoBindings } from './noble-wrapper';

export type FetchInit = {
  headers?: Record<string, string> | Headers;
  method?: string;
  body?: FormData | string;
  [x: string]: string | Record<string, string> | undefined | FormData | Headers;
};

export interface ProtoRequestInit {
  // merged .proto file
  proto: string;
  requestType: string;
  requestData?: Record<string, unknown>;
  responseType: string;
}

export function createFetchHelpers(
  fetchDelegate: typeof fetch,
  native?: {
    getUserAgent(): string;
    isLNReader?: () => boolean;
    Buffer: CryptoBindings['Buffer'];
  },
) {
  const makeInit = (init?: FetchInit) => {
    // Electron's IPC transport applies its own headers.
    if (!native) return init;
    const defaultHeaders = {
      Connection: 'keep-alive',
      Accept: '*/*',
      'Accept-Language': '*',
      'Sec-Fetch-Mode': 'cors',
      'Accept-Encoding': 'gzip, deflate',
      'Cache-Control': 'max-age=0',
      'User-Agent': native.getUserAgent(),
    };
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        if (!init.headers.get('User-Agent') && defaultHeaders['User-Agent']) {
          init.headers.set('User-Agent', defaultHeaders['User-Agent']);
        }
      } else {
        init.headers = {
          ...defaultHeaders,
          ...init.headers,
        };
      }
    } else {
      init = {
        ...init,
        headers: defaultHeaders,
      };
    }
    return init;
  };

  const fetchApi = async (url: string, init?: FetchInit): Promise<Response> => {
    init = makeInit(init);
    return await fetchDelegate(url, init);
  };

  /**
   *
   * @param url
   * @param init
   * @param encoding link: https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder/encoding
   * @returns plain text
   */
  const fetchText = async (
    url: string,
    init?: FetchInit,
    encoding?: string,
  ): Promise<string> => {
    init = makeInit(init);
    try {
      const res = await fetchDelegate(url, init as RequestInit);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Hermes TextDecoder does not cover legacy charsets such as Lewen's GBK.
      if (
        native &&
        encoding &&
        !/^utf-?8$/i.test(encoding.trim()) &&
        typeof FileReader !== 'undefined'
      ) {
        const blob = await res.blob();
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reader.onabort = () =>
            reject(reader.error ?? new Error('Could not decode response'));
          reader.readAsText(blob, encoding);
        });
      }
      return new TextDecoder(encoding).decode(await res.arrayBuffer());
    } catch (e) {
      if (native) console.error(`fetchText failed for ${url}:`, e);
      return '';
    }
  };

  /**
   * Encodes and decodes the gRPC-web frame used by LNReader protobuf plugins through the
   * scoped host fetch. Trailer frames are ignored; the first uncompressed data frame wins.
   */
  const fetchProto = async (
    config: ProtoRequestInit,
    url: string,
    init?: FetchInit,
  ) => {
    // Electron IPC and LNReader use binary frames. Only Nekori on RN uses a base64 envelope.
    const binary = !native || native.isLNReader?.() === true;
    init = makeInit(init);
    const root = parseProto(config.proto).root;
    const requestType = root.lookupType(config.requestType);
    const requestData = config.requestData ?? {};
    const validationError = requestType.verify(requestData);
    if (validationError) {
      throw new Error(`Invalid ${config.requestType}: ${validationError}`);
    }

    const payload = requestType
      .encode(requestType.create(requestData))
      .finish();
    const frame = new Uint8Array(payload.length + 5);
    new DataView(frame.buffer).setUint32(1, payload.length);
    frame.set(payload, 5);

    // RN transports typed arrays as bytes. The string envelope is the older Nekori contract only.
    const headers = new Headers(init?.headers);
    // Android's network module requires a media type for a binary request.
    if (native && (!binary || !headers.has('Content-Type'))) {
      headers.set('Content-Type', 'application/grpc-web+proto');
    }
    let request: RequestInit;
    if (binary) {
      request = { method: 'POST', ...init, headers, body: frame };
    } else {
      headers.set('X-Binary-Base64', 'true');
      request = {
        ...init,
        method: 'POST',
        headers,
        body: native.Buffer.from(frame).toString('base64'),
      };
    }
    const response = await fetchDelegate(url, request);
    if (!binary && !response.ok) {
      throw new Error(`fetchProto failed: HTTP ${response.status}`);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    let offset = 0;
    while (offset + 5 <= bytes.length) {
      const flags = bytes[offset];
      const length =
        ((bytes[offset + 1] << 24) |
          (bytes[offset + 2] << 16) |
          (bytes[offset + 3] << 8) |
          bytes[offset + 4]) >>>
        0;
      offset += 5;
      if (offset + length > bytes.length) {
        throw new Error('Truncated gRPC-web response frame');
      }
      if ((flags & 0x80) === 0) {
        if ((flags & 0x01) !== 0) {
          throw new Error('Compressed gRPC-web frames are not supported');
        }
        const responseType = root.lookupType(config.responseType);
        const decoded = responseType.decode(
          bytes.subarray(offset, offset + length),
        );
        if (binary) return decoded;
        return responseType.toObject(decoded, {
          longs: String,
          enums: String,
          bytes: String,
          defaults: true,
        }) as Record<string, unknown>;
      }
      offset += length;
    }
    throw new Error('gRPC-web response contained no data frame');
  };

  return { fetchApi, fetchText, fetchProto };
}
