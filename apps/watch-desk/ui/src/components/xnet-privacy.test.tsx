import "../route-registry";
import { expect, spyOn, test } from "bun:test";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { sourceScopeKey } from "./source-data";
import { renderWithProviders, testSession } from "../test-utils/render";
import { SettingsContext } from "./settings-data";
import { SessionContext } from "./session";
import { Notifications } from "./notifications";
import { XnetBanner, XnetMessageStatus } from "./xnet-notices";

const at = "2026-11-05T14:12:00Z";
function notice(count: number) {
  return {
    id: String(count),
    version: 1,
    unread: true,
    sentAt: at,
    acknowledgedAt: null,
    clearedAt: null,
    payload: {
      shipId: "demo-meridian",
      count,
      highestPrecedence: "IMMEDIATE",
      firstWaitingAt: at,
      latestWaitingAt: at,
    },
  };
}
const old = {
  id: 1,
  version: 1,
  kind: "failed",
  context: "Old context",
  messageKey: "",
  at,
  detail: "Old reason",
  resolvedAt: null,
  count: 1,
  unread: false,
};
const other = { ...old, id: 2, version: 2, context: "Other row", detail: "", unread: true };
function page(items = [other, old], nextBefore: number | null = null) {
  return { items, nextBefore, watermark: 2, unread: 1, catchingUp: false };
}
function historyResponse(username: string) {
  return Response.json({
    items: [
      {
        shipId: "demo-meridian",
        sentAt: at,
        clearedAt: null,
        version: 1,
        acknowledgements: [{ username, at, version: 1 }],
      },
    ],
  });
}
const cases = [401, 403].flatMap((status) =>
  ["json", "plain", "empty"].map((format) => ({
    label: status + "-" + format,
    response: () =>
      format === "json"
        ? Response.json(
            {
              code: status === 401 ? "unauthenticated" : "permission_denied",
              message: "Synthetic denial",
            },
            { status }
          )
        : new Response(format === "plain" ? "Synthetic denial" : null, { status }),
  }))
);
const outages = [
  () => Response.json({ message: "Unavailable" }, { status: 503 }),
  () => new Response("Unavailable", { status: 503 }),
  () => {
    throw new TypeError("Offline");
  },
];
type Reply = (before?: number, signal?: AbortSignal | null) => Response | Promise<Response>;
async function mount(run: (panel: ReturnType<typeof setup>) => Promise<void>) {
  const view = setup();
  try {
    await waitFor(() => expect(view.count()).toBe("3"));
    view.click(".notification-bell");
    await run(view);
  } finally {
    view.cleanup();
  }
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["watchdesk-commands", testSession.user!.id, sourceScopeKey(testSession)], {
    commands: [],
    source: "test",
    version: "test",
    provenance: "test",
    assignmentEnabled: false,
  });
  const replies: Record<string, Reply> = {
    xnet: () => Response.json({ items: [notice(17), notice(18)] }),
    message: () => historyResponse("old-user"),
    notifications: () => Response.json(page()),
  };
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/notifications/read")) return replies.mark();
    if (url.endsWith("/xnet/opened")) return Response.json({ copied: true });
    if (url.endsWith("/xnet/message")) return replies.message(undefined, init?.signal);
    if (url.endsWith("/xnet/list")) return replies.xnet(undefined, init?.signal);
    if (url.endsWith("/notifications/list"))
      return replies.notifications(JSON.parse(String(init?.body)).before, init?.signal);
    throw new Error("Unexpected synthetic request");
  });
  function tree(session = testSession) {
    return (
      <SessionContext.Provider
        value={{
          session,
          refresh: async () => {},
          saveSettings: async () => {},
          logout: async () => {},
        }}
      >
        <QueryClientProvider client={client}>
          <SettingsContext.Provider value={{ timezone: "UTC", deskNetwork: "ALL" }}>
            <Notifications />
            <XnetBanner />
            <XnetMessageStatus messageKey="synthetic" networks={["HIGH"]} />
          </SettingsContext.Provider>
        </QueryClientProvider>
      </SessionContext.Provider>
    );
  }
  const view = renderWithProviders(tree());
  function refetch(key: string, reply: Reply) {
    replies[key] = reply;
    return client.refetchQueries({
      type: "active",
      predicate: ({ queryKey }) =>
        key === "notifications"
          ? queryKey[0] === key && queryKey[2] === "list"
          : queryKey[0] === "xnet" && queryKey[2] === (key === "message" ? "message" : "list"),
    });
  }
  const find = (selector: string) => view.container.querySelector(selector);
  const count = () => find(".notification-count")?.textContent;
  return {
    count,
    find,
    refetch,
    setMark(reply: Reply) {
      replies.mark = reply;
    },
    restoreDuringOutage() {
      for (const key of keys) replies[key] = outages[1];
      view.rerender(tree());
    },
    change(scope: string) {
      replies.notifications = () => Response.json(page([other, { ...old, detail: "New reason" }]));
      replies.xnet = () => Response.json({ items: [notice(29)] });
      replies.message = () => historyResponse("fresh-user");
      view.rerender(
        tree(
          scope === "user"
            ? { ...testSession, user: { ...testSession.user!, id: "different-user" } }
            : {
                ...testSession,
                settings: {
                  ...testSession.settings,
                  messageScope: {
                    allCommands: false,
                    commandIds: ["synthetic"],
                    includeUnassigned: false,
                  },
                },
              }
        )
      );
    },
    click: (selector: string) => fireEvent.click(find(selector)!),
    async refresh(key: string, reply: Reply) {
      await act(async () => {
        await refetch(key, reply);
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    },
    snapshot() {
      const rows = (area: string) => view.container.querySelectorAll(area + " .xnet-notice").length;
      const panel = find(".notification-panel")!;
      expect(panel.textContent).not.toContain("Synthetic denial");
      expect(panel.textContent).toContain("Other row");
      const n = count();
      expect(find(".notification-unread-total")?.textContent).toBe(n);
      expect(find(".notification-bell")?.getAttribute("aria-label")).toBe(
        "Notifications, " + n + " unread"
      );
      expect(find(".notification-anchor .sr-only")?.textContent).toBe(n + " unread notifications");
      return [
        n,
        rows(".notification-panel"),
        rows(".xnet-banner"),
        panel.textContent?.includes("17 messages"),
        !!find(".xnet-banner [role=alert]"),
      ];
    },
    cleanup() {
      view.unmount();
      client.clear();
      fetch.mockRestore();
    },
  };
}
for (const scenario of [...cases, { label: "outage", response: outages[0] }]) {
  test("Message acknowledgement through " + scenario.label, () =>
    mount(async (v) => {
      const status = () => v.find(".xnet-message-status")?.textContent ?? "";
      await waitFor(() => expect(status()).toContain("old-user"));
      const states = [];
      for (const reply of [scenario.response, ...outages]) {
        await v.refresh("message", reply);
        expect(status()).toContain("Traffic notice status unavailable");
        states.push(status().includes("old-user"));
        expect(v.count()).toBe("3");
      }
      await v.refresh("message", () => historyResponse("fresh-user"));
      console.log(
        "MESSAGE",
        scenario.label,
        JSON.stringify({ states, fresh: status().includes("fresh-user") })
      );
      expect(status()).toContain("fresh-user");
      expect(status()).not.toContain("old-user");
      expect(states).toEqual(Array(4).fill(scenario.label === "outage"));
    })
  );
  test("Xnet count, list and banner through " + scenario.label, () =>
    mount(async (v) => {
      expect(v.snapshot()).toEqual(["3", 2, 2, true, false]);
      const states = [];
      for (const reply of [scenario.response, ...outages]) {
        await v.refresh("xnet", reply);
        states.push(v.snapshot());
      }
      await v.refresh("xnet", () => Response.json({ items: [notice(29)] }));
      const fresh = v.snapshot();
      console.log("XNET", scenario.label, JSON.stringify({ states, fresh }));
      expect(fresh).toEqual(["2", 1, 1, false, false]);
      expect(v.find(".notification-panel")?.textContent).toContain("29 messages");
      for (const state of states) {
        expect(state).toEqual(
          scenario.label === "outage" ? ["3", 2, 0, true, true] : ["1", 0, 0, false, true]
        );
      }
    })
  );
}
for (const scenario of [
  ...cases,
  { label: "outage", response: outages[0] },
  { label: "removal", response: null },
  { label: "pagination", response: null },
]) {
  test("Open detail after " + scenario.label + " and omission", () =>
    mount(async (v) => {
      v.click(".notification-read .notification-open");
      const detail = () =>
        v.find(".notification-detail")?.textContent?.includes("Old reason") ?? false;
      expect(detail()).toBe(true);
      const hidden = [];
      if (scenario.response) {
        for (const reply of [scenario.response, ...outages]) {
          await v.refresh("notifications", reply);
          hidden.push(!detail() && !v.count());
        }
      }
      const paged = scenario.label === "pagination";
      await v.refresh("notifications", (before) =>
        Response.json(before === 2 ? page([old]) : page([other], paged ? 2 : null))
      );
      console.log("DETAIL", scenario.label, JSON.stringify({ hidden, old: detail() }));
      expect(hidden.every(Boolean)).toBe(true);
      expect(v.count()).toBe("3");
      expect(detail()).toBe(!scenario.response || scenario.label === "outage");
      if (scenario.response && scenario.label !== "outage") {
        expect(v.find(".notification-list")?.textContent).toContain("Other row");
        expect(v.find('[aria-label="Back to notifications"]')).toBeNull();
      }
      if (paged) {
        v.click('[aria-label="Back to notifications"]');
        v.click(".notification-more");
        await waitFor(() => expect(v.find(".notification-read .notification-open")).toBeTruthy());
      }
    })
  );
}

const keys = ["notifications", "xnet", "message"];
const recovered: Record<string, Reply> = {
  notifications: () => Response.json(page([other])),
  xnet: () => Response.json({ items: [notice(29)] }),
  message: () => historyResponse("fresh-user"),
};
type View = ReturnType<typeof setup>;
function select(v: View) {
  v.click(".notification-read .notification-open");
  expect(v.find(".notification-detail")?.textContent).toContain("Old reason");
}
async function pending(v: View, key: string) {
  let resume!: (response: Response) => void;
  let signal: AbortSignal | null | undefined;
  const request = v.refetch(key, (_, current) => {
    signal = current;
    return new Promise<Response>((resolve) => {
      resume = resolve;
    });
  });
  await waitFor(() => expect(signal).toBeTruthy());
  return async (late: Response) => {
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      resume(late);
      await request;
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  };
}
for (const key of keys) {
  test(key + " denial and outage in one batch", () =>
    mount(async (v) => {
      if (key === "notifications") select(v);
      await act(async () => {
        await v.refetch(key, cases[0].response);
        await v.refetch(key, outages[0]);
        if (key === "notifications") await v.refetch(key, recovered[key]);
      });
      await waitFor(() =>
        expect(
          v.find(
            key === "notifications"
              ? ".notification-list"
              : key === "message"
                ? ".xnet-message-status [role=alert]"
                : ".xnet-banner [role=alert]"
          )
        ).toBeTruthy()
      );
      if (key === "xnet") expect(v.snapshot()).toEqual(["1", 0, 0, false, true]);
      if (key === "message")
        expect(v.find(".xnet-message-status")?.textContent).not.toContain("old-user");
      await v.refresh(key, recovered[key]);
      expect(v.find(".notification-detail")).toBeNull();
      if (key === "xnet") expect(v.snapshot()).toEqual(["2", 1, 1, false, false]);
      if (key === "message")
        expect(v.find(".xnet-message-status")?.textContent).toContain("fresh-user");
    })
  );
  for (const scope of ["user", "message scope", "same"]) {
    for (const late of ["denial", "success"]) {
      test(key + " late " + late + " after " + scope + " replacement", () =>
        mount(async (v) => {
          if (key === "notifications") select(v);
          const finish = await pending(v, key);
          if (scope !== "same") {
            v.change(scope);
            await waitFor(() => expect(v.count()).toBe("2"));
            expect(v.find(".notification-panel")).toBeNull();
            v.click(".notification-bell");
            expect(v.find(".notification-detail")).toBeNull();
            v.click(".notification-read .notification-open");
          } else {
            if (late === "success") {
              await v.refresh(key, cases[5].response);
              await v.refresh(key, outages[1]);
            }
            await v.refresh(
              key,
              key === "notifications"
                ? () => Response.json(page([{ ...old, detail: "New reason" }, other]))
                : recovered[key]
            );
            if (key === "notifications" && !v.find(".notification-detail"))
              v.click(".notification-read .notification-open");
          }
          const stale =
            key === "notifications"
              ? Response.json(page())
              : key === "message"
                ? historyResponse("old-user")
                : Response.json({ items: [notice(17), notice(18)] });
          await finish(late === "denial" ? cases[4].response() : stale);
          if (scope !== "same" || key === "notifications")
            expect(v.find(".notification-detail")?.textContent).toContain("New reason");
          if (scope !== "same" || key === "message")
            expect(v.find(".xnet-message-status")?.textContent).toContain("fresh-user");
          if (scope !== "same" || key === "xnet") {
            expect(v.count()).toBe("2");
            expect(v.find(".xnet-banner")?.textContent).toContain("29 messages");
          }
        })
      );
    }
  }
}

for (const scope of ["user", "message scope"]) {
  test("Denied data stays hidden after returning from another " + scope, () =>
    mount(async (v) => {
      select(v);
      for (const key of keys) {
        await v.refresh(key, cases[4].response);
        await v.refresh(key, outages[0]);
      }
      v.change(scope);
      await waitFor(() => expect(v.count()).toBe("2"));
      v.click(".notification-bell");
      expect(v.snapshot()).toEqual(["2", 1, 1, false, false]);
      expect(v.find(".xnet-message-status")?.textContent).toContain("fresh-user");
      v.restoreDuringOutage();
      await waitFor(() => expect(v.find(".xnet-banner [role=alert]")).toBeTruthy());
      v.click(".notification-bell");
      expect(v.find(".notification-detail")).toBeNull();
      await v.refresh("notifications", recovered.notifications);
      expect(v.snapshot()).toEqual(["1", 0, 0, false, true]);
      expect(v.find(".xnet-message-status")?.textContent).not.toContain("old-user");
      await v.refresh("xnet", recovered.xnet);
      await v.refresh("message", recovered.message);
      expect(v.snapshot()).toEqual(["2", 1, 1, false, false]);
      expect(v.find(".xnet-message-status")?.textContent).toContain("fresh-user");
    })
  );
}

test("A read completing after denial cannot select an omitted row", () =>
  mount(async (v) => {
    let release!: (response: Response) => void;
    v.setMark(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );
    v.click(".notification-unread .notification-open");
    await waitFor(() => expect(release).toBeDefined());
    await v.refresh("notifications", cases[1].response);
    await v.refresh("notifications", outages[0]);
    await v.refresh("notifications", () => Response.json(page([old])));
    await act(async () => {
      release(Response.json({ saved: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() =>
      expect(v.find(".notification-panel")?.getAttribute("aria-busy")).toBe("false")
    );
    expect(v.find(".notification-detail")).toBeNull();
    expect(v.find(".notification-list")?.textContent).toContain("Old context");
  }));

for (const key of keys) {
  test(key + " superseded success cannot restore data during a post-denial outage", () =>
    mount(async (v) => {
      if (key === "notifications") select(v);
      const finish = await pending(v, key);
      await v.refresh(key, cases[2].response);
      await v.refresh(key, outages[2]);
      await finish(
        key === "notifications"
          ? Response.json(page())
          : key === "message"
            ? historyResponse("old-user")
            : Response.json({ items: [notice(17), notice(18)] })
      );
      if (key === "xnet") expect(v.snapshot()).toEqual(["1", 0, 0, false, true]);
      if (key === "message")
        expect(v.find(".xnet-message-status")?.textContent).not.toContain("old-user");
      if (key === "notifications") expect(v.find(".notification-detail")).toBeNull();
      await v.refresh(key, recovered[key]);
      expect(v.find(".notification-detail")).toBeNull();
    })
  );
}
