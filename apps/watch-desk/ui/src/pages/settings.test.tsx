import { test, expect, spyOn } from "bun:test";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { AppService } from "../gen/app/v1/app_pb";
import { renderWithProviders } from "../test-utils/render";
import { SettingsContext, type SettingsReply } from "../components/settings-data";
import { SettingsContent as Settings } from "../components/settings-content";
import SettingsPage from "./settings";
import { useLocation } from "react-router-dom";
import {
  initializeTheme,
  STYLE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  themeName,
  windowsThemeName,
} from "../theme";
import { WatchContextHeader } from "../components/watch-context-header";
import { SettingsProvider } from "../components/SettingsProvider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WatchSessionUpdateContext, type WatchPin } from "../components/watch-session";
import { formatSinceUTC } from "../components/watch-boundary";
const shared: SettingsReply = {
  revision: "1:1",
  settings: {
    version: 2,
    shipName: "EXAMPLE SHIP",
    unitName: "",
    commandIds: [],
    outgoingCommand: "EXAMPLE",
    actionAuthority: "OPS",
    defaultTimezone: "UTC",
    ai: null,
    turnoverUtc: ["0000Z", "1200Z"],
    defaultShips: [],
    operationName: "",
    groupCommand: "",
  },
};
const emptyRoster = {
  commands: [],
  source: "none",
  version: "test",
  provenance: "test",
  assignmentEnabled: false,
};
test("legacy settings URL redirects to Account & settings", () => {
  function CurrentRoute() {
    return <output>{useLocation().pathname}</output>;
  }
  const view = renderWithProviders(
    <>
      <SettingsPage />
      <CurrentRoute />
    </>,
    { route: "/settings" }
  );
  expect(view.getByText("/account")).toBeTruthy();
  view.unmount();
});
function mount(role: string) {
  const transport = createRouterTransport((router) =>
    router.service(AppService, { getIdentity: () => ({ username: "watch", role }) })
  );
  return renderWithProviders(
    <TransportProvider transport={transport}>
      <SettingsContext.Provider value={{ shared, timezone: "UTC" }}>
        <Settings />
      </SettingsContext.Provider>
    </TransportProvider>
  );
}
test("Viewer can save timezone and sees no administration controls", async () => {
  const writes: unknown[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    // The watch fields read the ship roster; it is not a settings write.
    if (String(input).endsWith("/commands/list")) return Response.json(emptyRoster);
    writes.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ timezone: "America/Chicago" }));
  });
  const view = mount("viewer");
  try {
    fireEvent.change(view.getByLabelText("Timezone"), { target: { value: "America/Chicago" } });
    fireEvent.click(view.getByRole("button", { name: "Save", exact: true }));
    await waitFor(() => expect(view.getByRole("status").textContent).toBe("Saved"));
    expect(writes).toEqual([{ timezone: "America/Chicago" }]);
    expect(view.queryByRole("button", { name: "Users", exact: true })).toBeNull();
    expect(view.queryByRole("button", { name: "AI", exact: true })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Command", exact: true }));
    expect(view.getByLabelText("Ship display name").closest("fieldset")?.disabled).toBe(true);
  } finally {
    view.unmount();
    fetch.mockRestore();
  }
});
test("Admin settings save uses revision and a conflict keeps edits unsaved", async () => {
  let saved: Record<string, unknown> = {};
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).endsWith("options"))
      return new Response(
        JSON.stringify({ commands: ["EXAMPLE"], aiEndpoints: [], secretRefs: [] })
      );
    if (String(input).endsWith("/commands/list")) return Response.json(emptyRoster);
    if (String(input).endsWith("/suggestions"))
      return Response.json({
        suggestions: [],
        state: "available",
        limited: false,
        revision: "1:1",
      });
    saved = JSON.parse(String(init?.body));
    return new Response(
      JSON.stringify({ code: "aborted", message: "Settings changed; reload before saving" }),
      { status: 409 }
    );
  });
  const view = mount("admin");
  try {
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Users", exact: true })).toBeTruthy()
    );
    fireEvent.click(view.getByRole("button", { name: "Command", exact: true }));
    await view.findByText("No suggestions found in recent messages.");
    fireEvent.change(view.getByLabelText("Ship display name"), {
      target: { value: "CHANGED SHIP" },
    });
    fireEvent.click(view.getByRole("button", { name: "Save", exact: true }));
    await waitFor(() => expect(view.getByRole("alert").textContent).toContain("reload"));
    expect(saved.revision).toBe("1:1");
    expect(view.getByText("Unsaved")).toBeTruthy();
    expect((view.getByLabelText("Ship display name") as HTMLInputElement).value).toBe(
      "CHANGED SHIP"
    );
  } finally {
    view.unmount();
    fetch.mockRestore();
  }
});

