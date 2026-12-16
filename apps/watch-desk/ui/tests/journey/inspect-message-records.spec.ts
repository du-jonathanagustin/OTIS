import { interceptRead, outage, retryRead, sourcePath } from "./source-reads";
import { readFileSync } from "node:fs";
import { expectRawMeridianRecord } from "./current-assertions";
import { DeskNavigation } from "./pages/navigation";
import { MessageRecordsPage } from "./pages/messages";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";

test("search and inspect traceable messages across screens", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/inspect-message-records.json", storyId: "inspect-message-records" });
  try {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(stack.url);
    const messages = new MessageRecordsPage(page);
    await new DeskNavigation(page).openMessages();
    const search = messages.search;
    await search.focus();
    await page.keyboard.type("Wardroom");
    await expect(messages.resultCount).toHaveText(/^1 (?:records|top matches)$/);
    await expect(messages.resultCount).toBeVisible();
    await expect(messages.records).toHaveCount(1);
    await messages.openRecord("Fictional Meridian daily activities");
    await expect(page).toHaveURL(url => url.searchParams.get("record") === "FICTIONAL-MERIDIAN-001");
    const reader = messages.selected;
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/inspect-message-records.json", import.meta.url), "utf8"));
    const source = fixture.message_records[0];
    expect(source.source_message_id).toBe("FICTIONAL-MERIDIAN-001");
    await messages.showTab("Raw message");
    await expect(messages.rawText).toContainText("FICTIONAL / ILLUSTRATIVE ONLY — NOT VALIDATED USMTF");
    await expectRawMeridianRecord(messages, source.raw_text);
    await page.reload();
    await expect(reader.getByRole("heading", { name: "Fictional Meridian daily activities" })).toBeVisible();
    await messages.showTab("Parsed Message");
    await expect(reader.getByRole("heading", { name: "Fictional equipment check" })).toBeVisible();
    await expect(reader.getByRole("heading", { name: "Fictional departure" })).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).click();
    await messages.openRecord("Fictional Meridian replenishment revision");
    await expect(page).toHaveURL(url => url.searchParams.get("record") === "FICTIONAL-MERIDIAN-004");
    await expect(reader.getByText(/Prior: 2026-11-04 13:00 UTC → Unavailable/)).toBeVisible();
    await expect(reader.getByRole("button", { name: "Summarize" })).toBeDisabled();
    await stack.screenshot({ page, deliverable: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await messages.openRecord("Fictional Meridian unresolved inspection");
    await expect(page).toHaveURL(url => url.searchParams.get("record") === "FICTIONAL-MERIDIAN-005");
    await expect(reader.getByText(/Needs review —/)).toBeVisible();
    await reader.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await stack.screenshot({ page, deliverable: true, name: "journey-mobile-dark" });
    // direct-url: the reader contract explicitly supports cold links and opaque Calendar returns.
    await page.goto(`${stack.url}/messages?record=unknown&returnTo=${encodeURIComponent("/calendar?date=2026-11-04&view=month&q=watch")}`); // direct-url: verify cold message links with an opaque Calendar return.
    await expect(page.getByRole("heading", { name: "Message record not found" })).toBeVisible();
    await expect(messages.calendarLink).toHaveAttribute("href", "/calendar?date=2026-11-04&view=month&q=watch");
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

test("empty message list and outage both recover five records on retry", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/inspect-message-records.json", storyId: "inspect-message-records" });
  try {
    const messages = new MessageRecordsPage(page);
    const empty = await interceptRead(page, stack.url, "list", route => route.fulfill({
      json: { messages: [], meta: { totalRecords: 0, totalPages: 0, countScope: "records" } },
    }));
    // direct-url: isolate an empty list from the separate missing-record Retry action.
    await page.goto(`${stack.url}/messages`);
    await expect(page.getByRole("heading", { name: "No Message records available" })).toBeVisible();
    await empty();
    await retryRead(page, "list");
    await expect(messages.resultCount).toHaveText("5 records");
    await expect(messages.resultCount).toBeVisible();
    await expect(messages.records).toHaveCount(5);
    await stack.expectBrowserHTTPError({ path: sourcePath("list"), status: 503, reason: "Verify reader outage and retry" });
    const restore = await interceptRead(page, stack.url, "list", outage);
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("Message records could not be loaded. Controlled outage No schedule data is confirmed.", { timeout: 15000 });
    await restore();
    await retryRead(page, "list");
    await expect(messages.resultCount).toHaveText("5 records");
    await expect(messages.resultCount).toBeVisible();
    await expect(messages.records).toHaveCount(5);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

// The handoff still calls for source-line highlighting. Plain text alone cannot satisfy it.
test("raw source highlights the lines supporting time and location", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/inspect-message-records.json" });
  try {
    // direct-url: a known record isolates highlighting from search and summary availability.
    await page.goto(`${stack.url}/messages?record=FICTIONAL-MERIDIAN-001`);
    const messages = new MessageRecordsPage(page);
    await messages.showTab("Raw message");
    await expect(messages.rawText).toContainText("Briefing: 04 NOV 2026 0800–0830 UTC; Wardroom");
    const highlights = messages.selected.getByText("Time / Location", { exact: true }).filter({ visible: true });
    await expect(highlights).not.toHaveCount(0);
    await stack.assertNoServerErrors();
  } finally {
    await stack.teardown();
  }
});
