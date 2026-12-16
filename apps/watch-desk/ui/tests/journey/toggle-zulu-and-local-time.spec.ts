import { AccountPage } from "./pages/account";
import { DeskNavigation } from "./pages/navigation";
import { CalendarPage } from "./pages/calendar";
import { MessageRecordsPage } from "./pages/messages";
import { test, expect } from "@playwright/test";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";
import { calendarEvent, expectDayGeometry, expectCalendarSections } from "./calendar-assertions";

for (const timezoneId of ["UTC", "America/New_York", "Asia/Kathmandu"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });
    test("display zone changes real projection and survives source inspection", async ({ page }) => {
      const stack = await withEphemeralStack({ fixture: "fixtures/toggle-zulu-and-local-time.json", storyId: "toggle-zulu-and-local-time" });
      try {
        await page.clock.setFixedTime(new Date("2026-11-01T00:30:00Z"));
        await page.setViewportSize({ width: 1440, height: 1100 });
        await page.goto(stack.url);
        const calendar = new CalendarPage(page);
        const messages = new MessageRecordsPage(page);
        const utc = calendar.button("Zulu / UTC");
        const local = calendar.button("Local");
        await expect(utc).toHaveAttribute("aria-pressed", "true");
        await calendar.utcDate.fill("2026-11-01");
        await calendar.interval.selectOption("30");
        await calendar.search.fill("fictional");
        await expectDayGeometry(page, "Fictional first watch", 5.5 / 24, 0.25 / 24);
        const civilURL = page.url();
        await local.focus();
        await page.keyboard.press("Enter");
        await expect(local).toHaveAttribute("aria-pressed", "true");
        await expect(page).toHaveURL(civilURL);
        await expect(calendar.localDate).toHaveValue("2026-11-01");
        const browserZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
        await expect(page.getByText(`Local · ${browserZone}`, { exact: true }).first()).toBeVisible();
        const offset = timezoneId === "America/New_York" ? "-04:00" : timezoneId === "Asia/Kathmandu" ? "+05:45" : "+00:00";
        await expect(calendarEvent(page, "Fictional first watch")).toContainText(`UTC${offset}`);
        const top = timezoneId === "America/New_York" ? 1.5 / 25 : timezoneId === "Asia/Kathmandu" ? 11.25 / 24 : 5.5 / 24;
        await expectDayGeometry(page, "Fictional first watch", top, 0.25 / (timezoneId === "America/New_York" ? 25 : 24));
        if (timezoneId === "America/New_York") {
          await expectDayGeometry(page, "Fictional second watch", 2.5 / 25, 0.25 / 25);
          const gutter = page.locator(".rbc-time-gutter");
          await expect(gutter).toContainText("01:30 UTC-04:00");
          await expect(gutter).toContainText("01:30 UTC-05:00");
          await expect(calendarEvent(page, "Fictional second watch")).toContainText("01:30:00 UTC-05:00");
          await expectDayGeometry(page, "Fictional midnight watch", 24.5 / 25, 0.5 / 25);
          await calendar.visibleHours("Local").selectOption("0-6");
          await expectDayGeometry(page, "Fictional second watch", 2.5 / 7, 0.25 / 7);
        }
        await expectCalendarSections(page);
        await expect(calendarEvent(page, "Fictional unresolved watch")).toHaveCount(0);
        const url = page.url();
        await calendarEvent(page, "Fictional first watch").click();
        const reader = messages.selected;
        await expect(reader).toContainText(`UTC${offset}`);
        await expect(reader).toContainText(timezoneId === "America/New_York" ? "Prior: 2026-11-01 01:15:00 UTC-04:00" : timezoneId === "Asia/Kathmandu" ? "Prior: 2026-11-01 11:00:00 UTC+05:45" : "Prior: 2026-11-01 05:15:00 UTC+00:00");
        await messages.showTab("Lifecycle");
        await expect(page.getByRole("region", { name: "Message lifecycle" })).toContainText(timezoneId === "America/New_York" ? "01:00:00 UTC-04:00" : timezoneId === "Asia/Kathmandu" ? "10:45:00 UTC+05:45" : "05:00:00 UTC+00:00");
        await messages.showTab("Raw message");
        await expect(messages.rawText).toBeVisible();
        await expect(messages.rawText).toContainText("First watch 2026-11-01 05:30 UTC");
        const raw = await messages.rawText.textContent();
        const lines = await messages.rawLines();
        expect(lines.flat().length).toBeGreaterThan(1);
        await utc.click();
        await expect(messages.rawText).toBeVisible();
        await expect.poll(() => messages.rawLines()).toEqual(lines);
        await expect.poll(() => messages.rawText.textContent()).toBe(raw);
        await expect(reader).toContainText("2026-11-01 05:30 UTC");
        await local.click();
        await page.reload();
        await expect(local).toHaveAttribute("aria-pressed", "true");
        await messages.returnToCalendar();
        await expect(page).toHaveURL(url);
        await expect(calendar.interval).toHaveValue("30");
        await expect(calendar.search).toHaveValue("fictional");
        await calendar.visibleHours("Local").selectOption("0-24");
        await expect(page).toHaveURL(/hours=0-24/);
        if (timezoneId === "America/New_York") {
          await calendar.localDate.fill("2026-03-08");
          await expectDayGeometry(page, "Fictional spring watch", 1.5 / 23, 2 / 23);
          await expect(page.locator(".rbc-time-gutter")).not.toContainText("02:00");
          await calendar.move("Next", "day");
          await expect(calendar.localDate).toHaveValue("2026-03-09");
          await calendar.button("Today").click();
          await expect(calendar.localDate).toHaveValue("2026-10-31");
          await expect(page.locator(".rbc-current-time-indicator")).toHaveCount(1);
          expect(await page.locator(".rbc-current-time-indicator").evaluate((element) => parseFloat((element as HTMLElement).style.top))).toBeCloseTo(100 * 20.5 / 24, 1);
        }
        await calendar.localDate.fill("2026-12-31");
        await calendar.showView("Month");
        const monthURL = page.url();
        await utc.click();
        await expect(page).toHaveURL(monthURL);
        await expect(calendar.button("Month")).toHaveAttribute("aria-pressed", "true");
        await local.click();
        await calendar.move("Next", "month");
        await expect(calendar.localDate).toHaveValue("2027-01-01");
        await expect(calendarEvent(page, "Fictional year crossing", ".rbc-month-view").first()).toBeVisible();
        await calendar.button("Open 2027-01-01 in Day view").click();
        await expect(calendar.button("Day")).toHaveAttribute("aria-pressed", "true");
        await calendar.localDate.fill("2026-11-01");
        await page.emulateMedia({ colorScheme: "light" });
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-desktop-local` });
        await calendar.scrollRegion.scrollIntoViewIfNeeded();
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-grid-local` });
        await page.setViewportSize({ width: 390, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.emulateMedia({ colorScheme: "dark" });
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-mobile-local` });
        await calendar.scrollRegion.scrollIntoViewIfNeeded();
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-mobile-grid-local` });
        await utc.click();
        await stack.screenshot({ page, deliverable: true, name: `journey-${timezoneId.replaceAll("/", "-")}-mobile-utc` });
        await page.setViewportSize({ width: 1440, height: 1100 });
        await stack.screenshot({ page, deliverable: true });
        await stack.assertNoServerErrors();
      } finally { await stack.teardown(); }
    });
  });
}

