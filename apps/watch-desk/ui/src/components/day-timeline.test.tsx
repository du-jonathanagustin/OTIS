import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { fireEvent } from "@testing-library/react";
import { expect, test } from "bun:test";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import { renderWithProviders } from "../test-utils/render";
import { DayTimeline } from "./day-timeline";
import type { TimelineItem } from "./source-data";

const from = Date.UTC(2024, 2, 3);
const day = 86400000;
const hour = 3600000;
const iso = (hours: number) => new Date(from + hours * hour).toISOString();
const key = "fictional-schedule@r1";
const message = create(MessageRecordSchema, { sourceMessageId: key });
const schedule = { messages: [message], from, to: from + day, interval: 60, returnTo: "/calendar" };
const week = { ...schedule, view: "week" as const, to: from + 7 * day };
const point = (id: string, hours: number): TimelineItem => ({
  key: key + "#" + id,
  messageKey: key,
  factId: id,
  title: id,
  kind: "point",
  at: iso(hours),
  reviewRequired: false,
});

test("the weekly event browser excludes other hours and labels clipped legacy intervals", () => {
  const events = [
    ["Morning", 4, 5],
    ["Opening", 5, 7],
    ["Inside", 8, 9],
    ["Closing", 11, 13],
    ["Evening", 13, 14],
  ] as const;
  const record = create(MessageRecordSchema, {
    sourceMessageId: key,
    events: events.map(([title, start, end]) => ({
      sourceEventId: title,
      title,
      scheduleStatus: "confirmed",
      startAt: timestampFromDate(new Date(iso(start))),
      endAt: timestampFromDate(new Date(iso(end))),
    })),
  });
  const view = renderWithProviders(
    <DayTimeline {...week} messages={[record]} startHour={6} endHour={12} />
  );
  const card = (name: string) => view.getByRole("button", { name: name + ", event details" });
  expect(card("Opening").title).toContain("Continues from earlier");
  expect(card("Opening").title).not.toContain("Continues later");
  expect(card("Inside").title).not.toContain("Continues");
  expect(card("Closing").title).toContain("Continues later");
  const times = view.container.querySelectorAll(".rbc-time-gutter .rbc-label");
  expect(Array.from(times, (el) => el.textContent)).toEqual([
    "06:00",
    "07:00",
    "08:00",
    "09:00",
    "10:00",
    "11:00",
  ]);
  fireEvent.click(view.getByRole("button", { name: "Browse 3 events in window" }));
  const choices = view.container.querySelectorAll(".week-details-row");
  expect(choices.length).toBe(3);
  expect(choices[0]).toHaveFocus();
  expect(Array.from(choices, (choice) => choice.textContent).join(" ")).not.toMatch(
    /Morning|Evening/
  );
});

test("each weekly lane counts starts at the opening boundary but excludes closing instants", () => {
  const items: TimelineItem[] = [
    point("First", 6),
    point("Second", 6),
    point("Third", 30),
    point("Fourth", 30),
    point("Fifth", 30),
    point("Before", 5),
    point("After", 12),
    { ...point("Earlier interval", 4), kind: "interval", start: iso(4), end: iso(6) },
  ];
  const view = renderWithProviders(
    <DayTimeline {...week} sourceItems={items} startHour={6} endHour={12} />
  );
  const grid = view.container.querySelector<HTMLElement>(".calendar-scroll")!;
  expect(grid.classList.contains("week-fit")).toBe(true);
  expect(grid.style.getPropertyValue("--calendar-grid-min-width")).toBe("1332px");
  expect(view.container.querySelector(".ship-calendar-week")).toBeTruthy();
  const widths = () =>
    Array.from(
      view.container.querySelectorAll<HTMLElement>(".rbc-day-slot"),
      (n) => n.style.minWidth
    );
  expect(widths()).toEqual(["256px", "384px", "128px", "128px", "128px", "128px", "128px"]);
  view.rerender(<DayTimeline {...week} sourceItems={items} startHour={6} endHour={12} expanded />);
  expect(grid.classList.contains("week-expanded")).toBe(true);
  expect(widths().every((width) => width === "")).toBe(true);
});

test("side by side allocates collisions per resource and keeps the unassigned header readable", () => {
  const items = ["one", "two", "three"].map((id) => ({ ...point(id, 9), commandIds: [id] }));
  const view = renderWithProviders(
    <DayTimeline {...schedule} shipLayout="side" sourceItems={items} />
  );
  const grid = view.container.querySelector<HTMLElement>(".calendar-scroll")!;
  expect(grid.style.getPropertyValue("--calendar-grid-min-width")).toBe("724px");
  const labels = Array.from(
    view.container.querySelectorAll(".resource-ship-chip"),
    (n) => n.textContent
  );
  expect(labels).toEqual(["one", "two", "three", "Unassigned"]);
  view.rerender(<DayTimeline {...schedule} sourceItems={items} />);
  expect(grid.style.getPropertyValue("--calendar-grid-min-width")).toBe("436px");
  expect(view.container.querySelector(".ship-calendar-resources")).toBeNull();
});

