import "../route-registry";
import { expect, spyOn, test } from "bun:test";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { AppService } from "../gen/app/v1/app_pb";
import { renderWithProviders } from "../test-utils/render";
import { WatchContextHeader } from "../components/watch-context-header";
import type { ContextResponse, ContextUpdate } from "../components/watch-context";
import Settings from "./watch-settings";

function setup(
  role = "admin",
  denyWrites = false,
  missingSources = false,
  demo = true,
  indexedCommands: string[] = [],
  overrides: Partial<ContextResponse> = {},
  offlineRoster = false
) {
  const source = {
    messageKey: `sha256:${"a".repeat(64)}@fictional-r1`,
    auditId: "fictional-audit",
    setId: "EXER",
    recordedAt: "2026-11-05T00:00:00Z",
    startByte: 10,
    endByte: 20,
    lineStart: 2,
    lineEnd: 2,
  };
  const data: ContextResponse = {
    context: {
      ownShipId: demo ? "demo-meridian" : "",
      shipName: "",
      operationName: "",
      groupCommand: "",
      defaultShips: demo ? ["unit:demo-meridian", "unassigned:"] : ["unassigned:"],
      turnoverUtc: ["0000Z", "0400Z"],
    },
    demoRoster: demo,
    confirmations: {},
    updatedBy: null,
    updatedAt: null,
    canEdit: role === "admin",
    suggestions: [
      {
        id: "context:fictional-copper",
        field: "operationName",
        values: ["FICTIONAL COPPER"],
        sources: missingSources
          ? undefined
          : [
              source,
              {
                ...source,
                messageKey: `sha256:${"b".repeat(64)}@fictional-r1`,
                auditId: "fictional-other",
              },
            ],
      },
    ],
    suggestionState: "available",
    suggestionsLimited: false,
    suggestionScope: "Bounded fictional metadata",
    defaultsSource: "fictional config",
    ...overrides,
  };
  const requests: ContextUpdate[] = [];
  const optionReads: string[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (
      offlineRoster &&
      (String(url).endsWith("/settings/options") || String(url).endsWith("/commands/list"))
    )
      return Response.json({ message: "unavailable" }, { status: 503 });
    if (String(url).endsWith("/settings/options")) {
      optionReads.push(String(url));
      return Response.json({ commands: indexedCommands, aiEndpoints: [], secretRefs: [] });
    }
    if (String(url).endsWith("/commands/list"))
      return Response.json({
        commands: demo
          ? [
              {
                id: "demo-meridian",
                name: "USS Meridian",
                shortLabel: "MERIDIAN",
                group: "Fictional",
                colorIndex: 0,
                isOwnShip: true,
              },
            ]
          : [],
        source: "fictional test config",
        version: "test",
        provenance: "fictional test",
        assignmentEnabled: demo,
        defaultShips: data.context.defaultShips,
      });
    if (String(url).endsWith("/watch-context/update")) {
      const request: ContextUpdate = JSON.parse(String(init?.body));
      requests.push(request);
      if (denyWrites)
        return Response.json(
          { code: "permission_denied", message: "Platform administrator permission is required" },
          { status: 403 }
        );
      if (request.suggestionId) {
        if (request.dismiss) data.suggestions = [];
        else {
          data.context.operationName = "FICTIONAL COPPER";
          data.confirmations.operationName = {
            actor: "dev-admin",
            recordedAt: source.recordedAt,
            sources: [source],
            confirmedHideUnassigned: false,
          };
        }
      } else
        for (const change of request.changes ?? []) {
          if (change.field === "defaultShips" || change.field === "turnoverUtc")
            data.context[change.field] = change.values;
          else data.context[change.field] = change.values[0];
        }
      data.updatedBy = "dev-admin";
      data.updatedAt = source.recordedAt;
      return Response.json(data);
    }
    if (String(url).endsWith("/watch-context/get")) return Response.json(data);
    throw new Error("Unexpected test request");
  });
  const transport = createRouterTransport((router) =>
    router.service(AppService, {
      getIdentity: () => ({
        username: role === "admin" ? "dev-admin" : "dev-user",
        role,
        email: "fictional@invalid",
      }),
    })
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={client}>
        <WatchContextHeader />
        <Settings />
      </QueryClientProvider>
    </TransportProvider>,
    { route: "/watch-settings?returnTo=%2Fcalendar%3Fdate%3D2026-11-05%26shipLayout%3Dside" }
  );
  return {
    view,
    requests,
    optionReads,
    loseRoster: () => {
      offlineRoster = true;
    },
    client,
    close: () => {
      view.unmount();
      client.clear();
      fetch.mockRestore();
    },
  };
}

