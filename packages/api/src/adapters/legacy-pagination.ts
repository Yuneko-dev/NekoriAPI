import {
  assertPageNumber,
  type Page,
  validateWorkPage,
  type Work,
} from '../sdk';
import { legacyWork } from './legacy-content';

/** Prefetch only historical short pages. Cache identity includes operation and exact payload. */
export class LegacyPagination {
  private readonly cache = new Map<
    string,
    { expires: number; items: Work[] }
  >();
  constructor(private readonly probeShortPages = true) {}

  async page(
    handler: string,
    payload: unknown,
    page: number,
    request: (page: number) => Promise<any[]>,
    context = 'background',
  ): Promise<Page<Work>> {
    assertPageNumber(page);
    const key = (number: number) =>
      JSON.stringify([context, handler, payload, number]);
    const read = async (number: number) => {
      const cached = this.cache.get(key(number));
      this.cache.delete(key(number));
      if (cached && cached.expires > Date.now()) return cached.items;
      const result = await request(number);
      if (!Array.isArray(result))
        throw new Error('Legacy browse requires a works array');
      const items = result
        .filter(
          value =>
            value &&
            typeof value.path === 'string' &&
            value.path.trim() &&
            typeof value.name === 'string' &&
            value.name.trim(),
        )
        .map(legacyWork);
      if (result.length && !items.length)
        throw new Error('Legacy browse returned no usable works');
      validateWorkPage(number, { items, hasNextPage: false });
      return items;
    };
    const items = await read(page);
    if (!items.length) return { items, hasNextPage: false };
    if (!this.probeShortPages || items.length >= 20)
      return { items, hasNextPage: true };
    try {
      const next = await read(page + 1);
      this.cache.set(key(page + 1), {
        items: next,
        expires: Date.now() + 60_000,
      });
      while (this.cache.size > 5)
        this.cache.delete(this.cache.keys().next().value!);
      return { items, hasNextPage: next.length > 0 };
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' ||
          error.name === 'TimeoutError' ||
          /cancel/i.test(error.name))
      )
        throw error;
      return { items, hasNextPage: true };
    }
  }
}