test("a recurring source link selects the intended fact when two events share an instant", () => {
  const items = [
    { ...point("Other", 10), sourceFactId: "other-rule" },
    { ...point("Meeting", 10), sourceFactId: "rule-one" },
  ];
  const search = new URLSearchParams({
    focusMessage: key,
    focusAt: iso(10),
    focusFact: "rule-one",
  });
  const view = renderWithProviders(
    <DayTimeline {...schedule} sourceItems={items} returnTo={"/calendar?" + search.toString()} />
  );
  const focus = view.container.querySelectorAll(".calendar-catchup-focus");
  expect(focus.length).toBe(1);
  expect(focus[0]?.textContent).toContain("Meeting");
  expect(focus[0]?.textContent).not.toContain("Other");
});

test("local events show the original interval and distinguish both clipped edges", () => {
  const localEvents = [
    { id: "a", title: "Early class", start: iso(-1), end: iso(1) },
    { id: "b", title: "Late class", start: iso(23), end: iso(25) },
  ].map((row) => ({ ...row, unit: "classroom", href: "/training", reviewRequired: false }));
  const view = renderWithProviders(<DayTimeline {...schedule} localEvents={localEvents} />);
  const early = view.getByRole("link", { name: "Early class, local plan" }).title;
  const late = view.getByRole("link", { name: "Late class, local plan" }).title;
  expect(early).toContain("Continues from earlier");
  expect(early).not.toContain("Continues later");
  expect(late).toContain("Continues later");
  expect(late).not.toContain("Continues from earlier");
  expect(early).toContain("Start: 2024-03-02 23:00 UTC");
  expect(late).toContain("End: 2024-03-04 01:00 UTC");
});

test("the combined calendar keeps assignment review distinct from an empty roster", () => {
  const movement = {
    ...point("Review", 10),
    sourceType: "MOVEREP",
    movementAction: "REPORT" as const,
    reviewRequired: true,
  };
  const view = renderWithProviders(
    <DayTimeline
      {...schedule}
      sourceItems={[
        movement,
        { ...movement, ...point("Assigned", 11), reviewRequired: true, commandIds: ["demo-tern"] },
        { ...movement, ...point("Reviewed", 12) },
        { ...movement, ...point("Empty", 13), commandIds: [] },
      ]}
    />
  );
  const link = (name: string) => view.getByRole("link", { name: name + ", source record" });
  const chip = (name: string) =>
    link(name).closest(".calendar-event-copy")?.querySelector(".command-chip");
  expect(chip("Review")).toBeNull();
  expect(chip("Assigned")?.textContent).toBe("demo-tern");
  expect(chip("Assigned")?.closest("[data-unassigned]")).toBeNull();
  expect(chip("Reviewed")?.textContent).toBe("REVIEW");
  expect(chip("Reviewed")?.closest("[data-unassigned]")).toBeTruthy();
  expect(chip("Empty")?.textContent).toBe("REVIEW");
  expect(chip("Empty")?.closest("[data-unassigned]")).toBeTruthy();
  expect(link("Review").title).toContain("MOVEREP action: REPORT");
});

test("the title precedes assignment review and only a redundant unassigned edge disappears", () => {
  const view = renderWithProviders(
    <DayTimeline
      {...schedule}
      messages={[
        create(MessageRecordSchema, {
          sourceMessageId: key,
          events: [{ sourceEventId: "Revised", isRevised: true }],
        }),
      ]}
      sourceItems={[
        point("Unassigned", 9),
        point("Revised", 13),
        { ...point("Placed", 10), placementIds: ["demo-tern"] },
        { ...point("Assigned", 11), commandIds: ["demo-tern"] },
        { ...point("Movement", 12), sourceType: "MOVEREP", reviewRequired: true },
      ]}
    />
  );
  const link = (name: string) => view.getByRole("link", { name: name + ", source record" });
  const edge = (name: string) => link(name).closest<HTMLElement>(".rbc-event")?.style.borderLeft;
  expect(link("Unassigned").nextElementSibling?.textContent).toBe("REVIEW");
  expect(edge("Unassigned")).not.toContain("5px");
  expect(link("Placed").nextElementSibling?.textContent).toBe("REVIEW");
  expect(edge("Placed")).toContain("5px");
  expect(edge("Placed")).toBe(edge("Assigned"));
  expect(edge("Movement")).toContain("5px");
  expect(edge("Revised")).toContain("var(--color-warning)");
});

test("narrow calendars explain how to reach hidden days and ships", () => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get: () => 2000,
  });
  try {
    const view = renderWithProviders(<DayTimeline {...week} sourceItems={[point("A", 2)]} />);
    expect(view.getByText(/Scroll horizontally for more days/)).toBeTruthy();
    view.rerender(<DayTimeline {...schedule} shipLayout="side" sourceItems={[point("A", 2)]} />);
    expect(view.getByText(/Scroll horizontally for more ships/)).toBeTruthy();
    view.rerender(<DayTimeline {...week} view="month" />);
    expect(view.getByText(/Scroll horizontally to see the rest of the week/)).toBeTruthy();
    expect(view.getByRole("button", { name: "Scroll calendar right" })).toBeTruthy();
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype, "scrollWidth", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
  }
});