test("demo-off header and Settings do not imply a fictional own ship", async () => {
  const { view, client, optionReads, close } = setup("viewer", false, false, false, [
    "INDEXED COMMAND",
  ]);
  try {
    await waitFor(() =>
      expect(
        view.getByRole("link", { name: "Own ship not set · Operation not set · Defaults" })
      ).toBeTruthy()
    );
    await waitFor(() => expect(client.isFetching()).toBe(0));
    const header = view.getByRole("link", { name: /Own ship not set/ });
    expect(header.title).toContain("Defaults: fictional config");
    expect(
      new URL(header.getAttribute("href")!, "http://localhost").searchParams.get("returnTo")
    ).toBe("/calendar?date=2026-11-05&shipLayout=side");
    expect(view.queryByRole("option", { name: "USS Meridian" })).toBeNull();
    expect(view.queryByText(/Unconfirmed demo defaults/)).toBeNull();
    expect(view.queryByRole("option", { name: "INDEXED COMMAND" })).toBeNull();
    expect(optionReads).toEqual([]);
  } finally {
    close();
  }
});

test("Use sends only a group ID and renders confirmed context/citations; Dismiss removes the group", async () => {
  const { view, requests, close } = setup();
  try {
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Use FICTIONAL COPPER" })).not.toBeDisabled()
    );
    expect(view.getByRole("option", { name: "USS Meridian" })).toBeTruthy();
    expect(view.getByText("+1 more sources")).toBeTruthy();
    const source = view.getAllByRole("link", { name: /EXER · sha256:/ })[0];
    expect(
      new URL(source.getAttribute("href")!, "http://localhost").searchParams.get("record")
    ).toBe(`sha256:${"a".repeat(64)}@fictional-r1`);
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Use FICTIONAL COPPER" }));
    });
    await waitFor(() =>
      expect(view.getByLabelText("Operation / exercise")).toHaveValue("FICTIONAL COPPER")
    );
    expect(requests[0]).toEqual({ suggestionId: "context:fictional-copper" });
    expect(view.getByText(/matches current/)).toBeTruthy();
    expect(view.getByText(/Confirmed by dev-admin/)).toBeTruthy();
    expect(view.queryByText(/Manual entry/)).toBeNull();
    expect(view.getByText(/Last update: dev-admin/)).toBeTruthy();
    expect(view.getByRole("link", { name: /USS Meridian · FICTIONAL COPPER/ })).toBeTruthy();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Dismiss FICTIONAL COPPER" }));
    });
    await waitFor(() =>
      expect(view.queryByRole("button", { name: "Use FICTIONAL COPPER" })).toBeNull()
    );
    expect(view.getByText(/No suggestions in the returned metadata/)).toBeTruthy();
    expect(requests[1]).toEqual({ suggestionId: "context:fictional-copper", dismiss: true });
  } finally {
    close();
  }
});

