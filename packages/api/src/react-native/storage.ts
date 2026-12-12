import {
  createStorageJournal,
  type StorageHost,
} from '../runtime/storage-journal';

export type { StorageHost, StorageMutation } from '../runtime/storage-journal';

/** Native editor.commit acknowledgement feeds the same portable journal used by the default host. */
export function createStorageBindings(host: StorageHost) {
  return createStorageJournal(host);
}
