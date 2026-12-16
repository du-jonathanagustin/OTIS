import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AccountRequestError, useSession } from "./session";
import { sessionFetch } from "./session-access";

export interface ResponsibilityProfile {
  id: string;
  name: string;
  kind: "department" | "watch_role";
  messageTypes: string[];
}
export interface ResponsibilityCatalog {
  items: ResponsibilityProfile[];
  messageTypes: string[];
  messageTypesLimited?: boolean;
  observedTypesAvailable?: boolean;
}
export const responsibilityQueryKey = ["briefing-responsibilities"] as const;
function stringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "")
  );
}
function isResponsibility(value: unknown): value is ResponsibilityProfile {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    item.id !== "" &&
    typeof item.name === "string" &&
    item.name.trim() !== "" &&
    (item.kind === "department" || item.kind === "watch_role") &&
    stringList(item.messageTypes)
  );
}
export class CatalogDenied extends Error {}

export async function readResponsibilities(signal?: AbortSignal): Promise<ResponsibilityCatalog> {
  const response = await sessionFetch("/api/v1/briefing/responsibilities", {
    signal,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
  });
  // Never wait for an error body or display a server-supplied denial message.
  if (response.status === 401 || response.status === 403) {
    throw new CatalogDenied("Access to profiles was denied.");
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error("The server returned an unexpected response. Please retry.");
  }
  // Preserve accountRequest's ordinary errors after handling access denial.
  if (!response.ok) {
    throw new AccountRequestError(
      value !== null &&
        typeof value === "object" &&
        "message" in value &&
        typeof value.message === "string"
        ? value.message
        : "The request could not be completed. Please retry.",
      response.status
    );
  }
  if (
    value === null ||
    typeof value !== "object" ||
    !("items" in value) ||
    !("messageTypes" in value) ||
    !Array.isArray(value.items) ||
    !value.items.every(isResponsibility) ||
    !stringList(value.messageTypes) ||
    new Set(value.items.map((item) => item.id)).size !== value.items.length
  ) {
    throw new Error("Department and watch profiles could not be loaded.");
  }
  const catalog = value as ResponsibilityCatalog;
  if (
    (catalog.messageTypesLimited !== undefined &&
      typeof catalog.messageTypesLimited !== "boolean") ||
    (catalog.observedTypesAvailable !== undefined &&
      typeof catalog.observedTypesAvailable !== "boolean")
  ) {
    throw new Error("Message category availability could not be verified.");
  }
  return catalog;
}
export function useResponsibilities(enabled = true) {
  const { session } = useSession();
  const client = useQueryClient();
  return useQuery({
    queryKey: [...responsibilityQueryKey, session?.user?.id],
    queryFn: async ({ signal, queryKey }) => {
      try {
        return await readResponsibilities(signal);
      } catch (error) {
        if (!signal.aborted && error instanceof CatalogDenied) {
          // Replace the shared snapshot without modifying saved selection IDs.
          client.setQueryData<ResponsibilityCatalog | null>(queryKey, null, { updatedAt: 0 });
        }
        throw error;
      }
    },
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}
