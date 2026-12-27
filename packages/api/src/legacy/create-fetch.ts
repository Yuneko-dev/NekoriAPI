import { parse as parseProto } from 'protobufjs';

interface ProtoRequestInit {
  // merged .proto file
  proto: string;
  requestType: string;
  requestData?: Record<string, unknown>;
  responseType: string;
}

export function createFetchHelpers(fetchApi: typeof fetch) {
  const fetchText = async (
    url: string,
    init?: RequestInit,
    encoding?: string,
  ): Promise<string> => {
    try {
      const res = await fetchApi(url, init);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Hermes TextDecoder does not cover legacy charsets such as Lewen's GBK.
      if (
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
      console.error(`fetchText failed for ${url}:`, e);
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
    init?: RequestInit,
  ) => {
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

    const headers = new Headers(init?.headers);
    if (!headers.has('Content-Type'))
      headers.set('Content-Type', 'application/grpc-web+proto');
    const response = await fetchApi(url, {
      method: 'POST',
      ...init,
      headers,
      body: frame,
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const view = new DataView(bytes.buffer);
    let offset = 0;
    while (offset + 5 <= bytes.length) {
      const flags = bytes[offset];
      const length = view.getUint32(offset + 1);
      offset += 5;
      if (offset + length > bytes.length) {
        throw new Error('Truncated gRPC-web response frame');
      }
      if ((flags & 0x80) === 0) {
        if ((flags & 0x01) !== 0) {
          throw new Error('Compressed gRPC-web frames are not supported');
        }
        const responseType = root.lookupType(config.responseType);
        return responseType.decode(bytes.subarray(offset, offset + length));
      }
      offset += length;
    }
    throw new Error('gRPC-web response contained no data frame');
  };

  return { fetchApi, fetchText, fetchProto };
}
