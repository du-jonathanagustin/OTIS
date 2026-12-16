import { expect, spyOn, test } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders, testSession } from "../test-utils/render";
import { SessionContext, type AccountSession } from "./session";
import { ResponsibilitiesAdmin } from "./responsibilities-admin";
import { responsibilityQueryKey, type ResponsibilityCatalog } from "./responsibility-data";
import { ResponsibilitySelection, ResponsibilitySummary } from "./responsibility-selection";

const catalog: ResponsibilityCatalog = {
  items: [
    { id: "desk/a", name: "First desk", kind: "department", messageTypes: ["REPORT"] },
    { id: "desk-b", name: "Second desk", kind: "watch_role", messageTypes: [] },
  ],
  messageTypes: ["REPORT"],
  observedTypesAvailable: false,
  messageTypesLimited: true,
};

function mount(profiles: ResponsibilityCatalog, selected: string[], admin = false) {
  const session: AccountSession = admin
    ? {
        ...testSession,
        user: { ...testSession.user!, role: "admin" },
        permissions: ["users:manage"],
      }
    : testSession;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData([...responsibilityQueryKey, session.user!.id], profiles);
  const view = renderWithProviders(
    <QueryClientProvider client={client}>
      <SessionContext.Provider
        value={{
          session,
          refresh: async () => {},
          saveSettings: async () => {},
          logout: async () => {},
        }}
      >
        {admin ? (
          <ResponsibilitiesAdmin />
        ) : (
          <>
            <ResponsibilitySelection selected={selected} selectionRequired onChange={() => {}} />
            <ResponsibilitySummary selected={selected} />
          </>
        )}
      </SessionContext.Provider>
    </QueryClientProvider>
  );
  return {
    view,
    close: () => {
      view.unmount();
      client.clear();
    },
  };
}

test("an empty catalog and a required station selection have separate guidance", () => {
  const { view, close } = mount({ items: [], messageTypes: [] }, []);
  try {
    expect(view.getByText(/No department or watch profiles have been configured/)).toBeTruthy();
    expect(view.getByText(/Choose at least one department/)).toBeTruthy();
    expect(view.getByText("All message categories")).toBeTruthy();
  } finally {
    close();
  }
});

test("saved category filters distinguish empty, missing and active profiles", () => {
  for (const id of ["desk/a", "desk-b", "retired"]) {
    const { view, close } = mount(catalog, [id]);
    try {
      expect(view.getByText("Department · REPORT")).toBeTruthy();
      expect(view.getByText("Watch role · No message categories configured")).toBeTruthy();
      const name =
        id === "desk/a" ? "First desk" : id === "desk-b" ? "Second desk" : "Saved profile retired";
      expect(view.getByText("Department / watch: " + name)).toBeTruthy();
      expect(Boolean(view.queryByText(/Selected profiles currently include no message/))).toBe(
        id === "desk-b"
      );
      expect(Boolean(view.queryByText(/A selected profile is unavailable/))).toBe(id === "retired");
      expect(Boolean(view.queryByText(/Profile unavailable; selection retained/))).toBe(
        id === "retired"
      );
      expect(view.queryByText("All message categories")).toBeNull();
    } finally {
      close();
    }
  }
});

test("administration distinguishes incomplete catalogs, edits by encoded ID and reports no matches", async () => {
  const writes: { url: string; method?: string }[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (init?.method === "PATCH" || init?.method === "POST") {
      writes.push({ url: String(url), method: init.method });
      return Response.json({ item: catalog.items[0] });
    }
    return Response.json(catalog);
  });
  const { view, close } = mount(catalog, [], true);
  try {
    expect(view.getByText("Add a responsibility")).toBeTruthy();
    expect(view.queryAllByText(/No departments or watch roles have been defined/)).toHaveLength(0);
    expect(view.getByText("First desk").closest("li")?.textContent).toContain("REPORT");
    expect(view.getByText("Second desk").closest("li")?.textContent).toContain(
      "No message categories selected"
    );
    expect(view.getByText(/Additional message categories could not be checked/)).toBeTruthy();
    expect(view.getByText(/The additional category list is limited/)).toBeTruthy();
    expect(view.getByText(/will match no messages until categories are selected/)).toBeTruthy();
    expect(view.queryAllByRole("button", { name: "Cancel edit" })).toHaveLength(0);
    fireEvent.click(view.getByRole("button", { name: "Edit First desk" }));
    expect(view.getByText("Edit First desk")).toBeTruthy();
    expect(view.getByRole("button", { name: "Cancel edit" })).toBeTruthy();
    expect(view.queryByText(/will match no messages until categories are selected/)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Save responsibility" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes).toEqual([
      { url: "/api/v1/briefing/responsibilities/desk%2Fa", method: "PATCH" },
    ]);
    await waitFor(() => expect(view.getByText("Add a responsibility")).toBeTruthy());
  } finally {
    close();
    fetch.mockRestore();
  }
});