test("one save batches changed fields; Cancel resets without a write", async () => {
  const { view, requests, close } = setup();
  try {
    await waitFor(() => expect(view.getByLabelText("Display ship name")).not.toBeDisabled());
    expect(view.getAllByRole("button", { name: "Save settings" })).toHaveLength(1);
    expect(view.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await act(async () => {
      fireEvent.change(view.getByLabelText("Display ship name"), { target: { value: "DISPLAY" } });
      fireEvent.change(view.getByLabelText("Group / command"), { target: { value: "GROUP" } });
      fireEvent.change(view.getByLabelText("UTC watch turnovers"), {
        target: { value: "0000Z, 0600Z" },
      });
    });
    expect(view.getByText("Unsaved changes")).toBeTruthy();
    expect(view.getByRole("button", { name: "Use FICTIONAL COPPER" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Save settings" }));
    });
    await waitFor(() => expect(view.getByText("No unsaved changes")).toBeTruthy());
    expect(requests).toEqual([
      {
        changes: [
          { field: "shipName", values: ["DISPLAY"] },
          { field: "groupCommand", values: ["GROUP"] },
          { field: "turnoverUtc", values: ["0000Z", "0600Z"] },
        ],
      },
    ]);
    await act(async () => {
      fireEvent.change(view.getByLabelText("Display ship name"), {
        target: { value: "discard me" },
      });
    });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Cancel changes" }));
    });
    expect(view.getByLabelText("Display ship name")).toHaveValue("DISPLAY");
    expect(requests).toHaveLength(1);
  } finally {
    close();
  }
});

test("Unassigned defaults require explicit manual confirmation in the actual request", async () => {
  const { view, requests, close } = setup();
  try {
    await waitFor(() =>
      expect(
        view.getByRole("checkbox", { name: "Unassigned / needs applicability review" })
      ).not.toBeDisabled()
    );
    await act(async () => {
      fireEvent.click(
        view.getByRole("checkbox", { name: "Unassigned / needs applicability review" })
      );
    });
    expect(view.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(
        view.getByRole("checkbox", { name: "I confirm hiding Unassigned from app-wide defaults." })
      );
    });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Save settings" }));
    });
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      changes: [
        { field: "defaultShips", values: ["unit:demo-meridian"], confirmHideUnassigned: true },
      ],
    });
    await waitFor(() =>
      expect(
        view.queryByRole("checkbox", {
          name: "I confirm hiding Unassigned from app-wide defaults.",
        })
      ).toBeNull()
    );
  } finally {
    close();
  }
});

test("user is read-only, missing citation arrays do not crash, and revoked writes retain the draft", async () => {
  const reader = setup("viewer", false, true);
  try {
    await waitFor(() => expect(reader.view.getByText(/Read only/)).toBeTruthy());
    expect(reader.view.getByRole("button", { name: "Save settings" })).toBeDisabled();
    expect(reader.view.getByRole("button", { name: "Use FICTIONAL COPPER" })).toBeDisabled();
    expect(reader.view.getByText("Source unavailable")).toBeTruthy();
    expect(reader.requests).toHaveLength(0);
  } finally {
    reader.close();
  }
  const admin = setup("admin", true);
  try {
    await waitFor(() => expect(admin.view.getByLabelText("Display ship name")).not.toBeDisabled());
    await act(async () => {
      fireEvent.change(admin.view.getByLabelText("Display ship name"), {
        target: { value: "Fictional display override" },
      });
    });
    await act(async () => {
      fireEvent.click(admin.view.getByRole("button", { name: "Save settings" }));
    });
    await waitFor(() =>
      expect(admin.view.getByRole("alert").textContent).toContain("Platform administrator")
    );
    expect(admin.view.getByLabelText("Display ship name")).toHaveValue(
      "Fictional display override"
    );
  } finally {
    admin.close();
  }
});

test("admin selects indexed own ship and defaults without a demo roster", async () => {
  const { view, requests, optionReads, close } = setup("admin", false, false, false, [
    "USS EXAMPLE",
    "CTF 77",
  ]);
  try {
    await waitFor(() => expect(view.getByRole("option", { name: "USS EXAMPLE" })).toBeTruthy());
    expect(view.getByLabelText("Own ship")).not.toBeDisabled();
    await act(async () => {
      fireEvent.change(view.getByLabelText("Own ship"), { target: { value: "USS EXAMPLE" } });
      fireEvent.click(view.getByRole("checkbox", { name: "USS EXAMPLE" }));
    });
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Save settings" })));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      changes: [
        { field: "ownShipId", values: ["USS EXAMPLE"] },
        { field: "defaultShips", values: ["unassigned:", "unit:USS EXAMPLE"] },
      ],
    });
    expect(optionReads).toEqual(["/api/v1/settings/options"]);
    await waitFor(() => expect(view.getByLabelText("Own ship")).toHaveValue("USS EXAMPLE"));
    fireEvent.click(view.getByRole("button", { name: "Refresh context and suggestions" }));
    await waitFor(() => expect(optionReads).toHaveLength(2));
    expect(view.queryByRole("option", { name: "USS Meridian" })).toBeNull();
  } finally {
    close();
  }
});

