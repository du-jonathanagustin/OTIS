import { expect, spyOn, test } from "bun:test";
import { render, waitFor, act } from "@testing-library/react";
import { useRef } from "react";
import { CalendarAccessibility } from "./calendar-accessibility";
import { useCalendarFocus } from "./calendar-focus";
import { useCalendarOverflow } from "./calendar-viewport";
import { utcLocalizer } from "./calendar-localizer";
import { CommandChips } from "./command-chips";
import { RecordStatus } from "./ui";

test("calendar layers lose table semantics while event controls retain their roles", () => {
  const view = render(
    <CalendarAccessibility>
      <div role="table">
        <div role="row">
          <div role="cell">
            <button type="button">Inspect</button>
          </div>
        </div>
      </div>
    </CalendarAccessibility>
  );
  expect(view.getByRole("group")).toBeTruthy();
  expect(view.queryByRole("row")).toBeNull();
  expect(view.queryByRole("cell")).toBeNull();
  expect(view.getByRole("button", { name: "Inspect" })).toBeTruthy();
});
test("calendar focus scrolls only the requested event into view", async () => {
  function Grid() {
    const root = useRef<HTMLDivElement>(null);
    useCalendarFocus(root, "target", true);
    return (
      <div ref={root}>
        <button type="button" data-calendar-event="first">
          Other
        </button>
        <button type="button" data-calendar-event="target">
          Requested
        </button>
      </div>
    );
  }
  const view = render(<Grid />);
  const first = spyOn(view.getByText("Other"), "scrollIntoView");
  const target = spyOn(view.getByText("Requested"), "scrollIntoView");
  await waitFor(() => expect(target).toHaveBeenCalledWith({ block: "center", inline: "nearest" }));
  expect(first).not.toHaveBeenCalled();
  view.unmount();
});
for (const gridClass of ["rbc-time-view", "rbc-month-view"]) {
  test(`a ${gridClass} resize exposes overflow only beyond the one pixel tolerance`, () => {
    let measure = () => {};
    const observed: Element[] = [];
    const Original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        measure = () => callback([], this);
      }
      observe(element: Element) {
        observed.push(element);
      }
      unobserve() {}
      disconnect() {
        observed.length = 0;
      }
    };
    function Grid() {
      const root = useRef<HTMLDivElement>(null);
      const overflow = useCalendarOverflow(root, 320);
      return (
        <div ref={root}>
          <div className={gridClass}>{overflow ? "Scroll" : "Fits"}</div>
        </div>
      );
    }
    try {
      const view = render(<Grid />);
      const grid = view.getByText("Fits");
      expect(observed.includes(grid)).toBe(true);
      const root = grid.parentElement!;
      Object.defineProperty(root, "clientWidth", { value: 320 });
      Object.defineProperty(root, "scrollWidth", { configurable: true, value: 321 });
      act(measure);
      expect(grid.textContent).toBe("Fits");
      Object.defineProperty(root, "scrollWidth", { value: 322 });
      act(measure);
      expect(grid.textContent).toBe("Scroll");
      view.unmount();
      expect(observed).toHaveLength(0);
    } finally {
      globalThis.ResizeObserver = Original;
    }
  });
}
test("date-only intervals require both ends at UTC midnight", () => {
  const start = new Date("2026-11-05T00:00:00Z");
  expect(utcLocalizer.startAndEndAreDateOnly(start, new Date("2026-11-06T00:00:00Z"))).toBe(true);
  expect(utcLocalizer.startAndEndAreDateOnly(start, new Date("2026-11-06T00:01:00Z"))).toBe(false);
});
test("command chips use the matching short label and distinguish warnings from parsed records", () => {
  const view = render(
    <>
      <CommandChips
        ids={["demo"]}
        commands={[
          {
            id: "demo",
            name: "Fictional",
            shortLabel: "DE",
            group: "test",
            colorIndex: 0,
            isOwnShip: false,
          },
        ]}
      />
      <RecordStatus value="parsed">Extracted</RecordStatus>
      <RecordStatus value="updated">Changed</RecordStatus>
      <RecordStatus value="needs_review">Check</RecordStatus>
    </>
  );
  expect(view.getByText("DE")).toBeTruthy();
  expect(view.getByText("Extracted")).toHaveClass("badge-outline");
  for (const label of ["Changed", "Check"])
    expect(view.getByText(label)).not.toHaveClass("badge-outline");
});