test("browser appearance applies immediately without submitting or dirtying timezone settings", () => {
  localStorage.setItem(THEME_STORAGE_KEY, themeName);
  localStorage.removeItem(STYLE_STORAGE_KEY);
  initializeTheme();
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
  const view = mount("viewer");
  try {
    const style = view.getByRole("combobox", { name: "Interface style (this browser)" });
    expect(style.closest("form")).toBeNull();
    fireEvent.change(style, { target: { value: "windows" } });
    expect(document.documentElement.getAttribute("data-theme")).toBe(windowsThemeName);
    expect(view.getByLabelText("Timezone")).toHaveValue("UTC");
    expect(view.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    expect(view.queryByText("Unsaved")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    fetch.mockRestore();
    localStorage.removeItem(THEME_STORAGE_KEY);
    localStorage.removeItem(STYLE_STORAGE_KEY);
    initializeTheme();
  }
});

const roster = {
  commands: [
    {
      id: "demo-meridian",
      name: "USS Meridian",
      shortLabel: "MERIDIAN",
      group: "Fictional",
      colorIndex: 0,
      isOwnShip: true,
    },
    {
      id: "demo-tern",
      name: "USNS Tern",
      shortLabel: "TERN",
      group: "Fictional",
      colorIndex: 2,
      isOwnShip: false,
    },
  ],
  source: "fictional",
  version: "test",
  provenance: "fictional test",
  assignmentEnabled: true,
};
const citation = {
  messageKey: `sha256:${"a".repeat(64)}@fictional-r1`,
  auditId: "fictional-audit",
  setId: "EXER",
  recordedAt: "2026-11-05T00:00:00Z",
  startByte: 10,
  endByte: 20,
  lineStart: 2,
  lineEnd: 2,
};
const modelEndpoint = "https://model.example.test/v1";
const modelSecretRef = "PARSE_COMMAND_AI_SECRET_TEST";
function watch(
  role: string,
  settings: Partial<SettingsReply["settings"]> = {},
  demo = true,
  includePreferences = true
) {
  const reply: SettingsReply = { revision: "7:1", settings: { ...shared.settings, ...settings } };
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const pins: WatchPin[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (url.endsWith("/commands/list"))
      return Response.json({ ...roster, assignmentEnabled: demo });
    if (url.endsWith("/settings/get")) return Response.json(reply);
    if (url.endsWith("/settings/preferences"))
      return Response.json({ timezone: "UTC", deskNetwork: "HIGH" });
    if (url.endsWith("/options"))
      return Response.json({
        commands: ["demo-meridian", "demo-tern"],
        aiEndpoints: [modelEndpoint],
        secretRefs: [modelSecretRef],
      });
    if (url.endsWith("/suggestions"))
      return Response.json({
        revision: reply.revision,
        state: "available",
        limited: false,
        suggestions: [
          {
            id: "context:copper",
            field: "operationName",
            values: ["FICTIONAL COPPER"],
            sources: [citation, { ...citation, auditId: "other", lineEnd: 4 }],
          },
          {
            id: "context:slate",
            field: "operationName",
            values: ["FICTIONAL SLATE"],
            sources: [citation],
          },
        ],
      });
    requests.push({ url, body });
    if (url.endsWith("/test-ai")) return Response.json({ connected: true });
    if (url.endsWith("/users")) {
      const admin = body.after === null;
      const updates = requests.filter((r) => r.url.endsWith("/update-user"));
      const id = admin ? "first" : "second";
      return Response.json({
        users: [
          {
            id,
            username: admin ? "Example Admin" : "Example Viewer",
            email: id + "@example.test",
            role: admin ? "admin" : "viewer",
            enabled: admin || updates.at(-1)?.body.action === "enable",
            lastLogin: admin ? "2026-11-05T09:00:00Z" : null,
            revision: String(updates.length + 1) + ":1",
          },
        ],
        nextAfter: admin ? id : null,
      });
    }
    if (url.endsWith("/update-user")) return Response.json({ saved: true });
    if (url.endsWith("/changes/demo-reset"))
      return Response.json({
        lastSeenAt: "2026-11-05T06:00:00.000Z",
        since: "2026-11-05T06:00:00.000Z",
        basis: "last_seen",
        reviewsCleared: true,
      });
    if (url.endsWith("/use-suggestion"))
      return Response.json({
        revision: "8:1",
        settings: { ...reply.settings, operationName: "FICTIONAL COPPER" },
      });
    if (url.endsWith("/dismiss-suggestion"))
      return Response.json({ revision: "8:1", settings: reply.settings });
    if (url.endsWith("/update")) return Response.json({ revision: "8:1", settings: body.settings });
    throw new Error(`Unexpected test request ${url}`);
  });
  const transport = createRouterTransport((router) =>
    router.service(AppService, { getIdentity: () => ({ username: "watch", role }) })
  );
  // Fresh query cache: roster and suggestion reads must not leak between tests.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={client}>
        <WatchSessionUpdateContext.Provider value={(pin) => pins.push(pin)}>
          <SettingsProvider>
            <WatchContextHeader />
            <Settings includePreferences={includePreferences} />
          </SettingsProvider>
        </WatchSessionUpdateContext.Provider>
      </QueryClientProvider>
    </TransportProvider>
  );
  return {
    view,
    requests,
    pins,
    client,
    close: () => {
      view.unmount();
      client.clear();
      fetch.mockRestore();
    },
  };
}
test("Admin pages through accounts and sends the latest revision with each change", async () => {
  const { view, requests, close } = watch("admin");
  try {
    fireEvent.click(await view.findByRole("button", { name: "Users" }));
    const list = within(view.getByRole("region", { name: "Users" }));
    expect(await list.findByText("Example Admin")).toBeTruthy();
    expect(list.getByText("Admin")).toBeTruthy();
    expect(list.getByText("Active")).toBeTruthy();
    expect(list.getByText(/05 Nov 2026 09:00 UTC/)).toBeTruthy();
    expect(list.queryByText("First page")).toBeNull();
    fireEvent.click(list.getByRole("button", { name: "Next" }));
    expect(await list.findByText("Example Viewer")).toBeTruthy();
    expect(list.getByText("Viewer")).toBeTruthy();
    expect(list.getByText("Disabled")).toBeTruthy();
    expect(list.queryByText("Next")).toBeNull();
    expect(requests.map((r) => r.body)).toEqual([{ after: null }, { after: "first" }]);
    fireEvent.click(list.getByRole("button", { name: "Enable" }));
    const disable = await list.findByRole("button", { name: "Disable" });
    await waitFor(() => expect(disable).toBeEnabled());
    fireEvent.click(disable);
    expect(await list.findByText("Disabled")).toBeTruthy();
    expect(requests.filter((r) => r.url.endsWith("/update-user")).map((r) => r.body)).toEqual([
      { user: "second", action: "enable", revision: "1:1" },
      { user: "second", action: "disable", revision: "2:1" },
    ]);
    fireEvent.click(list.getByRole("button", { name: "First page" }));
    expect(await list.findByText("Example Admin")).toBeTruthy();
  } finally {
    close();
  }
});

