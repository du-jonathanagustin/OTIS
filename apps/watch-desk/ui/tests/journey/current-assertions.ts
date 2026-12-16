import { expect } from "@playwright/test";
import type { CalendarPage } from "./pages/calendar";
import type { MessageRecordsPage } from "./pages/messages";

export async function expectSearchToDayTraversal(calendar: CalendarPage) {
  await calendar.search.focus();
  await calendar.search.press("Tab");
  await expect(calendar.exportButton).toBeFocused();
  await calendar.exportButton.press("Enter");
  await expect(calendar.exportDialog).toBeVisible();
  await calendar.page.keyboard.press("Escape");
  await expect(calendar.exportDialog).toHaveCount(0);
  await expect(calendar.exportButton).toBeFocused();
  await calendar.exportButton.press("Tab");
  await expect(calendar.controls.getByRole("button", { name: "Day", exact: true })).toBeFocused();
}

export async function expectDayLinkState(calendar: CalendarPage) {
  await expect(calendar.utcDate).toHaveValue("2026-11-05");
  await expect(calendar.search).toHaveValue("COPPER LANTERN");
  await expect(calendar.button("Day")).toHaveAttribute("aria-pressed", "true");
  await expect(calendar.page).toHaveURL(
    ({ searchParams }) =>
      searchParams.get("date") === "2026-11-05" &&
      searchParams.get("q") === "COPPER LANTERN" &&
      searchParams.get("view") === "day" &&
      searchParams.get("interval") === "30" &&
      !searchParams.has("hours"),
  );
}

export async function expectRawMeridianRecord(messages: MessageRecordsPage, expected: string) {
  await expect(messages.tab("Raw message")).toHaveAttribute("aria-selected", "true");
  await expect(messages.rawText).toBeVisible();
  await expect(messages.rawText).toContainText("Briefing: 04 NOV 2026 0800–0830 UTC; Wardroom");
  await expect(messages.rawText).toContainText(
    "Equipment check: 04 NOV 2026 0815–0900 UTC; Pier 4",
  );
  await expect.poll(() => messages.rawLines()).toEqual([expected.split("\n")]);
  await expect.poll(() => messages.rawText.textContent()).toBe(expected);
}
