import { hashKey, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSettings } from "./settings-data";
import { AccountRequestError, useSession } from "./session";
import { sourceScopeKey } from "./source-data";
import { contractRequest } from "./contract-request";
import type { QueryFunctionContext } from "@tanstack/react-query";
import type { XnetNotice } from "../gen/contracts";
export type { XnetNotice, XnetStatus as XnetMessageNotice } from "../gen/contracts";
import { commandName, useCommands } from "./command-roster";

export type DeskNetwork = "LOW" | "HIGH" | "ALL";
export function useDeskNetwork() {
  return useSettings().deskNetwork;
}
export function useDeskScope() {
  const { session } = useSession();
  return [session?.user?.id ?? "anonymous", sourceScopeKey(session)];
}
// Both Xnet reads return only { items }. Replace the denied snapshot at its
// exact key before rethrowing so a later outage cannot reveal the old rows.
export async function readXnetItems<T>(
  { client, queryKey, signal }: QueryFunctionContext,
  request: (signal: AbortSignal) => Promise<{ items: T[] }>
) {
  try {
    return await request(signal);
  } catch (error) {
    if (
      !signal.aborted &&
      error instanceof AccountRequestError &&
      (error.status === 401 || error.status === 403)
    ) {
      client.setQueryData(queryKey, { items: [] }, { updatedAt: 0 });
    }
    throw error;
  }
}

export function useXnetNotices() {
  const desk = useDeskNetwork();
  const scope = useDeskScope();
  return useQuery({
    queryKey: ["xnet", desk, "list", ...scope],
    queryFn: (context) =>
      readXnetItems(context, (signal) => contractRequest("POST /api/v1/xnet/list", {}, { signal })),
    enabled: !!desk && desk !== "HIGH",
    staleTime: 5000,
    gcTime: 60_000,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}
export function useAcknowledgeXnet() {
  const client = useQueryClient();
  const desk = useDeskNetwork();
  const scope = useDeskScope();
  return useMutation({
    // Capture the originating scope before a station change can replace the observer options.
    onMutate: () => ({ desk, scopeHash: hashKey(scope) }),
    mutationFn: (notice: XnetNotice) =>
      contractRequest("POST /api/v1/xnet/acknowledge", {
        shipId: notice.payload.shipId,
        id: notice.id,
        version: notice.version,
      }),
    onSuccess: (_result, _notice, origin) => {
      return client.invalidateQueries({
        queryKey: ["xnet", origin.desk],
        predicate: (query) => hashKey(query.queryKey.slice(-2)) === origin.scopeHash,
      });
    },
  });
}
export function xnetTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "time unavailable";
  }
  return date.toISOString().slice(11, 16).replace(":", "") + "Z";
}
/** Roster display name for a ship ID when the app's command list knows it, else the raw ID. */
export function useShipName(): (shipId: string) => string {
  const roster = useCommands();
  const commands = roster.isError ? [] : (roster.data?.commands ?? []);
  return (shipId) => commandName(`unit:${shipId}`, commands);
}
export function xnetTitle(notice: XnetNotice, shipName: string = notice.payload.shipId): string {
  const { count, highestPrecedence, firstWaitingAt } = notice.payload;
  return `Traffic waiting on HIGH (fictional) for ${shipName} · ${count} ${count === 1 ? "message" : "messages"} · ${highestPrecedence} · since ${xnetTime(firstWaitingAt)}`;
}
