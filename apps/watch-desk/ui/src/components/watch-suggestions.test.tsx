import { expect, spyOn, test } from "bun:test";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders } from "../test-utils/render";
import { settingsRequest } from "./settings-data";
import { WatchSuggestions } from "./watch-suggestions";

for (const status of [200, 503]) {
  test(
    "suggestion denial invalidates a pending write even after recovery (" + status + ")",
    async () => {
      const client = new QueryClient();
      const save = Promise.withResolvers<Response>();
      const data = {
        state: "available",
        revision: "r1",
        suggestions: [
          {
            id: "one",
            values: ["Exercise"],
            sources: [{ messageKey: "one@r1", setId: "NARR", lineStart: 1, lineEnd: 1 }],
          },
        ],
      };
      const fetch = spyOn(globalThis, "fetch").mockImplementation(async (url) =>
        String(url).endsWith("/use-suggestion") ? save.promise : Response.json(data)
      );
      let saved = false;
      const view = renderWithProviders(
        <QueryClientProvider client={client}>
          <WatchSuggestions
            active
            current=""
            revision="r1"
            dirty={false}
            onSaved={() => {
              saved = true;
            }}
          />
        </QueryClientProvider>
      );
      try {
        const button = await view.findByRole("button", { name: "Use Exercise" });
        fireEvent.click(button);
        expect(button).toBeDisabled();
        const key = client
          .getQueryCache()
          .find({ queryKey: ["settings", "suggestions"], exact: false })!.queryKey;
        act(() => {
          client.setQueryData(key, data);
        });
        expect(button).toBeDisabled();
        act(() => {
          client.setQueryData(key, null);
          client.setQueryData(key, data);
        });
        await waitFor(() =>
          expect(view.getByRole("button", { name: "Use Exercise" })).toBeEnabled()
        );
        await act(async () => {
          save.resolve(Response.json({ message: "Previous write failed" }, { status }));
          await save.promise;
        });
        expect(saved).toBe(false);
        expect(view.queryByRole("alert")).toBeNull();
      } finally {
        view.unmount();
        client.clear();
        fetch.mockRestore();
      }
    }
  );
}

test("a denied settings read clears only its own snapshot", async () => {
  const client = new QueryClient();
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({}, { status: 403 })
  );
  const key = ["settings", "suggestions", "current"];
  const other = ["settings", "suggestions", "other"];
  try {
    client.setQueryData(key, "old");
    client.setQueryData(other, "retained");
    await expect(
      client.fetchQuery({
        queryKey: key,
        retry: false,
        queryFn: (context) => settingsRequest("suggestions", {}, context),
      })
    ).rejects.toThrow("Settings access denied");
    expect(client.getQueryData(key)).toBeNull();
    expect(client.getQueryData(other)).toBe("retained");
  } finally {
    client.clear();
    fetch.mockRestore();
  }
});