test("manual fields keep distinct help and limits when suggestions are unavailable", async () => {
  const { view, close } = setup("admin", false, false, true, [], {
    suggestionState: "unavailable",
    suggestions: [],
    suggestionsLimited: true,
    confirmations: {
      shipName: {
        actor: "admin",
        recordedAt: "2026-11-05T00:00:00Z",
        confirmedHideUnassigned: false,
        sources: [],
      },
    },
  });
  try {
    await view.findByText(/Source suggestions unavailable/);
    expect(view.queryByText(/No suggestions in the returned metadata/)).toBeNull();
    expect(view.getByText(/Limited results/)).toBeTruthy();
    expect(view.getByText(/Manual entry/)).toBeTruthy();
    expect(view.getByLabelText("Group / command")).toHaveAttribute("maxlength", "128");
    expect(view.getByLabelText("UTC watch turnovers")).toHaveAttribute("maxlength", "192");
    expect(view.getByText(/Display override only/)).toBeTruthy();
    expect(view.getByText(/Comma-separated UTC values/)).toBeTruthy();
    expect(view.getByText(/Applied explicitly with/)).toBeTruthy();
  } finally {
    close();
  }
});

test("two distinct operation suggestions require an explicit choice", async () => {
  const suggestions: ContextResponse["suggestions"] = ["A", "B"].map((id) => ({
    id,
    field: "operationName",
    values: [id],
    sources: [],
  }));
  const { view, requests, close } = setup("admin", false, false, true, [], { suggestions });
  try {
    await view.findByText(/Conflicting source values/);
    expect(view.getByLabelText("Operation / exercise")).toHaveValue("");
    expect(requests).toEqual([]);
  } finally {
    close();
  }
});

test("changing ship selections resets a prior hide confirmation", async () => {
  const { view, close } = setup();
  try {
    const unassigned = await view.findByRole("checkbox", { name: /Unassigned \/ needs/ });
    await waitFor(() => expect(unassigned).not.toBeDisabled());
    fireEvent.click(unassigned);
    const confirmation = view.getByRole("checkbox", { name: /I confirm hiding/ });
    fireEvent.click(confirmation);
    expect(confirmation).toBeChecked();
    fireEvent.click(view.getByRole("checkbox", { name: "USS Meridian" }));
    expect(confirmation).not.toBeChecked();
  } finally {
    close();
  }
});

test("unavailable rosters lock ship selection but leave manual context editable", async () => {
  const { view, client, close } = setup("admin", false, false, true, [], {}, true);
  try {
    await view.findByLabelText("Own ship");
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(view.getByLabelText("Own ship").closest("fieldset")).toBeDisabled();
    expect(
      view.container.querySelector(".context-ship-options")?.closest("fieldset")
    ).toBeDisabled();
    const operation = view.getByLabelText("Operation / exercise");
    expect(operation.closest("fieldset")).toBeEnabled();
    fireEvent.change(operation, { target: { value: "Example" } });
    expect(view.getByRole("button", { name: "Save settings" })).toBeEnabled();
  } finally {
    close();
  }
});

for (const field of ["own ship", "default ships"]) {
  test("unsaved " + field + " cannot be submitted after command options fail", async () => {
    const { view, client, loseRoster, close } = setup();
    try {
      await view.findByLabelText("Own ship");
      await waitFor(() => expect(client.isFetching()).toBe(0));
      if (field === "own ship")
        fireEvent.change(view.getByLabelText("Own ship"), { target: { value: "" } });
      else fireEvent.click(view.getByRole("checkbox", { name: "USS Meridian" }));
      const save = view.getByRole("button", { name: "Save settings" });
      expect(save).toBeEnabled();
      loseRoster();
      await act(async () => {
        await client.refetchQueries();
      });
      await view.findByText("Command options unavailable.");
      expect(save).toBeDisabled();
    } finally {
      close();
    }
  });
}
