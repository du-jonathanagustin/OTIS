import { useState } from "react";

const params = new URLSearchParams(location.search);
export const useSession = () => ({ session: { authMode: params.get("mode") } });
export const sessionFetch = window.fetch.bind(window);
export const readJson = (response: Response) => response.json();
// The shared UI module also imports a badge unused by the export dialog.
export function StatusBadge(): never {
  throw Error("Unexpected badge");
}

const messageKey = "fictional@r1";
const base = { messageKey, commandIds: ["tern"], kind: "point", title: "Inspection" };
export function useSource() {
  const [failed, setFailed] = useState(params.has("retry"));
  return {
    isError: failed,
    error: new Error("Synthetic outage"),
    refetch: () => setFailed(false),
    data: {
      messages: [{ sourceMessageId: messageKey, subject: "Fictional roster" }],
      meta: {
        windowLimited: params.has("retry"),
        timelineItems: [
          { ...base, factId: "a", at: "2026-11-05T23:45:00Z" },
          {
            ...base,
            factId: "b",
            title: "Briefing",
            kind: "interval",
            start: "2026-11-06T00:00:00Z",
            end: "2026-11-06T01:20:00Z",
          },
          { ...base, commandIds: ["finch"], factId: "c", at: "2026-11-05T09:00:00Z" },
        ],
        reviewItems: [{ ...base, factId: "d", kind: "unresolved" }],
      },
    },
  };
}

export const sourceScopeKey = () => "fictional";
export const useSettings = () => ({ deskNetwork: params.get("desk") });
export function settingsRequest(): never {
  throw Error("Unexpected settings write");
}
export async function contractRequest(operation: string, body: unknown) {
  const [method, path] = operation.split(" ");
  const response = await fetch(path, { method, body: JSON.stringify(body) });
  const data = await response.json();
  if (data.error) throw Error(data.error);
  return data;
}
export class SourceError extends Error {}

export const useAccountSettings = () => ({ defaultCalendarView: "day" });
export const useDebounced = (value: string) => value;

export const usePermission = () => false;
export const isStationAssignment = () => false;
