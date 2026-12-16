import { MessageRecordsPage } from "./pages/messages";
import { CalendarPage } from "./pages/calendar";
import { interceptRead, outage, retryRead, sourcePath } from "./source-reads";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";
import { calendarEvent, expectMonthGrid } from "./calendar-assertions";

test("month projection and source round trip", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/read-the-daily-ship-schedule.json", storyId: "explore-the-monthly-ship-schedule" });
  try {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.emulateMedia({ colorScheme: "light" });
    const desk = new CalendarPage(page);
    const records = new MessageRecordsPage(page);
    await page.goto(`${stack.url}/calendar?date=2026-11-04&interval=30&hours=6-12&q=fictional`); // direct-url: exercise persisted non-default calendar context with a query matching the fixture
    await desk.showView("Month");
    const date = desk.utcDate;
    await expectMonthGrid(page, 2026, 11, 30);
    await expect(page.locator(".rbc-month-view").getByRole("link", { name: "Fictional crew briefing, source record", exact: true })).toBeVisible();
    const monthEnd = calendarEvent(page, "Fictional month-end watch", ".rbc-month-view");
    await expect(monthEnd).toContainText("Continues later");
    await expect(calendarEvent(page, "Fictional inspection — needs review", ".rbc-month-view")).toHaveCount(0);
    const more = page.locator(".rbc-month-view .rbc-show-more").first();
    await expect(more).toBeVisible();
    // Visibility alone misses overflow:hidden clipping. Assert containment and hit testing.
    expect(await more.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const row = button.closest(".rbc-month-row")!.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return box.top >= row.top && box.bottom <= row.bottom && !!hit && button.contains(hit);
    })).toBe(true);
    await more.click();
    await expect(calendarEvent(page, "Fictional revised replenishment", ".rbc-overlay")).toContainText("Revised");
    await page.keyboard.press("Escape");
    await expect(page.locator(".rbc-overlay")).toHaveCount(0);
    await stack.screenshot({ page, deliverable: true });
    const day = page.getByRole("button", { name: "Open 2026-11-05 in Day view" });
    await day.focus(); await page.keyboard.press("Enter");
    await expect(date).toHaveValue("2026-11-05");
    await expect(desk.button("Day")).toHaveAttribute("aria-pressed", "true");
    await desk.showView("Month");
    const url = page.url();
    await more.click();
    await calendarEvent(page, "Fictional night watch", ".rbc-overlay").click();
    await page.reload();
    await records.returnToCalendar();
    await expect(page).toHaveURL(url);
    await expect(desk.interval).toHaveValue("30");
    await expect(desk.visibleHours("UTC")).toHaveValue("6-12");
    await desk.move("Next", "month");
    await expect(date).toHaveValue("2026-12-01");
    await expectMonthGrid(page, 2026, 12, 31);
    await expect(monthEnd).toContainText("Continues from earlier");
    await desk.move("Next", "month");
    await expect(date).toHaveValue("2027-01-01");
    await desk.move("Previous", "month");
    await expect(date).toHaveValue("2026-12-01");
    for (const [value, days] of [["2025-02-28",28],["2024-02-29",29],["2026-04-30",30],["2026-12-31",31]] as const) {
      await date.fill(value);
      await expectMonthGrid(page, Number(value.slice(0, 4)), Number(value.slice(5, 7)), days);
    }
    await date.fill("2026-11-04");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator(".calendar-scroll").scrollIntoViewIfNeeded();
    await stack.screenshot({ page, deliverable: true, name: "month-mobile-dark" });
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

test("month calendar distinguishes an empty timeline from a failed read and recovers", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/read-the-daily-ship-schedule.json", storyId: "explore-the-monthly-ship-schedule" });
  try {
    await page.setViewportSize({width: 390, height: 844});
    await page.emulateMedia({ colorScheme: "dark" });
    const empty = await interceptRead(page, stack.url, "timeline", route => route.fulfill({
      json: { messages: [], meta: { dataset: "canonical", timelineItems: [], reviewItems: [], currentEvents: [] } },
    }));
    // direct-url: the empty response must be the first snapshot for this view.
    await page.goto(stack.url + "/calendar?date=2026-11-04&view=month");
    // Keep the historical empty-state contract visible even if it fails before the retry.
    await expect.soft(page.getByRole("heading", { name: "Schedule data unavailable" })).toBeVisible();
    await empty();
    await stack.expectBrowserHTTPError({ path: sourcePath("timeline"), status: 503, reason: "month calendar outage" });
    const restore = await interceptRead(page, stack.url, "timeline", outage);
    await page.reload();
    const error = page.getByRole("alert").filter({ hasText: "Calendar could not be loaded" });
    await expect(error).toContainText("Calendar could not be loaded. Controlled outage", { timeout: 15000 });
    await restore();
    await retryRead(page, "timeline");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(new CalendarPage(page).scrollRegion).toBeVisible();
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});
