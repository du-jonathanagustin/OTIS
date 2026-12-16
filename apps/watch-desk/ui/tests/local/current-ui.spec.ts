import { DeskNavigation } from "../journey/pages/navigation";
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { test, origin } from "./browser";
import { CalendarPage } from "../journey/pages/calendar";
import { MessageRecordsPage } from "../journey/pages/messages";
import {
  expectRawMeridianRecord,
  expectDayLinkState,
  expectSearchToDayTraversal,
} from "../journey/current-assertions";

test("keyboard export returns to Day and preserves date, search and interval through reload", async ({
  page,
}) => {
  await page.goto(origin + "/controls?date=2026-11-05&view=day&interval=30&hours=6-12");
  const calendar = new CalendarPage(page);
  await calendar.search.fill("COPPER LANTERN");
  await expectSearchToDayTraversal(calendar);
  await expectDayLinkState(calendar);
  await page.reload();
  await expectDayLinkState(calendar);
});

test("a non-UTC account labels its date with the configured zone", async ({ page }) => {
  await page.goto(origin + "/controls?localFixture&date=2026-11-05");
  const calendar = new CalendarPage(page);
  await expect(calendar.localDate).toHaveAttribute("title", "Date (America/New_York)");
  await calendar.localDate.fill("2026-11-06");
  await expect(page).toHaveURL((url) => url.searchParams.get("date") === "2026-11-06");
  await expect(calendar.localDate).toHaveValue("2026-11-06");
});

test("keyboard reader navigation exposes the complete raw source and resets on reload", async ({
  page,
}) => {
  const source = JSON.parse(
    readFileSync(
      new URL("../journey/fixtures/inspect-message-records.json", import.meta.url),
      "utf8",
    ),
  ).message_records[0];
  await page.goto(origin + "/reader");
  const messages = new MessageRecordsPage(page);
  await expect(messages.selected.getByRole("heading", { name: source.subject })).toBeVisible();
  await messages.tab("Parsed Message").press("ArrowRight");
  await expect(messages.tab("Raw message")).toBeFocused();
  await expectRawMeridianRecord(messages, source.raw_text);
  await page.reload();
  await expect(messages.tab("Parsed Message")).toHaveAttribute("aria-selected", "true");
  await expect(messages.rawText).toHaveCount(0);
  await messages.showTab("Raw message");
  await expectRawMeridianRecord(messages, source.raw_text);
});

test("review link preserves the source and return query while navigation marks the active page", async ({
  page,
}) => {
  await page.goto(
    origin + "/controls?date=2026-11-05&view=day&interval=30&hours=6-12&q=Inspection",
  );
  await page.getByText("Source candidates needing review (1)", { exact: true }).click();
  const item = page.getByRole("listitem").filter({ hasText: "not plotted" });
  await expect(item).toContainText("Source date/time details unavailable · not plotted");
  const source = item.getByRole("link", { name: "Inspection", exact: true });
  await expect(source).toBeVisible();
  const target = new URL((await source.getAttribute("href"))!, origin);
  expect(target.origin).toBe(origin);
  expect(target.pathname).toBe("/messages");
  expect(target.searchParams.get("record")).toBe("fictional@r1");
  expect(target.searchParams.get("returnTo")).toBe(
    "/calendar?date=2026-11-05&view=day&interval=30&q=Inspection",
  );
  const nav = new DeskNavigation(page);
  await nav.openMessages();
  await expect(page).toHaveURL(origin + "/messages");
  await nav.toggle.click();
  await expect(nav.destination("Message Search")).toHaveAttribute("aria-current", "page");
  await nav.destination("Calendar").click();
  await expect(page).toHaveURL(origin + "/calendar");
});
