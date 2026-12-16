import "../route-registry";
import { expect, test, spyOn } from "bun:test";
import { TbAlertTriangle, TbCircleCheck } from "react-icons/tb";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { renderWithProviders, testSession } from "../test-utils/render";
import { sourceScopeKey } from "./source-data";
import { NotificationPanel } from "./notifications";
import {
  notificationTime,
  type DeskNotification,
  type NotificationPage,
} from "./notification-data";

const item: DeskNotification = {
  id: 1,
  version: 2,
  kind: "traffic",
  count: 1,
  context: "EXAMPLE · TRAINING",
  messageKey: "internal-key",
  at: "2026-11-04T22:30:00Z",
  detail: "",
  resolvedAt: null,
  unread: true,
};
function Location() {
  return <output aria-label="Current route">{useLocation().search}</output>;
}
function mount(page: NotificationPage, identity = "watch") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    ["notifications", identity, "list", testSession.user!.id, sourceScopeKey(testSession)],
    { pages: [page], pageParams: [null] }
  );
  const view = renderWithProviders(
    <QueryClientProvider client={client}>
      <NotificationPanel identity={identity} />
      <Location />
    </QueryClientProvider>
  );
  return { ...view, client };
}
const page = (items: DeskNotification[]): NotificationPage => ({
  items,
  unread: items.filter((n) => n.unread).length,
  watermark: 2,
  nextBefore: null,
  catchingUp: false,
});

test("notification action buttons retain a visible Tabler glyph, including disabled actions", () => {
  for (const unread of [true, false]) {
    const view = mount(page([{ ...item, unread }]));
    try {
      fireEvent.click(view.getByRole("button", { name: /^Notifications/ }));
      const bulk = view.getByRole("button", { name: "Mark all as read" });
      expect(bulk.hasAttribute("disabled")).toBe(!unread);
      const names = ["Close notifications", "Mark all as read"];
      if (unread) names.push("Mark as read: New message received");
      for (const name of names) {
        const button = view.getByRole("button", { name });
        expect(
          button.querySelector('svg[aria-hidden="true"][stroke="currentColor"] path[d]')
        ).toBeTruthy();
      }
    } finally {
      view.unmount();
      view.client.clear();
    }
  }
});

test("bell opens without marking read, hides internal identifiers, and Escape returns focus", () => {
  const view = mount(page([item]));
  const button = view.getByRole("button", { name: "Notifications, 1 unread" });
  fireEvent.click(button);
  expect(view.getByRole("heading", { name: "Notifications" })).toBeTruthy();
  expect(view.container.textContent).not.toContain("internal-key");
  expect(view.container.textContent).not.toContain("Daily reminder");
  expect(view.getByRole("button", { name: "Mark as read: New message received" })).toBeTruthy();
  expect(view.getByText("04 NOV 2026 2230Z")).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(view.queryByRole("heading", { name: "Notifications" })).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute("aria-expanded")).toBe("false");
});
test("opening an item persists its exact version then navigates; bulk read uses the displayed watermark", async () => {
  let current = page([item]);
  const writes: object[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).endsWith("/read")) {
      writes.push(JSON.parse(String(init?.body)));
      current = page([{ ...item, unread: false }]);
      return new Response(JSON.stringify({ saved: true }));
    }
    return new Response(JSON.stringify(current));
  });
  const view = mount(current);
  try {
    fireEvent.click(view.getByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(view.getByRole("button", { name: /New message received EXAMPLE/ }));
    await waitFor(() =>
      expect(view.getByLabelText("Current route").textContent).toContain("record=internal-key")
    );
    expect(writes).toEqual([{ id: 1, version: 2 }]);
    expect(view.getByRole("button", { name: "Notifications", exact: true })).toBeTruthy();
    current = page([item]);
    view.client.setQueryData(
      ["notifications", "watch", "list", testSession.user!.id, sourceScopeKey(testSession)],
      {
        pages: [current],
        pageParams: [null],
      }
    );
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy()
    );
    fireEvent.click(view.getByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(view.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({ through: 2 });
  } finally {
    view.unmount();
    view.client.clear();
    fetch.mockRestore();
  }
});
for (const dismiss of ["close", "escape", "outside", "toggle and reopen"] as const) {
  test(`late notification read preserves dismissal via ${dismiss}`, async () => {
    let finishRead: (() => void) | undefined;
    let saved = false;
    const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/read")) {
        await new Promise<void>((resolve) => {
          finishRead = resolve;
        });
        saved = true;
        return Response.json({ saved });
      }
      return Response.json(page([{ ...item, unread: !saved }]));
    });
    const view = mount(page([item]));
    try {
      const bell = view.getByRole("button", { name: "Notifications, 1 unread" });
      fireEvent.click(bell);
      fireEvent.click(view.getByRole("button", { name: /New message received EXAMPLE/ }));
      await waitFor(() => expect(finishRead).toBeDefined());
      if (dismiss === "close") {
        fireEvent.click(view.getByRole("button", { name: "Close notifications" }));
      } else if (dismiss === "escape") {
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      } else if (dismiss === "outside") {
        fireEvent.pointerDown(document.body);
      } else {
        fireEvent.click(bell);
        fireEvent.click(bell);
      }
      const expanded = String(dismiss === "toggle and reopen");
      expect(bell.getAttribute("aria-expanded")).toBe(expanded);
      await act(async () => {
        finishRead!();
      });
      await waitFor(() => expect(bell.getAttribute("aria-label")).toBe("Notifications"));
      expect(view.getByLabelText("Current route").textContent).toBe("");
      expect(bell.getAttribute("aria-expanded")).toBe(expanded);
    } finally {
      view.unmount();
      view.client.clear();
      fetch.mockRestore();
    }
  });
}