test("Model connection testing uses saved settings and never sends credential values", async () => {
  const { view, requests, close } = watch("admin");
  try {
    fireEvent.click(await view.findByRole("button", { name: "AI" }));
    await view.findByRole("option", { name: modelEndpoint });
    const testConnection = view.getByRole("button", { name: "Test connection" });
    expect(testConnection).toBeDisabled();
    fireEvent.change(view.getByLabelText("Connection"), { target: { value: modelEndpoint } });
    fireEvent.change(view.getByLabelText("Model"), { target: { value: "example" } });
    fireEvent.change(view.getByLabelText("Credential"), { target: { value: modelSecretRef } });
    expect(testConnection).toBeDisabled();
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(testConnection).toBeEnabled());
    expect(requests[0].body).toMatchObject({
      revision: "7:1",
      settings: { ai: { endpoint: modelEndpoint, model: "example", secretRef: modelSecretRef } },
    });
    fireEvent.click(testConnection);
    expect(await view.findByText("Connected")).toBeTruthy();
    expect(requests[1]).toEqual({ url: "/api/v1/settings/test-ai", body: {} });
    fireEvent.change(view.getByLabelText("Connection"), { target: { value: "" } });
    expect(view.queryByLabelText("Credential")).toBeNull();
    expect(testConnection).toBeDisabled();
  } finally {
    close();
  }
});

