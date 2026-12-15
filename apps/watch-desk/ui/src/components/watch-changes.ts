import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSession } from "./session";
import { sourceScopeKey, isSourceObject } from "./source-data";
import { contractRequest } from "./contract-request";
import type {
  BriefingReview,
  BriefingReviewAll,
  BriefingChangesRequest,
} from "../contracts.generated";
import { useWatchSession } from "./watch-session";

export interface AddedEvent {
  key?: string;
  factId?: string;
  title?: string | null;
  at?: string;
  start?: string;
  end?: string;
  commandIds?: string[];
  /** "recurring" for a standalone recurrence rule with no single time. */
  kind?: string;
  recurring?: boolean;
  recurrence?: boolean | { rule?: string; description?: string };
}
export type ChangeWatermark = number;

export interface WatchChange {
  id: string;
  messageKey: string | null;
  receiptId: string | null;
  sequence: number | null;
  title: string;
  commandIds: string[];
  /** Source issue time (message DTG): when the originator sent it. */
  issuedAt: string | null;
  /** First receipt by this desk; custody metadata, not send time. */
  recordedAt: string | null;
  basis: "source_issue_time" | "issue_time_unavailable";
  sender?: string;
  /** Absent means the server does not expose per-person review state. */
  reviewedAt?: string | null;
  addedEvents?: AddedEvent[];
  eventsLimited?: boolean;
}
export interface ChangePage {
  items: WatchChange[];
  unknownTime: WatchChange[];
  unknownHiddenCount: number;
  unknownLimited: boolean;
  returnedNewCount: number;
  hiddenCount: number;
  hiddenShipIds: string[];
  nextBefore: number | null;
  watermark: ChangeWatermark;
  since: string;
  sinceClamped?: boolean;
  basis?: "explicit" | "last_seen" | "turnover" | "default_24h";
  until: string;
  availability: {
    newRecords: string;
    amended: string;
    cancelled: string;
    reviewTransitions: string;
  };
  scope: string;
}
export type ChangeRequest = Pick<BriefingChangesRequest, "since" | "before" | "watermark"> &
  Required<Pick<BriefingChangesRequest, "until" | "filters">>;
export async function readChanges(
  request: ChangeRequest,
  signal?: AbortSignal,
): Promise<ChangePage> {
  const payload = await contractRequest("POST /api/v1/changes/list", request, { signal });
  const result = payload as unknown as ChangePage;
  if (
    !Array.isArray(result.items) ||
    !Array.isArray(result.unknownTime) ||
    !isSourceObject(result.availability) ||
    ![
      result.returnedNewCount,
      result.hiddenCount,
      result.unknownHiddenCount,
      result.watermark,
    ].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    result.items.length + result.hiddenCount !== result.returnedNewCount ||
    !(
      result.nextBefore === null ||
      (Number.isSafeInteger(result.nextBefore) && result.nextBefore > 0)
    ) ||
    result.items.some(
      (row) =>
        row.issuedAt === null || row.issuedAt === "" || !Number.isFinite(Date.parse(row.issuedAt)),
    )
  ) {
    throw new Error("Turnover response is invalid");
  }
  for (const row of [...result.items, ...result.unknownTime]) {
    if (
      (row.reviewedAt !== undefined &&
        row.reviewedAt !== null &&
        (typeof row.reviewedAt !== "string" || !Number.isFinite(Date.parse(row.reviewedAt)))) ||
      (row.addedEvents !== undefined &&
        (!Array.isArray(row.addedEvents) ||
          row.addedEvents.length > 20 ||
          row.addedEvents.some(
            (event) =>
              !event ||
              (event.title !== undefined &&
                event.title !== null &&
                typeof event.title !== "string"),
          )))
    ) {
      throw new Error("Turnover response is invalid");
    }
  }
  return result;
}
export function useChanges(request: ChangeRequest, enabled: boolean) {
  const { session } = useSession();
  const watch = useWatchSession();
  return useInfiniteQuery({
    queryKey: [
      "watchdesk-changes",
      watch?.scope ?? "legacy",
      watch?.since ?? null,
      request,
      session?.user?.id ?? "anonymous",
      sourceScopeKey(session),
    ],
    initialPageParam: null as { before: number; watermark: number } | null,
    queryFn: ({ pageParam, signal }) => readChanges({ ...request, ...(pageParam ?? {}) }, signal),
    getNextPageParam: (last) =>
      last.nextBefore === null ? undefined : { before: last.nextBefore, watermark: last.watermark },
    enabled,
    retry: false,
    staleTime: 15_000,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useReviewChanges() {
  const client = useQueryClient();
  const session = useWatchSession();
  return useMutation({
    // review-all must echo the list response window and filters so it marks exactly what was shown.
    mutationFn: async (request: BriefingReview | BriefingReviewAll) => {
      if (
        "messageKeys" in request &&
        (!request.messageKeys.length || request.messageKeys.length > 200)
      )
        throw new Error("Choose up to 200 messages.");
      return "watermark" in request
        ? contractRequest("POST /api/v1/changes/review-all", request)
        : contractRequest("POST /api/v1/changes/review", request);
    },
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["watchdesk-changes", session?.scope ?? "legacy"] }),
  });
}