test("group opens its messages, and a failed save keeps unread state with retry", async () => {
  const group = { ...item, count: 12, messageKey: "", unread: false };
  const fetch = spyOn(globalThis, "fetch").mockImplementation(
    async (input) =>
      new Response(
        JSON.stringify(
          String(input).endsWith("/members")
            ? {
                items: [
                  {
                    messageKey: "private-id",
                    subject: "Exercise tasking",
                    context: "EXAMPLE · TRAINING",
                    at: item.at,
                    version: 2,
                  },
                ],
                nextBefore: null,
              }
            : { message: "Unavailable" }
        ),
        { status: String(input).endsWith("/read") ? 503 : 200 }
      )
  );
  const view = mount(page([group]));
  try {
    fireEvent.click(view.getByRole("button", { name: "Notifications", exact: true }));
    fireEvent.click(view.getByRole("button", { name: /12 new messages received/ }));
    await waitFor(() => expect(view.getByRole("link", { name: /Exercise tasking/ })).toBeTruthy());
    expect(view.container.textContent).not.toContain("private-id");
    const back = view.getByRole("button", { name: "Back to notifications" });
    expect(back.querySelector('svg[aria-hidden="true"] path[d]')).toBeTruthy();
    fireEvent.click(back);
    view.client.setQueryData(
      ["notifications", "watch", "list", testSession.user!.id, sourceScopeKey(testSession)],
      {
        pages: [page([item])],
        pageParams: [null],
      }
    );
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Mark all as read" }).hasAttribute("disabled")).toBe(
        false
      )
    );
    fireEvent.click(view.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() =>
      expect(view.getByRole("alert").textContent).toContain("Couldn't mark as read")
    );
    expect(view.getByRole("button", { name: "Notifications, 1 unread" })).toBeTruthy();
  } finally {
    view.unmount();
    view.client.clear();
    fetch.mockRestore();
  }
});
test("empty state has no zero badge or invented reminder and timestamps always use Zulu", () => {
  const view = mount(page([]));
  fireEvent.click(view.getByRole("button", { name: "Notifications", exact: true }));
  expect(view.getByText("You're up to date")).toBeTruthy();
  expect(view.container.querySelector(".notification-count")).toBeNull();
  expect(notificationTime("2026-11-04T16:30:00-06:00")).toBe("04 NOV 2026 2230Z");
});

test("the visual badge caps counts, screen readers and the panel retain the total during sync", () => {
  const view = mount({ ...page([{ ...item, context: "" }]), unread: 100, catchingUp: true });
  try {
    const bell = view.getByRole("button", { name: "Notifications, 100 unread" });
    expect(bell.querySelector(".notification-count")?.textContent).toBe("99+");
    expect(view.getByText("100 unread notifications")).toBeTruthy();
    fireEvent.click(bell);
    expect(view.container.querySelector(".notification-unread-total")?.textContent).toBe("100");
    expect(
      view.container.querySelector(".notification-unread .notification-context")?.textContent
    ).toBe("Message traffic");
    expect(view.getByText("Updating…")).toBeTruthy();
  } finally {
    view.unmount();
    view.client.clear();
  }
});

test("an intake failure stays pending until resolved and a recovery has no pending notice", () => {
  for (const kind of ["failed", "recovered"] as const) {
    for (const resolvedAt of [null, item.at]) {
      const view = mount(page([{ ...item, unread: false, kind, resolvedAt }]));
      try {
        fireEvent.click(view.getByRole("button", { name: "Notifications" }));
        const row = view.container.querySelector(".notification-read .notification-open");
        expect(row).toBeTruthy();
        const icon = (node: Element | null) =>
          [...(node?.querySelectorAll("svg path") ?? [])].map((p) => p.getAttribute("d"));
        const reference = render(kind === "failed" ? <TbAlertTriangle /> : <TbCircleCheck />);
        const expected = icon(reference.container);
        reference.unmount();
        expect(expected.length).toBeGreaterThan(0);
        expect(icon(row)).toEqual(expected);
        fireEvent.click(row!);
        const detail = view.container.querySelector(".notification-panel h3");
        expect(icon(detail)).toEqual(expected);
        expect(Boolean(view.queryByText("Recovery pending"))).toBe(
          kind === "failed" && !resolvedAt
        );
        expect(Boolean(view.queryByText("Recovered 04 NOV 2026 2230Z"))).toBe(
          kind === "failed" && Boolean(resolvedAt)
        );
      } finally {
        view.unmount();
        view.client.clear();
      }
    }
  }
});
