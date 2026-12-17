import { expect, spyOn, test } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../test-utils/render";
import { MessageSummary } from "./message-summary";

test("summary requests only the selected revision and never shows late results on another", async () => {
  let release!: (response: Response) => void;
  const calls: string[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const { key, generate } = JSON.parse(String(init?.body)) as { key: string; generate: boolean };
    calls.push(key);
    if (key === "new") return Response.json({ status: "unconfigured" });
    if (generate)
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    return Response.json({ status: "stale" });
  });
  try {
    const view = renderWithProviders(<MessageSummary key="old" source="old" />);
    expect(await view.findByText("Summary out of date.")).toBeTruthy();
    fireEvent.click(await view.findByRole("button", { name: "Summarize" }));
    await waitFor(() => expect(calls).toEqual(["old", "old"]));
    expect(view.getByRole("button", { name: "Summarizing…" }).hasAttribute("disabled")).toBe(true);
    view.rerender(<MessageSummary key="new" source="new" />);
    release(Response.json({ status: "ready", summary: { text: "Old response" } }));
    expect((await view.findByRole("link", { name: "Settings" })).getAttribute("href")).toBe(
      "/account?settings=ai"
    );
    expect(view.queryByText("Old response")).toBeNull();
  } finally {
    fetch.mockRestore();
  }
});

test("failed generation can be retried and stored output is plain text with a truncation warning", async () => {
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (_, init) =>
    Response.json(
      JSON.parse(String(init?.body)).generate
        ? {
            status: "ready",
            summary: {
              text: "<img> Library meeting at 1100Z, room unconfirmed.",
              truncated: true,
              model: "local-v1",
            },
          }
        : { status: "failed" }
    )
  );
  try {
    const view = renderWithProviders(<MessageSummary source="sample" />);
    expect((await view.findByRole("alert")).textContent).toContain("Summary unavailable.");
    fireEvent.click(await view.findByRole("button", { name: "Retry summary" }));
    const section = await view.findByRole("region", { name: "AI-generated summary" });
    expect(section.textContent).toContain("1100Z, room unconfirmed");
    expect(section.textContent).toContain("shortened");
    expect(section.querySelector("img")).toBeNull();
  } finally {
    fetch.mockRestore();
  }
});
