import { expect, test } from "bun:test";
import { calendarPreferencesFromParams, initialCalendarParams } from "./calendar-params";
import { DEFAULT_CALENDAR_PREFERENCES } from "./calendar-preference-context";

test("saved turnover choices round-trip across open, closed, shared and invalid links", () => {
  for (const choice of ["auto", "session", "2028-02-29T23:59:59.999Z"]) {
    for (const open of [false, true]) {
      const saved = {
        ...DEFAULT_CALENDAR_PREFERENCES,
        turnoverChoice: choice,
        turnoverOpen: open,
      };
      const params = initialCalendarParams("", saved);
      const expected = open ? choice : choice === "auto" ? null : "closed:" + choice;
      expect(params.get("since")).toBe(expected);
      expect(initialCalendarParams("?since=closed:session", saved).get("since")).toBe(
        "closed:session"
      );
      const previous = {
        ...saved,
        turnoverChoice: "2026-01-01T00:00:00Z",
        turnoverOpen: !open,
      };
      const restored = calendarPreferencesFromParams(params, previous);
      expect(restored).toEqual(expected === null ? previous : saved);
      for (const invalid of ["", "closed:", "all", "2026-02-29T12:00:00Z", "closed:closed:auto"]) {
        expect(
          calendarPreferencesFromParams(new URLSearchParams({ since: invalid }), previous)
        ).toEqual(previous);
      }
    }
  }
});
