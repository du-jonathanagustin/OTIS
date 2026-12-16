import { expectDayLinkState, expectSearchToDayTraversal } from "./current-assertions";
import { MessageRecordsPage } from "./pages/messages";
import { CalendarPage } from "./pages/calendar";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";
import { expectCalendarSections } from "./calendar-assertions";

test.use({ timezoneId: "America/New_York" });
test("calendar keyboard traversal preserves an explicit interval and search", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/find-upcoming-events-and-review-gaps.json" });
  try {
    // direct-url: verify shared links override display preferences and drop obsolete hours on edit.
    await page.goto(`${stack.url}/calendar?date=2026-11-05&view=day&interval=30&hours=6-12`);
    const calendar = new CalendarPage(page);
    await calendar.search.fill("COPPER LANTERN");
    await expectSearchToDayTraversal(calendar);
    await expectDayLinkState(calendar);
    await page.reload();
    await expectDayLinkState(calendar);
    await stack.assertNoServerErrors();
  } finally {
    await stack.teardown();
  }
});

// The source hint, next-five list, and smaller time window remain open requirements.
test("inline search wraps and retains schedule context", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/find-upcoming-events-and-review-gaps.json", storyId: "align-calendar-search-and-controls" });
  try {
    await page.clock.setFixedTime(new Date("2026-11-04T07:00:00Z"));
    await page.setViewportSize({ width: 1600, height: 1100 });
    await page.goto(stack.url);
    const calendar = new CalendarPage(page);
    const messages = new MessageRecordsPage(page);
    const { search } = calendar;
    const controls = calendar.controls;
    await expect(search).toHaveAttribute("aria-describedby", "schedule-search-hint");
    await expect(page.locator("#schedule-search-hint")).toBeVisible();
    const searchBox = await search.boundingBox();
    for (const control of await controls.locator("button, input, select").all()) {
      const box = (await control.boundingBox())!;
      expect(Math.abs(box.y + box.height - searchBox!.y - searchBox!.height)).toBeLessThan(2);
    }
    await expectSearchToDayTraversal(calendar);
    await calendar.utcDate.fill("2026-11-04");
    await search.fill("COPPER LANTERN");
    const upcoming = calendar.upcoming;
    await expect(upcoming.getByRole("listitem")).toHaveCount(5);
    await calendar.showView("Month");
    await expect(calendar.interval).toBeDisabled();
    await expect(calendar.visibleHours("UTC")).toBeDisabled();
    await calendar.move("Next", "month");
    await calendar.move("Previous", "month");
    await calendar.showView("Day");
    await calendar.button("Today").click();
    await calendar.interval.selectOption("30");
    await calendar.visibleHours("UTC").selectOption("6-12");
    await calendar.button("Local").click();
    const context = page.url();
    await upcoming.getByRole("link", { name: "Fictional equipment check", exact: true }).click();
    await page.reload();
    await messages.returnToCalendar();
    await expect(page).toHaveURL(context);
    await expect(search).toHaveValue("COPPER LANTERN");
    await expect(calendar.interval).toHaveValue("30");
    await expect(calendar.visibleHours("Local")).toHaveValue("6-12");
    await expect(calendar.button("Local")).toHaveAttribute("aria-pressed", "true");
    await search.fill("pending coordination");
    await expect(page.getByRole("region", { name: "Needs review" })).toHaveCount(0);
    await expect(upcoming).toContainText("No upcoming timed events");
    await search.fill("");
    await expectCalendarSections(page);
    await page.emulateMedia({ colorScheme: "light" });
    await search.scrollIntoViewIfNeeded();
    await stack.screenshot({ page, deliverable: true });
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const mode of ["Zulu / UTC", "Local"]) {
        await calendar.button(mode).click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect((await search.boundingBox())!.width).toBeGreaterThanOrEqual(240);
        const boxes = await controls.locator("button, input, select").evaluateAll(elements => elements.map(el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom }; }));
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          expect(a.right <= b.x + 1 || b.right <= a.x + 1 || a.bottom <= b.y + 1 || b.bottom <= a.y + 1).toBe(true);
        }
        await page.emulateMedia({ colorScheme: mode === "Local" ? "dark" : "light" });
        await search.scrollIntoViewIfNeeded();
        await stack.screenshot({ page, deliverable: true, name: `journey-${width}-${mode === "Local" ? "local-dark" : "utc-light"}` });
      }
    }
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});
