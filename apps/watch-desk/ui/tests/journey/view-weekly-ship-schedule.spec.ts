import { CalendarPage } from "./pages/calendar";
import { MessageRecordsPage } from "./pages/messages";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";
import { calendarEvent, expectCalendarSections } from "./calendar-assertions";

for (const timezoneId of ["UTC", "America/New_York", "Asia/Kathmandu"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });
    test("weekly windows, civil navigation and source return", async ({ page }) => {
      const stack = await withEphemeralStack({ fixture: "fixtures/view-weekly-ship-schedule.json", storyId: "view-weekly-ship-schedule" });
      try {
        await page.clock.setFixedTime(new Date("2026-11-04T12:00:00Z"));
        await page.setViewportSize({ width: 1440, height: 1100 });
        await page.goto(stack.url);
        const calendar = new CalendarPage(page);
        const messages = new MessageRecordsPage(page);
        await calendar.showView("Week");
        await calendar.utcDate.fill("2026-11-04");
        await expect(page.getByRole("heading", { name: /01 Nov 2026 – 07 Nov 2026/ })).toBeVisible();
        await calendar.interval.selectOption("30");
        await expect(page).toHaveURL(/interval=30/);
        await calendar.visibleHours("UTC").selectOption("6-12");
        await expect(page).toHaveURL(/hours=6-12/);
        await calendar.search.fill("fictional");
        await expect(page).toHaveURL(/q=fictional/);
        await expect(calendarEvent(page, "Fictional last-day watch")).toBeVisible();
        await expect(calendarEvent(page, "Fictional unresolved watch")).toHaveCount(0);
        await calendar.button("Local").click();
        await calendar.visibleHours("Local").selectOption("0-24");
        const first = calendarEvent(page, "Fictional first watch");
        const second = calendarEvent(page, "Fictional second watch");
        await expect(first).toContainText("Revised");
        if (timezoneId === "America/New_York") {
          const position = async (title: string) => calendarEvent(page, title).evaluate((el) => parseFloat((el.closest(".rbc-event") as HTMLElement).style.top));
          expect(await position("Fictional first watch")).toBeCloseTo(100 * 1.5 / 25, 1);
          expect(await position("Fictional second watch")).toBeCloseTo(100 * 2.5 / 25, 1);
          expect(await position("Fictional ordinary-day watch")).toBeCloseTo(100 * 8 / 24, 1);
          await first.click();
          const details = calendar.eventDetails("Fictional first watch");
          await expect(details).toBeVisible();
          await expect(details.getByText("2026-11-01 01:30:00 UTC-04:00 → 2026-11-01 01:45:00 UTC-04:00", { exact: true })).toBeVisible();
          await expect(details.getByText("Revised", { exact: true })).toBeVisible();
          await expect(details).toContainText("Prior: 2026-11-01 01:15:00 UTC-04:00");
          await details.getByRole("button", { name: "Close window", exact: true }).click();
          await expect(details).not.toBeVisible();
          await second.click();
          const secondDetails = calendar.eventDetails("Fictional second watch");
          await expect(secondDetails.getByText("2026-11-01 01:30:00 UTC-05:00 → 2026-11-01 01:45:00 UTC-05:00", { exact: true })).toBeVisible();
          await secondDetails.getByRole("button", { name: "Close window", exact: true }).click();
          await expect(secondDetails).not.toBeVisible();
        }
        const url = page.url();
        await first.click();
        await calendar.eventDetails("Fictional first watch")
          .getByRole("link", { name: "Source record · FICTIONAL-ZONES", exact: true }).click();
        await expect(messages.selected).toContainText("FICTIONAL-ZONES");
        await page.reload();
        await messages.returnToCalendar();
        await expect(page).toHaveURL(url);
        await expect(calendar.button("Week")).toHaveAttribute("aria-pressed", "true");
        await expect(calendar.interval).toHaveValue("30");
        await calendar.move("Next", "week");
        await expect(calendar.localDate).toHaveValue("2026-11-11");
        await calendar.move("Previous", "week");
        await calendar.button("Today").click();
        await expect(calendar.localDate).toHaveValue("2026-11-04");
        await calendar.localDate.fill("2026-03-11");
        await expect(calendarEvent(page, "Fictional spring watch")).toBeVisible();
        if (timezoneId === "America/New_York") {
          expect(await calendarEvent(page, "Fictional spring watch").evaluate((el) => parseFloat((el.closest(".rbc-event") as HTMLElement).style.top))).toBeCloseTo(100 * 1.5 / 23, 1);
        }
        await calendar.localDate.fill("2027-01-01");
        await expect(calendarEvent(page, "Fictional year crossing").first()).toBeVisible();
        await calendar.showView("Month");
        await expect(page).toHaveURL(/view=month/);
        await expect(calendar.button("Month")).toHaveAttribute("aria-pressed", "true");
        await calendar.showView("Day");
        await expect(page).toHaveURL(/view=day/);
        await expect(calendar.button("Day")).toHaveAttribute("aria-pressed", "true");
        await expect(calendar.localDate).toHaveValue("2027-01-01");
        await calendar.showView("Week");
        await expect(page).toHaveURL(/view=week/);
        await expect(calendar.button("Week")).toHaveAttribute("aria-pressed", "true");
        await calendar.localDate.fill("2026-11-04");
        await expect(page.getByRole("heading", { name: /01 Nov 2026 – 07 Nov 2026/ })).toBeVisible();
        await expectCalendarSections(page);
        await calendarEvent(page, "Fictional first watch").scrollIntoViewIfNeeded();
        await page.emulateMedia({ colorScheme: "light" });
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-desktop` });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ colorScheme: "dark" });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const scroll = calendar.scrollRegion;
        await scroll.scrollIntoViewIfNeeded();
        await scroll.focus();
        await page.keyboard.press("ArrowRight");
        await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-narrow` });
        await page.setViewportSize({ width: 1440, height: 1100 });
        await page.emulateMedia({ colorScheme: "light" });
        await stack.screenshot({ page, deliverable: true });
        await stack.assertNoServerErrors();
      } finally { await stack.teardown(); }
    });
  });
}
