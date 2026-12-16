import { interceptRead, outage, retryRead, sourcePath } from "./source-reads";
import { MessageRecordsPage } from "./pages/messages";
import { CalendarPage } from "./pages/calendar";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";
import { calendarEvent, expectCalendarSections } from "./calendar-assertions";

test("shared search, upcoming chronology and source round trip", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/find-upcoming-events-and-review-gaps.json", storyId: "find-upcoming-events-and-review-gaps" });
  try {
    await page.clock.setFixedTime(new Date("2026-11-04T07:00:00Z"));
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(stack.url);
    const calendar = new CalendarPage(page);
    const messages = new MessageRecordsPage(page);
    const { search } = calendar;
    const upcoming = calendar.upcoming;
    await expect(upcoming.getByRole("listitem")).toHaveCount(5);
    await expect(upcoming.getByRole("listitem").first()).toContainText("Fictional briefing");
    await expect(upcoming.getByRole("listitem").last()).toContainText("Fictional exercise");
    await expect(upcoming).toContainText("Location unavailable");
    await expect(upcoming).toContainText("Revised");
    await expect(upcoming.getByRole("listitem").first()).toContainText("Wardroom");
    await expect(upcoming.getByRole("listitem").first()).toContainText("2026-11-04 08:00 UTC");
    await search.fill("COPPER LANTERN");
    await expect(upcoming.getByRole("listitem")).toHaveCount(5);
    await expect(calendarEvent(page, "Fictional revised replenishment")).toHaveCount(0);
    await calendar.showView("Month");
    await expect(calendarEvent(page, "Fictional night watch", ".rbc-month-view")).toBeVisible();
    await calendar.showView("Day");
    await calendar.interval.selectOption("30");
    await calendar.visibleHours("UTC").selectOption("6-12");
    const context = page.url();
    await upcoming.getByRole("link", { name: "Fictional equipment check", exact: true }).click();
    await expect(page).toHaveURL(/record=FICTIONAL-001/);
    await messages.returnToCalendar();
    await expect(page).toHaveURL(context);
    await search.fill("pending coordination");
    await expect(page.getByRole("region", { name: "Needs review" })).toHaveCount(0);
    await expect(upcoming).toContainText("No upcoming timed events");
    await expect(calendarEvent(page, "Fictional inspection")).toHaveCount(0);
    await search.fill("not-present-anywhere");
    await expect(page.getByRole("heading", { name: "No matching schedules" })).toBeVisible();
    await search.fill("");
    await expect(upcoming.getByRole("listitem")).toHaveCount(5);
    await calendar.utcDate.fill("2027-01-01");
    await expect(page.getByRole("heading", { name: "No timed events in this window" })).toBeVisible();
    await expectCalendarSections(page);
    await page.getByRole("button", { name: "Open available event date" }).click();
    await expect(calendar.utcDate).toHaveValue("2026-11-04");
    await stack.screenshot({ page, deliverable: true });
    await upcoming.scrollIntoViewIfNeeded();
    await stack.screenshot({ page, deliverable: true, name: "journey-upcoming-light" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await search.fill("copper lantern");
    await expect(upcoming.getByRole("listitem")).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await stack.screenshot({ page, deliverable: true, name: "journey-mobile-dark" });
    await upcoming.scrollIntoViewIfNeeded();
    await stack.screenshot({ page, deliverable: true, name: "journey-upcoming-mobile" });
    await upcoming.getByRole("link", { name: "Fictional briefing", exact: true }).click();
    await expect(page).toHaveURL(/record=FICTIONAL-001/);
    await messages.returnToCalendar();
    await expect(search).toHaveValue("copper lantern");
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

test("pending snapshot uses latest query", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/find-upcoming-events-and-review-gaps.json", storyId: "find-upcoming-events-and-review-gaps" });
  try {
    await page.clock.setFixedTime(new Date("2027-01-01T00:00:00Z"));
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const resume = await interceptRead(page, stack.url, "timeline", async (route) => { await pending; await route.continue(); });
    await page.goto(stack.url);
    const calendar = new CalendarPage(page);
    const { search } = calendar;
    await search.fill("copper");
    await expect(search).toHaveValue("copper");
    await search.fill("pending coordination");
    await expect(page.getByRole("status").filter({ hasText: "Loading schedule" })).toBeVisible();
    release();
    await expect(page.getByRole("status").filter({ hasText: "Loading schedule" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Needs review" })).toHaveCount(0);
    await expect(calendarEvent(page, "Fictional briefing")).toHaveCount(0);
    await search.fill("");
    await expect(calendar.upcoming).toContainText("No upcoming timed events available");
    await resume();
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

test("a failed timeline retry never implies success and the next retry recovers", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/find-upcoming-events-and-review-gaps.json", storyId: "find-upcoming-events-and-review-gaps" });
  try {
    const calendar = new CalendarPage(page);
    await page.clock.setFixedTime(new Date("2027-01-01T00:00:00Z"));
    await stack.expectBrowserHTTPError({ path: sourcePath("timeline"), status: 503, reason: "Verify failed refresh and retry" });
    const restore = await interceptRead(page, stack.url, "timeline", outage);
    await page.goto(stack.url);
    await expect(page.getByRole("alert")).toContainText("Calendar could not be loaded", { timeout: 15000 });
    await retryRead(page, "timeline", 503);
    await expect(page.getByRole("alert")).toContainText("Calendar could not be loaded. Controlled outage", { timeout: 15000 });
    await expect(page.getByRole("alert")).not.toContainText("Showing saved schedule");
    await expect(page.getByRole("link", { name: /, source record$/ })).toHaveCount(0);
    await expect(calendar.upcoming).toHaveCount(0);
    await restore();
    await retryRead(page, "timeline");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(calendar.scrollRegion).toBeVisible();
    await expect(calendar.upcoming).toBeVisible();
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

test("unresolved inspection stays off the timeline and links back to its source", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/find-upcoming-events-and-review-gaps.json" });
  try {
    // direct-url: only the unresolved record matches this cold search.
    await page.goto(stack.url + "/calendar?date=2026-11-04&view=day&q=pending+coordination");
    const calendar = new CalendarPage(page);
    await expect(calendar.search).toHaveValue("pending coordination");
    await calendar.reviewSummary.click();
    const item = page.getByRole("listitem").filter({ hasText: "not plotted" });
    await expect(item).toContainText("Review");
    await expect(calendarEvent(page, "Fictional inspection")).toHaveCount(0);
    const url = page.url();
    await item.getByRole("link", { name: "Fictional inspection", exact: true }).click();
    await expect(page).toHaveURL(target => target.searchParams.get("record") === "FICTIONAL-003");
    const messages = new MessageRecordsPage(page);
    await expect(messages.selected.getByRole("heading", { name: "Fictional unresolved inspection" })).toBeVisible();
    await messages.returnToCalendar();
    await expect(page).toHaveURL(url);
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});
