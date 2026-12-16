import { expect, spyOn, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { useCalendarMeasurements } from "./calendar-layout";

function element(className: string, height: () => number) {
  const node = document.createElement("div");
  node.className = className;
  node.getBoundingClientRect = () => new DOMRect(0, 0, 100, height());
  return node;
}

test("calendar tracks the gutter, wrapped labels and badges as cards change", () => {
  let height = 960;
  let titleHeight = 15;
  const grid = document.createElement("div");
  const gutter = element("rbc-time-gutter", () => height);
  const title = element("calendar-event-title", () => titleHeight);
  const copy = element("calendar-event-copy", () => 31.1);
  const card = document.createElement("div");
  card.dataset.calendarEvent = "first";
  card.append(title);
  const loading = document.createElement("div");
  loading.dataset.calendarEvent = "later";
  grid.append(gutter, card, loading);
  const observe = spyOn(ResizeObserver.prototype, "observe");
  const disconnect = spyOn(ResizeObserver.prototype, "disconnect");
  const root = { current: grid };
  const hook = renderHook(() => useCalendarMeasurements(root));
  try {
    expect(observe).toHaveBeenCalledWith(grid);
    expect(observe.mock.calls.some(([target]) => target === gutter)).toBe(true);
    expect(observe).toHaveBeenCalledWith(title);
    const initial = hook.result.current;
    expect(initial.height).toBe(960);
    expect([...initial.titles]).toEqual([["first", 28]]);
    hook.rerender();
    expect(hook.result.current).toBe(initial);

    titleHeight = 40.2;
    hook.rerender();
    expect(hook.result.current.titles.get("first")).toBe(49);
    // A copy wrapper includes badge space, even when its title is shorter.
    copy.append(card);
    grid.append(copy);
    hook.rerender();
    expect(hook.result.current.titles.get("first")).toBe(40);
    copy.remove();
    hook.rerender();
    expect(hook.result.current.titles.size).toBe(0);
    height = 1248;
    hook.rerender();
    expect(hook.result.current.height).toBe(1248);
  } finally {
    hook.unmount();
    expect(disconnect).toHaveBeenCalled();
    observe.mockRestore();
    disconnect.mockRestore();
  }
});

test("a hidden or detached calendar retains the most recent usable measurements", () => {
  let height = 800;
  const grid = document.createElement("div");
  const gutter = element("rbc-time-gutter", () => height);
  grid.append(gutter);
  const root: { current: HTMLDivElement | null } = { current: null };
  const hook = renderHook(() => useCalendarMeasurements(root));
  try {
    expect(hook.result.current.height).toBe(1056);
    root.current = grid;
    hook.rerender();
    expect(hook.result.current.height).toBe(800);
    height = 0;
    hook.rerender();
    expect(hook.result.current.height).toBe(800);
    gutter.remove();
    hook.rerender();
    expect(hook.result.current.height).toBe(800);
  } finally {
    hook.unmount();
  }
});