test("denied preference storage remains usable in memory", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/toggle-zulu-and-local-time.json", storyId: "toggle-zulu-and-local-time" });
  try {
    await page.addInitScript(() => {
      const originalGet = Storage.prototype.getItem;
      const originalSet = Storage.prototype.setItem;
      Storage.prototype.getItem = function(key) { if (key === "watch-desk-display-time") { throw new Error("denied"); } return originalGet.call(this, key); };
      Storage.prototype.setItem = function(key, value) { if (key === "watch-desk-display-time") { throw new Error("denied"); } return originalSet.call(this, key, value); };
    });
    await page.goto(stack.url);
    const calendar = new CalendarPage(page);
    await calendar.button("Local").click();
    await new DeskNavigation(page).openMessages();
    await expect(calendar.button("Local")).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(calendar.button("Zulu / UTC")).toHaveAttribute("aria-pressed", "true");
    await stack.assertNoServerErrors();
  } finally { await stack.teardown(); }
});

// The current preference belongs to the account. Keep the separate historical
// quick-toggle and disabled-storage checks above until their scope is decided.
test("saved account zone controls the calendar date across reload and UTC restoration", async ({ page }) => {
  const stack = await withEphemeralStack({ fixture: "fixtures/toggle-zulu-and-local-time.json" });
  try {
    const app = new URL(stack.url);
    expect(app.hostname).toBe("127.0.0.1");
    await page.clock.setFixedTime(new Date("2026-11-01T00:30:00Z"));
    await page.goto(stack.url);
    const calendar = new CalendarPage(page);
    const account = new AccountPage(page);
    await expect(calendar.utcDate).toHaveValue("2026-11-01");
    await account.open();
    await expect(account.displayTime).toHaveValue("UTC");
    await account.saveZone("America/New_York");
    await page.reload();
    await expect(account.displayTime).toHaveValue("America/New_York");
    await account.returnToCalendar();
    await expect(calendar.localDate).toHaveAttribute("title", "Date (America/New_York)");
    await expect(calendar.localDate).toHaveValue("2026-10-31");
    await expect(page.getByRole("contentinfo")).toContainText("Display: America/New_York");
    await account.open();
    await account.saveZone("UTC");
    await account.returnToCalendar();
    await expect(calendar.utcDate).toHaveValue("2026-11-01");
    await expect(page.getByRole("contentinfo")).toContainText("Display: Zulu / UTC");
    await stack.assertNoServerErrors();
  } finally {
    await stack.teardown();
  }
});
