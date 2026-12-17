import { expect, spyOn, test } from "bun:test";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders, testSession } from "../test-utils/render";
import { SessionContext, useSession } from "./session";
import { useSource } from "./source-data";
import { usePlanning } from "./personnel-planning-data";
import { useWatchContext } from "./watch-context";
import { useWatchCatchup } from "./watch-catchup";
import { notificationRequest, useNotifications } from "./notification-data";
import { MessageSummary } from "./message-summary";

// Inspect the policy installed on the real query without waiting for long timers.
function interval(client: QueryClient, ...prefix: unknown[]) {
  const query = client.getQueryCache().find({ queryKey: prefix, exact: false });
  if (!query) throw new Error("Missing query " + JSON.stringify(prefix));
  const { refetchInterval } = query.options as {
    refetchInterval?: number | false | ((entry: typeof query) => number | false);
  };
  return typeof refetchInterval === "function" ? refetchInterval(query) : refetchInterval;
}
function Sources() {
  useSource("timeline", { dataset: "canonical" }, false);
  useSource("list", { dataset: "canonical" }, false);
  usePlanning(false);
  useWatchContext(false, false);
  useWatchContext(true, false);
  return null;
}
function CalendarSettings({ seconds }: { seconds: 0 | 60 }) {
  const session = useSession();
  return (
    <SessionContext.Provider
      value={{
        ...session,
        session: {
          ...testSession,
          settings: { ...testSession.settings, calendarRefreshSeconds: seconds },
        },
      }}
    >
      <Sources />
    </SessionContext.Provider>
  );
}
test("calendar refresh applies to timeline and planning independently of list and context", () => {
  const client = new QueryClient();
  const tree = (seconds: 0 | 60) => (
    <QueryClientProvider client={client}>
      <CalendarSettings seconds={seconds} />
    </QueryClientProvider>
  );
  const view = renderWithProviders(tree(0));
  try {
    for (const seconds of [0, 60] as const) {
      view.rerender(tree(seconds));
      const expected = seconds === 0 ? false : 60000;
      expect(interval(client, "parse-command-source", "timeline")).toBe(expected);
      expect(interval(client, "pb4t")).toBe(expected);
      expect(interval(client, "parse-command-source", "list")).toBe(30000);
    }
    const contexts = client.getQueryCache().findAll({ queryKey: ["watchdesk-context"] });
    expect(contexts).toHaveLength(2);
    for (const { queryKey } of contexts)
      expect(interval(client, ...queryKey)).toBe(queryKey[2] ? false : 30000);
  } finally {
    view.unmount();
    client.clear();
  }
});
function Feed() {
  useNotifications("reader");
  return <MessageSummary source="example" />;
}
test("summary and notification polling slow down once work completes", async () => {
  const client = new QueryClient();
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).includes("notifications")
      ? Response.json({ catchingUp: true })
      : Response.json({ status: "pending" })
  );
  const view = renderWithProviders(
    <QueryClientProvider client={client}>
      <Feed />
    </QueryClientProvider>
  );
  try {
    await waitFor(() => expect(interval(client, "notifications")).toBe(1000));
    await waitFor(() => expect(interval(client, "reader-summary")).toBe(2500));
    act(() => {
      client.setQueriesData(
        { queryKey: ["notifications"] },
        { pages: [{ catchingUp: false }], pageParams: [null] }
      );
      client.setQueriesData({ queryKey: ["reader-summary"] }, { status: "disabled" });
    });
    expect(interval(client, "notifications")).toBe(30000);
    expect(interval(client, "reader-summary")).toBe(false);
  } finally {
    view.unmount();
    client.clear();
    fetch.mockRestore();
  }
});
test("denied feeds discard only members from the rejected scope", async () => {
  const client = new QueryClient();
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({}, { status: 403 })
  );
  function Denied() {
    useNotifications("reader");
    return null;
  }
  const view = renderWithProviders(
    <QueryClientProvider client={client}>
      <Denied />
    </QueryClientProvider>
  );
  try {
    const list = client.getQueryCache().find({ queryKey: ["notifications"], exact: false })!;
    const members = ["notifications", "reader", "members", 7, ...list.queryKey.slice(3)];
    const other = [...members, "another-network"];
    client.setQueryData(members, "old");
    client.setQueryData(other, "retained");
    await waitFor(() => expect(list.state.status).toBe("error"));
    expect(client.getQueryData(members)).toBeUndefined();
    expect(client.getQueryData(other)).toBe("retained");
  } finally {
    view.unmount();
    client.clear();
    fetch.mockRestore();
  }
});
test("focus advances only the live watch clock", () => {
  const start = Date.parse("2026-12-01T00:00:00Z");
  const now = spyOn(Date, "now").mockReturnValue(start);
  function Watch({ enabled }: { enabled: boolean }) {
    const model = useWatchCatchup({ rawSince: null, filters: {}, enabled });
    return <output>{model.now}</output>;
  }
  const view = renderWithProviders(
    <>
      <Watch enabled />
      <Watch enabled={false} />
    </>
  );
  try {
    now.mockReturnValue(start + 60000);
    fireEvent(window, new Event("focus"));
    expect(view.getAllByRole("status").map((node) => node.textContent)).toEqual([
      String(start + 60000),
      String(start),
    ]);
  } finally {
    view.unmount();
    now.mockRestore();
  }
});

test("member denial withholds the server error just like a denied feed", async () => {
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ message: "Restricted details" }, { status: 403 })
  );
  try {
    for (const operation of ["list", "members"]) {
      await expect(notificationRequest(operation, {})).rejects.toMatchObject({ message: "" });
    }
  } finally {
    fetch.mockRestore();
  }
});
