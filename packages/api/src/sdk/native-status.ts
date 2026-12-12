import { WorkStatus } from './enums';
export const NativeStatusMapping: Readonly<
  Record<WorkStatus, { native: number; exact: boolean }>
> = Object.freeze({
  [WorkStatus.Unknown]: { native: 0, exact: true },
  [WorkStatus.Ongoing]: { native: 1, exact: true },
  [WorkStatus.Completed]: { native: 2, exact: true },
  [WorkStatus.Licensed]: { native: 3, exact: true },
  [WorkStatus.PublishingFinished]: { native: 4, exact: true },
  [WorkStatus.Cancelled]: { native: 5, exact: true },
  [WorkStatus.OnHiatus]: { native: 6, exact: true },
  [WorkStatus.Stub]: { native: 0, exact: false },
  [WorkStatus.Inactive]: { native: 0, exact: false },
});
