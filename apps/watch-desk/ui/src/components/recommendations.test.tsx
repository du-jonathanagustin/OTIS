import { expect, spyOn, test } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders, testSession } from "../test-utils/render";
import { InterestEditor, Recommendations } from "./recommendations";
import { SessionContext } from "./session";

test("saving interests sends only the current account's topics and description", async () => {
  const requests: unknown[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    expect(String(path)).toBe("/api/v1/account/interests");
    expect(init?.method).toBe("PATCH");
    const data = JSON.parse(String(init?.body));
    requests.push(data);
    return Response.json(data);
  });
  try {
    const view = renderWithProviders(<InterestEditor />);
    fireEvent.change(view.getByLabelText("Topics"), { target: { value: "books, meetings" } });
    fireEvent.change(view.getByLabelText(/Describe what/), { target: { value: "Library" } });
    fireEvent.click(view.getByRole("button", { name: "Save interests" }));
    await waitFor(() =>
      expect(requests).toEqual([{ tags: ["books", "meetings"], description: "Library" }]),
    );
    expect(await view.findByText("Interests saved.")).toBeTruthy();
  } finally {
    fetch.mockRestore();
  }
});

test("live recommendations are opt-in and link to the exact returned revision", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ items: [{ messageKey: "test@r2", title: "Book club" }] }),
  );
  try {
    const view = renderWithProviders(<Recommendations />);
    expect(fetch).not.toHaveBeenCalled();
    const session = { ...testSession, interests: { tags: ["books"], description: "" } };
    view.rerender(
      <SessionContext.Provider
        value={{
          session,
          refresh: async () => {},
          saveSettings: async () => {},
          logout: async () => {},
        }}
      >
        <Recommendations />
      </SessionContext.Provider>,
    );
    expect((await view.findByRole("link", { name: "Book club" })).getAttribute("href")).toBe(
      "/messages?record=test%40r2",
    );
    view.rerender(<Recommendations />);
    expect(view.queryByText("Book club")).toBeNull();
  } finally {
    fetch.mockRestore();
  }
});
