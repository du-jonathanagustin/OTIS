import { useState } from "react";
import { AccountRequestError } from "../../src/components/session";
import { sessionFetch as request } from "../../src/components/session-access";

export { AccountRequestError, accountRequest } from "../../src/components/session";

const params = new URLSearchParams(location.search);
export const useSession = () => ({ session: { authMode: params.get("mode") } });
// Keep the real contract builder, request options and account decoder. The
// Playwright-only base predates the immediate Xnet denial check.
export async function sessionFetch(input: RequestInfo | URL, init?: RequestInit) {
  const response = await request(input, init);
  if (
    (input === "/api/v1/xnet/list" || input === "/api/v1/xnet/message") &&
    (response.status === 401 || response.status === 403)
  ) {
    throw new AccountRequestError("Notice access denied.", response.status);
  }
  // Only the synthetic acknowledgement retry uses a 200 error envelope.
  if (input === "/api/v1/xnet/acknowledge" && response.ok) {
    const data = await response.clone().json();
    if (data?.error) throw new Error(data.error);
  }
  return response;
}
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
export class SourceError extends Error {}

export const useAccountSettings = () => ({ defaultCalendarView: "day" });
export const useDebounced = (value: string) => value;

export const usePermission = () => false;
export const isStationAssignment = () => false;
