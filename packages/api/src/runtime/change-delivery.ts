import type { DeliveryReport } from './types';

type Task = {
  run: () => Promise<void>;
  closed: () => void;
  release: () => void;
};
/** Bounded delivery only; acknowledged writes never wait for their own observers. */
export class ChangeDelivery {
  private used = 0;
  private running = false;
  private closed = false;
  private readonly tasks: Task[] = [];
  constructor(private readonly batches = 32, private readonly depthLimit = 16) {
    if (
      !Number.isSafeInteger(batches) ||
      batches < 1 ||
      !Number.isSafeInteger(depthLimit) ||
      depthLimit < 0
    )
      throw new Error('Invalid delivery limits');
  }
  reserve(depth: number, closedFinalizer = false) {
    if (this.closed && !closedFinalizer)
      throw new Error('Source delivery owner is closed');
    if (depth > this.depthLimit || this.used >= this.batches)
      throw new Error('Change delivery capacity exceeded');
    this.used++;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        this.used--;
      }
    };
    return {
      release,
      enqueue: (run: () => Promise<void>, closed: () => void) => {
        if (this.closed) {
          release();
          closed();
          return;
        }
        this.tasks.push({ run, closed, release });
        if (!this.running) {
          this.running = true;
          void Promise.resolve().then(() => this.drain());
        }
      },
    };
  }
  private async drain() {
    try {
      while (this.tasks.length) {
        const task = this.tasks.shift()!;
        try {
          if (this.closed) task.closed();
          else await task.run();
        } catch {
          task.closed();
        } finally {
          task.release();
        }
      }
    } finally {
      this.running = false;
    }
  }
  close() {
    this.closed = true;
  }
}

export function reportDelivery(
  sink: ((report: DeliveryReport) => void) | undefined,
  report: DeliveryReport,
  warn?: (message: string) => void,
) {
  try {
    if (sink) sink(Object.freeze(report));
    else if (report.failed)
      (warn ?? console.warn)('Plugin change observer failed');
  } catch {
    try {
      (warn ?? console.warn)('Plugin delivery report sink failed');
    } catch {
      /* No authored failure data is exposed through a failing diagnostic sink. */
    }
  }
}
