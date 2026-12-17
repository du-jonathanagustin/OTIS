import { expect, spyOn, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { useCalendarMeasurements } from "./calendar-layout";

test("measures calendar titles and updates changed dimensions", () => {
  const originalObserver = globalThis.ResizeObserver;
  let notify: () => void = () => {
    throw new Error("observer not installed");
  };
  const observed: Element[] = [];
  let disconnected = false;
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      notify = () => callback([], this as unknown as ResizeObserver);
    }
    observe(target: Element) {
      observed.push(target);
    }
    unobserve() {}
    disconnect() {
      disconnected = true;
    }
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  let gutterHeight = 100;
  let titleHeight = 21;
  const rect = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement
  ) {
    const height = this.classList.contains("rbc-time-gutter")
      ? gutterHeight
      : this.classList.contains("calendar-event-copy")
        ? 35
        : titleHeight;
    return new DOMRect(0, 0, 0, height);
  });
  let metrics: ReturnType<typeof useCalendarMeasurements>;
  function Harness() {
    const root = useRef<HTMLDivElement>(null);
    metrics = useCalendarMeasurements(root);
    return (
      <div ref={root}>
        <div className="rbc-time-gutter" />
        <div className="calendar-event-copy">
          <div data-calendar-event="one">
            <span className="calendar-event-title">One</span>
          </div>
        </div>
        <div data-calendar-event="two">
          <span className="calendar-event-title">Two</span>
        </div>
        <div data-calendar-event="untitled" />
      </div>
    );
  }
  try {
    const view = render(<Harness />);
    expect(metrics!).toEqual({
      height: 100,
      titles: new Map([
        ["one", 43],
        ["two", 29],
      ]),
    });
    expect(observed.includes(view.container.querySelector(".rbc-time-gutter")!)).toBe(true);
    const unchanged = metrics!;
    act(() => notify());
    expect(metrics!).toBe(unchanged);
    gutterHeight = 120;
    act(() => notify());
    expect(metrics!.height).toBe(120);
    titleHeight = 30;
    act(() => notify());
    expect(metrics!.titles).toEqual(
      new Map([
        ["one", 43],
        ["two", 38],
      ])
    );
    view.container.querySelector('[data-calendar-event="two"]')!.remove();
    act(() => notify());
    expect(metrics!.titles).toEqual(new Map([["one", 43]]));
    view.unmount();
    expect(disconnected).toBe(true);
  } finally {
    cleanup();
    rect.mockRestore();
    globalThis.ResizeObserver = originalObserver;
  }
});
