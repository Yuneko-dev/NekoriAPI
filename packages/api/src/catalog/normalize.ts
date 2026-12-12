import { record } from '../schema/assertions';
import { plainJson } from './json';
import type { CatalogEnvelope } from './types';
import { catalogEntry } from './validation';
export { normalizeCatalogMetadata } from './metadata';

/** Normalize repository JSON without evaluating any bundle or resolving source paths. */
export function normalizeCatalog(args: unknown): CatalogEnvelope {
  const input = plainJson(args);
  record(input, 'Catalog arguments');
  let entries = plainJson(input.entries);
  let canonical = false;
  if (!Array.isArray(entries)) {
    record(entries, 'Catalog envelope');
    if (entries.schemaVersion !== 1)
      throw new Error('Unsupported catalog schemaVersion');
    canonical = true;
    entries = entries.items;
  }
  if (!Array.isArray(entries))
    throw new Error('Catalog entries must be an array');
  if (input.allowEmpty !== undefined && typeof input.allowEmpty !== 'boolean')
    throw new Error('allowEmpty must be a boolean');
  if (entries.length === 0 && input.allowEmpty === false)
    throw new Error('Catalog does not contain any plugins');
  return {
    schemaVersion: 1,
    items: entries.map((entry, index) => {
      try {
        return catalogEntry(entry, canonical);
      } catch (error) {
        throw new Error(
          `Plugin entry ${index}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }),
  };
}
