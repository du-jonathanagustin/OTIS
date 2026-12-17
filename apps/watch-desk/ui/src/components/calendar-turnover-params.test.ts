import { expect, test } from "bun:test";
import { calendarPreferencesFromParams, initialCalendarParams } from "./calendar-params";
import { DEFAULT_CALENDAR_PREFERENCES } from "./calendar-preference-context";

test("turnover preferences round-trip closed sessions and open UTC boundaries", () => {
  const defaults = DEFAULT_CALENDAR_PREFERENCES;
  for (const since of ["closed:session", "auto", "2026-11-05T08:00:00Z"]) {
    const saved = calendarPreferencesFromParams(new URLSearchParams({ since }), defaults);
    expect(saved.turnoverChoice).toBe(since.replace(/^closed:/, ""));
    expect(saved.turnoverOpen).toBe(!since.startsWith("closed:"));
    expect(initialCalendarParams("", saved).get("since")).toBe(since);
  }
  const current = { ...defaults, turnoverChoice: "session", turnoverOpen: true };
  const invalid = new URLSearchParams({ since: "closed:2026-02-30T08:00:00Z" });
  expect(calendarPreferencesFromParams(invalid, current)).toMatchObject({
    turnoverChoice: "session",
    turnoverOpen: true,
  });
});

test("saved layout fills missing parameters while an explicit visit takes priority", () => {
  const query = new URLSearchParams({
    view: "month",
    interval: "30",
    layout: "expanded",
    shipLayout: "side",
    ships: '["unit"]',
  });
  const saved = calendarPreferencesFromParams(query, DEFAULT_CALENDAR_PREFERENCES);
  expect(saved).toMatchObject(Object.fromEntries(query));
  expect(Object.fromEntries(initialCalendarParams("", saved))).toEqual(Object.fromEntries(query));
  const visit = initialCalendarParams("?view=week&ships=all", saved);
  expect(visit.get("ships")).toBe("all");
  expect(calendarPreferencesFromParams(visit, saved).view).toBe("week");
});
