import "../route-registry";
import { expect, spyOn, test } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders, testSession } from "../test-utils/render";
import { SessionContext, type AccountSession } from "../components/session";
import Users from "./users";

function sessionValue(session: AccountSession) {
  return { session, refresh: async () => {}, saveSettings: async () => {}, logout: async () => {} };
}
test("viewer cannot fetch the administrative directory", () => {
  const fetch = spyOn(globalThis, "fetch");
  const view = renderWithProviders(<Users />);
  try {
    expect(view.getByRole("alert").textContent).toContain("Administrator access is required");
    expect(view.queryByRole("button", { name: "Save station assignment" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    fetch.mockRestore();
  }
});
test("station administration keeps provider roles read-only and routes account lifecycle to native settings", async () => {
  const admin = {
    ...testSession,
    user: { ...testSession.user!, role: "admin" as const },
    permissions: ["schedule:read", "draft:write", "users:manage"],
  };
  const target = {
    ...testSession.user!,
    id: "target-id",
    username: "Target user",
    displayName: "Target user",
  };
  const fetch = spyOn(globalThis, "fetch").mockImplementation(
    async (path) =>
      new Response(
        JSON.stringify(
          String(path).includes("/briefing/responsibilities")
            ? { items: [], messageTypes: [] }
            : { users: [target] }
        )
      )
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(
    <SessionContext.Provider value={sessionValue(admin)}>
      <QueryClientProvider client={client}>
        <Users />
      </QueryClientProvider>
    </SessionContext.Provider>
  );
  try {
    await waitFor(() => expect(view.getByRole("heading", { name: "Target user" })).toBeTruthy());
    expect(view.queryByText("No accounts have signed in yet.")).toBeNull();
    expect(view.getByText("Active")).toHaveClass("badge-success");
    expect(view.getByLabelText("Permission level for Target user")).toHaveTextContent("Viewer");
    expect(view.queryByRole("combobox", { name: "Permission level for Target user" })).toBeNull();
    expect(view.queryByLabelText("Account active for Target user")).toBeNull();
    expect(view.getByRole("link", { name: "Settings · Users" })).toHaveAttribute(
      "href",
      "/account?settings=users"
    );
  } finally {
    view.unmount();
    client.clear();
    fetch.mockRestore();
  }
});

test("stale station removal sends the displayed revision and requires an explicit reload", async () => {
  const admin = { ...testSession, permissions: ["users:manage"] };
  const assignment = {
    shipName: "Example",
    commandIds: ["a"],
    department: "Desk",
    watchStation: "Front",
    responsibilityIds: ["ops"],
    includeUnassigned: false,
    revision: 2,
    source: "admin",
  };
  let version = "9007199254740993";
  const writes: unknown[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    if (init?.method === "PATCH") {
      writes.push(JSON.parse(String(init.body)));
      version = "9007199254740994";
      return Response.json({ message: "Conflict" }, { status: 409 });
    }
    if (String(path).includes("/briefing/responsibilities"))
      return Response.json({ items: [], messageTypes: [] });
    return Response.json({
      users: [
        {
          ...testSession.user!,
          id: "target",
          displayName: "Taylor",
          stationRevision: version,
          stationAssignment: version.endsWith("3") ? assignment : null,
        },
      ],
    });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(
    <SessionContext.Provider value={sessionValue(admin)}>
      <QueryClientProvider client={client}>
        <Users />
      </QueryClientProvider>
    </SessionContext.Provider>
  );
  try {
    const checkbox = await view.findByLabelText("Assign a station for Taylor");
    fireEvent.click(checkbox);
    const save = view.getByRole("button", { name: "Save station assignment" });
    fireEvent.click(save);
    const reload = await view.findByRole("button", { name: "Reload assignment" });
    expect(writes).toEqual([
      { stationAssignment: null, expectedStationRevision: "9007199254740993" },
    ]);
    expect(save).toBeDisabled();
    fireEvent.click(reload);
    await waitFor(() => expect(reload.isConnected).toBe(false));
    expect(view.getByLabelText("Assign a station for Taylor")).not.toBeChecked();
    expect(writes).toHaveLength(1);
  } finally {
    view.unmount();
    client.clear();
    fetch.mockRestore();
  }
});
