import { useSettings } from "./settings-data";
import { sessionFetch } from "./session-access";
import { useLayoutEffect } from "react";
import { hashKey, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { readJson, sourceScopeKey } from "./source-data";

import { useSession } from "./session";

export interface DeskNotification {
  id: number;
  version: number;
  kind: "traffic" | "failed" | "recovered";
  context: string;
  messageKey: string;
  at: string;
  detail: string;
  resolvedAt: string | null;
  count: number;
  unread: boolean;
}
export interface NotificationMember {
  messageKey: string;
  subject: string;
  context: string;
  at: string;
  version: number;
}
export interface NotificationPage {
  items: DeskNotification[];
  unread: number;
  watermark: number;
  nextBefore: number | null;
  catchingUp: boolean;
}
interface MemberPage {
  items: NotificationMember[];
  nextBefore: number | null;
}
export async function notificationRequest<T>(
  operation: string,
  body: object,
  signal?: AbortSignal
) {
  const response = await sessionFetch(`/api/v1/notifications/${operation}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (
    (operation === "list" || operation === "members") &&
    (response.status === 401 || response.status === 403)
  ) {
    throw new FeedDenied();
  }
  return (await readJson(response)) as unknown as T;
}
class FeedDenied extends Error {}

export function useNotifications(identity: string, onDenied?: () => void) {
  const { session } = useSession();
  const { deskNetwork } = useSettings();
  const client = useQueryClient();
  const scope = [
    session?.user?.id ?? "anonymous",
    sourceScopeKey(session),
    ...(deskNetwork ? [deskNetwork] : []),
  ];
  const queryKey = ["notifications", identity, "list", ...scope];
  const feedHash = hashKey(queryKey);
  // A shared fetch has only one query function. Every mounted panel must
  // discard its own selection, even if recovery precedes the next render.
  useLayoutEffect(() => {
    if (!onDenied) {
      return;
    }
    return client.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.query.queryHash === feedHash &&
        event.action.type === "error" &&
        event.action.error instanceof FeedDenied
      ) {
        onDenied();
      }
    });
  }, [client, feedHash, onDenied]);
  return useInfiniteQuery({
    queryKey,
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam, signal }) => {
      try {
        return await notificationRequest<NotificationPage>("list", { before: pageParam }, signal);
      } catch (error) {
        if (!signal.aborted && error instanceof FeedDenied) {
          // The same group ID may return after recovery. Retire its old
          // members and in-flight requests only in this denied scope.
          client.removeQueries({
            queryKey: ["notifications", identity, "members"],
            predicate: (query) => hashKey(query.queryKey.slice(4)) === hashKey(scope),
          });
        }
        throw error;
      }
    },
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    staleTime: 10_000,
    gcTime: 60_000,
    retry: false,
    refetchInterval: (query) => (query.state.data?.pages[0]?.catchingUp === true ? 1000 : 30_000),
    refetchIntervalInBackground: false,
  });
}
export function useNotificationMembers(identity: string, id?: number) {
  const { session } = useSession();
  const { deskNetwork } = useSettings();
  return useInfiniteQuery({
    queryKey: [
      "notifications",
      identity,
      "members",
      id,
      session?.user?.id ?? "anonymous",
      sourceScopeKey(session),
      ...(deskNetwork ? [deskNetwork] : []),
    ],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) =>
      notificationRequest<MemberPage>("members", { id, before: pageParam }, signal),
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: id !== undefined,
    staleTime: 10_000,
    gcTime: 60_000,
    retry: false,
  });
}
export function useReadNotification(identity: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (selection: { id: number; version: number } | { through: number }) =>
      notificationRequest("read", selection),
    onSuccess: () => client.invalidateQueries({ queryKey: ["notifications", identity] }),
  });
}
export function notificationTitle(item: DeskNotification): string {
  if (item.kind === "failed") {
    return "Message ingestion failed";
  }
  if (item.kind === "recovered") {
    return "Message ingestion recovered";
  }
  return item.count === 1 ? "New message received" : `${item.count} new messages received`;
}
export function notificationTime(value: string, zone = "UTC"): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "Time unavailable";
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")} ${get("month").toUpperCase()} ${get("year")} ${get("hour")}${get("minute")}${zone === "UTC" ? "Z" : ` ${zone}`}`;
}

export function notificationItems(pages: NotificationPage[] = []): DeskNotification[] {
  const result = new Map<number, DeskNotification>();
  for (const page of pages) {
    for (const item of page.items) {
      const previous = result.get(item.id);
      if (previous === undefined || item.version > previous.version) {
        result.set(item.id, item);
      }
    }
  }
  return [...result.values()].sort((a, b) => b.version - a.version);
}
