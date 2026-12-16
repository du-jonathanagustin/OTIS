import { interceptRead, outage, retryRead, sourcePath } from "./source-reads";
import { CalendarPage } from "./pages/calendar";
import { MessageRecordsPage } from "./pages/messages";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";
import { calendarEvent, expectDayGeometry } from "./calendar-assertions";

test("read the daily ship schedule and return from its source", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/read-the-daily-ship-schedule.json", storyId: "read-the-daily-ship-schedule" });
  try {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(stack.url);
    const calendar = new CalendarPage(page);
    const messages = new MessageRecordsPage(page);
    const date = calendar.utcDate;
    const interval = page.getByRole("combobox", { name: /^Grid interval/ });
    const hours = page.getByRole("combobox", { name: /^Visible hours \(UTC\)/ });
    await date.fill("2026-11-04");
    await expect(page.getByRole("heading", { name: /Wednesday, 4 November 2026/ })).toBeVisible();

    async function expectGeometry(id: number, top: number, height: number) {
      const titles: Record<number, string> = { 1: "Fictional crew briefing", 2: "Fictional equipment check", 5: "Fictional night watch" };
      await expectDayGeometry(page, titles[id], top, height);
    }

    await expectGeometry(1, 8 / 24, 0.5 / 24);
    await expectGeometry(2, 8.25 / 24, 0.75 / 24);
    await expectGeometry(5, 23.5 / 24, 0.5 / 24);
    const nightWatch = calendarEvent(page, "Fictional night watch");
    await expect(nightWatch).toContainText("Continues later");
    await expect(calendarEvent(page, "Fictional inspection — needs review")).toHaveCount(0);
    await interval.selectOption("30");
    await expect(interval).toHaveValue("30");
    await expectGeometry(1, 8 / 24, 0.5 / 24);
    await expectGeometry(2, 8.25 / 24, 0.75 / 24);
    await expectGeometry(5, 23.5 / 24, 0.5 / 24);
    await stack.screenshot({ page, deliverable: true });

    await calendar.move("Next", "day");
    await expect(date).toHaveValue("2026-11-05");
    await hours.selectOption("0-6");
    await page.goto(`${page.url()}&q=watch`); // direct-url: verify the reload-safe calendar state contract preserves an existing search query.
    await expect(hours).toHaveValue("0-6");
    await expectGeometry(5, 0, 1.5 / 6);
    await expect(nightWatch).toContainText("Continues from earlier");
    await expect(nightWatch).not.toContainText("Continues later");
    const calendarURL = page.url();
    await nightWatch.click();
    const reader = messages.selected;
    await expect(reader.getByRole("heading", { name: "Fictional Meridian overnight watches" })).toBeVisible();
    await page.reload();
    await expect(reader.getByRole("heading", { name: "Fictional Meridian overnight watches" })).toBeVisible();
    await messages.returnToCalendar();
    await expect(page).toHaveURL(calendarURL);
    await expect(date).toHaveValue("2026-11-05");
    await expect(interval).toHaveValue("30");
    await expect(hours).toHaveValue("0-6");
    await expectGeometry(5, 0, 1.5 / 6);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(nightWatch).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await nightWatch.scrollIntoViewIfNeeded();
    await stack.screenshot({ page, deliverable: true, name: "journey-mobile-dark" });
    await calendar.move("Previous", "day");
    await expect(date).toHaveValue("2026-11-04");
    await expect(page.getByRole("heading", { name: "No timed events in this window" })).toBeVisible();
    await calendar.button("Today").click();
    expect([new Date().toISOString().slice(0, 10)]).toContain(await date.inputValue());
    await calendar.button("Next day").focus();
    await expect(calendar.button("Next day")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(date).toHaveValue(new Date(Date.parse(new Date().toISOString().slice(0, 10)) + 86400000).toISOString().slice(0, 10));
    await stack.assertNoServerErrors();
  } finally {
    await stack.teardown();
  }
});

test("day calendar distinguishes an empty timeline from a failed read and recovers", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/read-the-daily-ship-schedule.json", storyId: "read-the-daily-ship-schedule" });
  try {
    await page.setViewportSize({width: 390, height: 844});
    await page.emulateMedia({ colorScheme: "dark" });
    const empty = await interceptRead(page, stack.url, "timeline", route => route.fulfill({
      json: { messages: [], meta: { dataset: "canonical", timelineItems: [], reviewItems: [], currentEvents: [] } },
    }));
    // direct-url: the empty response must be the first snapshot for this view.
    await page.goto(stack.url + "/calendar?date=2026-11-04&view=day");
    // Keep the historical empty-state contract visible even if it fails before the retry.
    await expect.soft(page.getByRole("heading", { name: "Schedule data unavailable" })).toBeVisible();
    await empty();
    await stack.expectBrowserHTTPError({ path: sourcePath("timeline"), status: 503, reason: "day calendar outage" });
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
