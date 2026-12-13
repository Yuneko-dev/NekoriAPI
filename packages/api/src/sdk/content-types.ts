import {
  ChapterLayout,
  ChapterState,
  ContentType,
  HomepageType,
  WorkStatus,
} from './enums';
import type { Path } from './input-types';
// All paginated requests use independent, 1-based page numbers. No continuation state.
export interface Page<T> {
  readonly items: readonly T[];
  readonly hasNextPage: boolean; // Next = requested page + 1; false stops without a probe.
  readonly totalPages?: number; // Exact positive safe integer when known; never an estimate.
}
export type NonEmpty<T> = readonly [T, ...T[]];
export type HomepageAction =
  | { readonly type: HomepageType.Popular | HomepageType.Latest }
  | { readonly type: HomepageType.Custom; readonly value: string };
export type HomepageEntry =
  | { readonly type: HomepageType.Popular | HomepageType.Latest }
  | {
      readonly type: HomepageType.Custom;
      readonly title: string;
      readonly value: string;
    };

export interface Work {
  readonly path: Path;
  readonly title: string;
  readonly cover?: string;
  readonly contentType?: ContentType;
}
export interface WorkMetadata extends Work {
  /** Source banner URL. Null explicitly clears an earlier banner. */
  readonly banner?: string | null;
  readonly alternativeNames?: readonly string[]; // Never delimiter-split these entries.
  readonly summary?: string;
  readonly authors?: readonly string[];
  readonly artists?: readonly string[];
  readonly genres?: readonly string[];
  readonly status?: WorkStatus;
  /** Display-only text for a source-specific status; requires WorkStatus.Unknown. */
  readonly statusLabel?: string;
  readonly ratingOutOfFive?: number; // Native rating persistence/display is still TODO.
}
export interface Chapter {
  /** Width / height for cover; defaults to 1 and hosts display it within 0.5..2. */
  readonly coverAspectRatio?: number;
  readonly path: Path;
  readonly title: string;
  readonly cover?: string;
  readonly contentType?: ContentType; // Hint; loaded content takes precedence.
  readonly number?: number;
  /** RFC3339 profile: 0001..9999, exact .SSS, Z or known numeric timezone. */
  readonly releasedAt?: string;
  /** Display-only text when the source has no known instant; never used for sorting. */
  readonly releaseLabel?: string;
  readonly scanlators?: readonly string[];
  readonly page?: string; // VOLUME LABEL only. App groups the complete chapter list.
}
export type Details = WorkMetadata &
  (
    | {
        readonly layout: ChapterLayout.Flat | ChapterLayout.Volume;
        readonly chapters: readonly Chapter[]; // COMPLETE, oldest -> newest.
        readonly totalPages?: never;
      }
    | {
        readonly layout: ChapterLayout.Paged;
        readonly totalPages: number; // Positive safe integer, not a count of chapters.
        readonly chapters: readonly Chapter[]; // Source page 1, oldest -> newest.
      }
  );
export interface ChapterPage {
  readonly chapters: readonly Chapter[]; // Requested source page, oldest -> newest.
}
export interface ChapterPayload {
  readonly contentType?: ContentType;
  /** Exact HTTP(S) origin, NOT a grant. Null/omitted retains the default origin. */
  readonly origin?: string | null;
  readonly html?: string; // Same HTML contract for novel, mixed, image AND video.
  readonly noCache?: boolean;
  readonly noPrefetch?: boolean;
  /** TODO host capability: true new-document start; NOT customJS/append/late eval. */
  readonly injectDocumentStartJavaScript?: string;
}
export type ChapterResult = ChapterPayload &
  (
    | { readonly state: ChapterState.Ready; readonly message?: never }
    | {
        readonly state: ChapterState.Checkpoint;
        readonly message: string; // Required, nonblank, rendered as text if no HTML.
        readonly noCache: true;
        readonly noPrefetch: true;
      }
  );
// Effective type: response -> chapter hint -> work hint -> manifest default -> Novel.
// origin null/absent: retain the resolved chapter/work/site document-base fallback.
// Explicit origin differing from the resolved base: authorized origin root + absolute
// resources; NEVER concatenate the opaque path to fabricate a new document URL.
// Script-only ready content needs document-start support; it is not an offline artifact.
// HTML media keeps window.nekori.player + m3u8/mpd/video-file/iframe directives, including
// standard HLS settings and DASH { settings, protectionData }. No new media dialect.
