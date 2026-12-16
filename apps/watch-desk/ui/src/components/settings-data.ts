import { createContext, useContext } from "react";
import type { DeskNetwork } from "./xnet-data";
import { hashKey, type QueryFunctionContext } from "@tanstack/react-query";
import { useSession } from "./session";
import { readJson, sourceScopeKey } from "./source-data";
import { sessionFetch } from "./session-access";
export interface CommandSettings {
  version: number;
  shipName: string;
  unitName: string;
  commandIds: string[];
  outgoingCommand: string;
  actionAuthority: string;
  defaultTimezone: string;
  ai: { endpoint: string; model: string; secretRef: string } | null;
  /** UTC watch turnovers, e.g. "0400Z", ascending. */
  turnoverUtc: string[];
  /** Ships shown by default ("unit:<id>" or "unassigned:"); empty shows every ship. */
  defaultShips: string[];
  operationName: string;
  groupCommand: string;
}
/** Own ship is the first calendar command. */
export function ownShip(settings?: CommandSettings): string | undefined {
  return settings?.commandIds[0];
}
export interface SettingsReply {
  settings: CommandSettings;
  revision: string;
}
export async function settingsRequest<T>(
  operation: string,
  body: object = {},
  read?: QueryFunctionContext
): Promise<T> {
  const response = await sessionFetch(`/api/v1/settings/${operation}`, {
    signal: read?.signal,
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (read && (response.status === 401 || response.status === 403)) {
    // Revoke only this read. Do not let a later outage reveal its old rows.
    if (!read.signal.aborted) {
      read.client.setQueryData(read.queryKey, null, { updatedAt: 0 });
    }
    throw new Error("Settings access denied.");
  }
  return (await readJson(response)) as unknown as T;
}
export const SettingsContext = createContext<{
  shared?: SettingsReply;
  timezone: string;
  deskNetwork?: DeskNetwork;
}>({
  timezone: "UTC",
});
export function useSettings() {
  return useContext(SettingsContext);
}

export function useSettingsReadScope() {
  const { session } = useSession();
  const { deskNetwork } = useSettings();
  return hashKey([
    session?.user?.id,
    session?.login?.startedAt,
    session?.user?.role,
    session?.permissions,
    sourceScopeKey(session),
    deskNetwork,
  ]);
}
