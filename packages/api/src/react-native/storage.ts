import {
  createStorageJournal,
  type StorageHost,
} from '../runtime/storage-journal';
import type { StorageBindings } from '../runtime/types';

export type { StorageHost, StorageMutation } from '../runtime/storage-journal';

/** Native editor.commit acknowledgement feeds the same portable journal used by the default host. */
export function createStorageBindings(host: StorageHost): StorageBindings {
  return createStorageJournal(host);
}
