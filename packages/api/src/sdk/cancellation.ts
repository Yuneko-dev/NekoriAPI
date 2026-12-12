import { CancelReason } from './enums';
/** Safe classification/message only; arbitrary authored abort reasons are not copied. */
export class OperationCancelledError extends Error {
  readonly reason: CancelReason;

  constructor(reason: unknown = CancelReason.Cancelled) {
    let classification = CancelReason.Cancelled;
    try {
      const candidate =
        reason instanceof OperationCancelledError ? reason.reason : reason;
      if (
        candidate === CancelReason.Timeout ||
        candidate === CancelReason.ScopeClosed
      )
        classification = candidate;
    } catch {
      // Opaque reasons may be revoked proxies or expose throwing accessors.
    }
    super(
      classification === CancelReason.Timeout
        ? 'Operation timed out'
        : classification === CancelReason.ScopeClosed
        ? 'Operation scope is closed'
        : 'Operation cancelled',
    );
    this.reason = classification;
    this.name =
      classification === CancelReason.Timeout ? 'TimeoutError' : 'AbortError';
  }
}