test("Admin can remove the last calendar command and choose a new one", async () => {
  const { view, requests, close } = watch("admin");
  try {
    fireEvent.click(await view.findByRole("button", { name: "Command", exact: true }));
    const group = within(view.getByRole("group", { name: "Calendar commands" }));
    const first = await group.findByRole("checkbox", { name: /demo-meridian/ });
    const second = group.getByRole("checkbox", { name: /demo-tern/ });
    const own = view.getByLabelText("Own ship");
    expect(view.getByRole("option", { name: "Not set" })).toBeTruthy();
    expect(group.queryByText("No commands available.")).toBeNull();
    fireEvent.click(first);
    expect(own).toHaveValue("demo-meridian");
    expect(view.queryByRole("option", { name: "Not set" })).toBeNull();
    fireEvent.click(first);
    expect(own).toHaveValue("");
    fireEvent.click(second);
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].body.settings).toMatchObject({ commandIds: ["demo-tern"] });
  } finally {
    close();
  }
});

test("Header shows own ship and operation from shared settings", async () => {
  const { view, close } = watch("viewer", {
    shipName: "",
    commandIds: ["demo-meridian"],
    operationName: "FICTIONAL COPPER",
  });
  try {
    await waitFor(() =>
      expect(view.getByRole("link", { name: "USS Meridian · FICTIONAL COPPER" })).toBeTruthy()
    );
  } finally {
    close();
  }
  const unset = watch("viewer");
  try {
    await waitFor(() =>
      expect(
        unset.view.getByRole("link", { name: "EXAMPLE SHIP · Operation not set" })
      ).toBeTruthy()
    );
  } finally {
    unset.close();
  }
});
test("Viewer sees watch fields read-only with Not set and no suggestions", async () => {
  const { view, requests, close } = watch("viewer");
  try {
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Command", exact: true })).toBeTruthy()
    );
    fireEvent.click(view.getByRole("button", { name: "Command", exact: true }));
    const operation = view.getByLabelText("Operation / exercise") as HTMLInputElement;
    expect(operation.closest("fieldset")?.disabled).toBe(true);
    expect(operation.placeholder).toBe("Not set");
    expect(view.getByText("No commands available.")).toBeTruthy();
    expect(view.getByText(/Not set: every ship is shown/)).toBeTruthy();
    for (const label of ["Own ship", "Group / command", "UTC watch turnovers"]) {
      expect(view.getByLabelText(label).closest("fieldset")?.disabled).toBe(true);
    }
    for (const checkbox of view.getAllByRole("checkbox")) {
      expect(checkbox.closest("fieldset")?.disabled).toBe(true);
    }
    expect(view.queryByRole("button", { name: "Save", exact: true })).toBeNull();
    expect(view.queryByRole("region", { name: "Source suggestions" })).toBeNull();
    expect(view.queryByText(/last-write-wins|watchdesk-demo\.json/)).toBeNull();
    expect(requests).toEqual([]);
  } finally {
    close();
  }
});
test("Admin saves watch fields through the revisioned settings update", async () => {
  const { view, requests, close } = watch("admin", { commandIds: ["demo-tern", "demo-meridian"] });
  try {
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Command", exact: true })).toBeTruthy()
    );
    fireEvent.click(view.getByRole("button", { name: "Command", exact: true }));
    await waitFor(() => expect(view.getByRole("checkbox", { name: "USNS Tern" })).toBeTruthy());
    const own = view.getByLabelText("Own ship");
    const display = view.getByLabelText("Ship display name");
    expect(own.closest("label")?.nextElementSibling).toBe(display.closest("label"));
    expect(own.tagName).toBe("SELECT");
    expect(display.tagName).toBe("INPUT");
    const calendars = within(view.getByRole("group", { name: "Calendar commands" }));
    expect(calendars.getByRole("checkbox", { name: "USS Meridian demo-meridian" })).toBeTruthy();
    expect(calendars.getByText("demo-meridian").tagName).toBe("SMALL");
    fireEvent.change(own, { target: { value: "demo-meridian" } });
    fireEvent.change(display, { target: { value: "WATCH DISPLAY" } });
    fireEvent.change(view.getByLabelText("Operation / exercise"), {
      target: { value: "FICTIONAL SLATE" },
    });
    fireEvent.change(view.getByLabelText("Group / command"), {
      target: { value: "FICTIONAL GROUP" },
    });
    fireEvent.change(view.getByLabelText("UTC watch turnovers"), {
      target: { value: "1600z, 0400Z 0400Z" },
    });
    fireEvent.click(view.getByRole("checkbox", { name: "USNS Tern" }));
    fireEvent.click(view.getByRole("checkbox", { name: "USNS Tern" }));
    expect(view.getByRole("checkbox", { name: "USNS Tern" })).not.toBeChecked();
    fireEvent.click(view.getByRole("checkbox", { name: "USNS Tern" }));
    fireEvent.click(
      view.getByRole("checkbox", { name: "Unassigned / needs applicability review" })
    );
    expect(view.getByText("Unsaved")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Save", exact: true }));
    await waitFor(() => expect(requests.length).toBe(1));
    const sent = requests[0];
    expect(sent.url).toEndWith("/settings/update");
    expect(sent.body.revision).toBe("7:1");
    expect(sent.body.settings).toMatchObject({
      shipName: "WATCH DISPLAY",
      commandIds: ["demo-meridian", "demo-tern"],
      operationName: "FICTIONAL SLATE",
      groupCommand: "FICTIONAL GROUP",
      turnoverUtc: ["0400Z", "1600Z"],
      defaultShips: ["unassigned:", "unit:demo-tern"],
    });
    await waitFor(() => expect(view.getByRole("status").textContent).toBe("Saved"));
  } finally {
    close();
  }
});
test("Admin Use and Dismiss send the suggestion with the settings revision", async () => {
  const { view, requests, close } = watch("admin");
  try {
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Command", exact: true })).toBeTruthy()
    );
    fireEvent.click(view.getByRole("button", { name: "Command", exact: true }));
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Use FICTIONAL COPPER" })).toBeTruthy()
    );
    expect(view.queryByText("More suggestions may be available.")).toBeNull();
    expect(view.queryByText(/matches current/)).toBeNull();
    expect(
      view.getByText("Different names were found. Choose the one for this watch.")
    ).toBeTruthy();
    expect(view.getAllByRole("link", { name: "EXER message · line 2" }).length).toBeGreaterThan(0);
    expect(view.getByRole("link", { name: "EXER message · lines 2–4" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Refresh" }).className).toContain("btn");
    fireEvent.click(view.getByRole("button", { name: "Use FICTIONAL COPPER" }));
    await waitFor(() => expect(requests.length).toBe(1));
    expect(requests[0]).toEqual({
      url: "/api/v1/settings/use-suggestion",
      body: { suggestion: "context:copper", revision: "7:1" },
    });
    await waitFor(() =>
      expect((view.getByLabelText("Operation / exercise") as HTMLInputElement).value).toBe(
        "FICTIONAL COPPER"
      )
    );
    expect(view.getByText(/matches current/)).toBeTruthy();
    const dismiss = view.getByRole("button", { name: "Dismiss FICTIONAL SLATE" });
    expect(dismiss).toHaveClass("btn", "btn-sm", "context-suggestion-dismiss");
    fireEvent.click(dismiss);
    await waitFor(() => expect(requests.length).toBe(2));
    expect(requests[1]).toEqual({
      url: "/api/v1/settings/dismiss-suggestion",
      body: { suggestion: "context:slate", revision: "8:1" },
    });
    fireEvent.change(view.getByLabelText("Group / command"), { target: { value: "EDIT" } });
    expect(
      (view.getByRole("button", { name: "Use FICTIONAL COPPER" }) as HTMLButtonElement).disabled
    ).toBe(true);
  } finally {
    close();
  }
});
test("Demo reset section is hidden unless the server reports the demo flag", async () => {
  const { view, client, close } = watch("viewer", {}, false);
  try {
    await waitFor(() =>
      expect(client.getQueriesData({ queryKey: ["watchdesk-commands"] })[0]?.[1]).toBeTruthy()
    );
    expect(view.getByLabelText("Timezone")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Reset my catch-up" })).toBeNull();
    expect(view.queryByRole("region", { name: "Demo" })).toBeNull();
  } finally {
    close();
  }
});
test("Viewer and admin reset only their own catch-up with the default, turnover or a UTC time", async () => {
  for (const role of ["viewer", "admin"]) {
    const { view, requests, pins, client, close } = watch(role);
    const invalidate = spyOn(client, "invalidateQueries");
    try {
      const reset = await view.findByRole("button", { name: "Reset my catch-up" });
      expect(reset).toHaveClass("btn", "btn-sm");
      expect(view.getByRole("region", { name: "Demo" }).textContent).toContain(
        "Clears your reviews and sets 'since you were last here' to the chosen time. Demo only."
      );
      expect((view.getByRole("radio", { name: "0600Z today" }) as HTMLInputElement).checked).toBe(
        true
      );
      fireEvent.click(reset);
      await waitFor(() =>
        expect(view.getByText("Catch-up reset to 05 NOV 2026 0600Z")).toBeTruthy()
      );
      // No actor, user or role: the server resets the signed-in caller.
      expect(requests).toEqual([{ url: "/api/v1/changes/demo-reset", body: {} }]);
      expect(pins).toEqual([{ since: "2026-11-05T06:00:00.000Z", basis: "last_seen" }]);
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["watchdesk-changes"] });
      fireEvent.click(view.getByRole("radio", { name: "Latest turnover" }));
      fireEvent.click(view.getByRole("button", { name: "Reset my catch-up" }));
      await waitFor(() => expect(requests.length).toBe(2));
      expect(requests[1].body).toEqual({ lastSeenAt: "turnover" });
      const minute = Math.floor((Date.now() - 2 * 3600_000) / 60_000) * 60_000;
      fireEvent.change(view.getByLabelText("UTC time"), {
        target: { value: formatSinceUTC(minute) },
      });
      expect((view.getByRole("radio", { name: "Specific time" }) as HTMLInputElement).checked).toBe(
        true
      );
      fireEvent.click(view.getByRole("button", { name: "Reset my catch-up" }));
      await waitFor(() => expect(requests.length).toBe(3));
      expect(requests[2].body).toEqual({ lastSeenAt: new Date(minute).toISOString() });
    } finally {
      close();
    }
  }
});
test("Demo reset checks the UTC time before sending and shows server errors", async () => {
  const { view, requests, pins, close } = watch("viewer");
  try {
    await view.findByRole("button", { name: "Reset my catch-up" });
    for (const [value, message] of [
      ["31 NOV 2026 1600Z", "valid UTC"],
      ["01 JAN 9000 0000Z", "not in the future"],
      ["01 JAN 2020 0000Z", "last 42 days"],
    ]) {
      fireEvent.change(view.getByLabelText("UTC time"), { target: { value } });
      fireEvent.click(view.getByRole("button", { name: "Reset my catch-up" }));
      await waitFor(() => expect(view.getByRole("alert").textContent).toContain(message));
    }
    expect(requests).toEqual([]);
    expect(pins).toEqual([]);
    expect(view.queryByText(/Catch-up reset to/)).toBeNull();
  } finally {
    close();
  }
});

test("saved model and credential choices survive removal from the catalog", async () => {
  const endpoint = "https://retired.example.invalid/v1";
  const secretRef = "former-reference";
  const { view, close } = watch("admin", { ai: { endpoint, model: "previous", secretRef } });
  try {
    fireEvent.click(await view.findByRole("button", { name: "AI" }));
    await view.findByRole("option", { name: modelEndpoint });
    expect(view.getByLabelText("Connection")).toHaveValue(endpoint);
    expect(view.getByLabelText("Credential")).toHaveValue(secretRef);
  } finally {
    close();
  }
});

test("desk network and demo reset appear together in the applicable settings tab", async () => {
  for (const include of [true, false]) {
    const { view, close } = watch("admin", {}, true, include);
    try {
      await view.findByRole("button", { name: "Reset my catch-up" });
      expect(view.getByLabelText("Desk network")).toHaveValue("HIGH");
      fireEvent.click(view.getByRole("button", { name: include ? "Command" : "AI", exact: true }));
      expect(view.queryByLabelText("Desk network")).toBeNull();
      expect(view.queryByRole("button", { name: "Reset my catch-up" })).toBeNull();
    } finally {
      close();
    }
  }
});
