import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { fireEvent, within } from "@testing-library/react";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import { renderWithProviders } from "../test-utils/render";
import { MessageMap } from "./message-map";
import { MessageReader } from "./message-reader";

const source = (label: string, geometry: Record<string, unknown>) => ({
  label,
  status: "inferred",
  datum: "WGS84",
  datum_source: "explicit",
  ...geometry,
});
const locations = [
  source("Exercise position", { type: "position", point: { lon: -6, lat: 30 } }),
  source("Exercise route", {
    type: "channel",
    shape: {
      type: "LineString",
      coordinates: [
        [-8, 29],
        [-4, 32],
      ],
    },
  }),
  source("Exercise area", {
    type: "area",
    shape: {
      type: "Polygon",
      coordinates: [
        [
          [-7, 29],
          [-5, 29],
          [-5, 31],
          [-7, 31],
          [-7, 29],
        ],
      ],
    },
  }),
  source("Exercise circle", {
    type: "circle_center",
    point: { lon: -4, lat: 30 },
    radius_m: 18520,
  }),
];
const message = (entries: unknown[] = locations, key = "internal-source-hidden") =>
  create(MessageRecordSchema, {
    sourceMessageId: key,
    structuredPayloadJson: JSON.stringify({
      subject: "Map exercise",
      sets: [],
      locations: entries,
    }),
  });

test("map disclosure is absent for missing, named-only and invalid coordinates", () => {
  const view = renderWithProviders(<MessageMap message={create(MessageRecordSchema)} />);
  expect(view.queryByRole("button", { name: "Chart" })).toBeNull();
  view.rerender(
    <MessageMap
      message={message([
        { label: "Exercise harbour", status: "unresolved", datum: "WGS84" },
        source("Invalid latitude", { point: { lon: -45, lat: 95 } }),
      ])}
    />
  );
  expect(view.queryByRole("button", { name: "Chart" })).toBeNull();
  expect(view.getByRole("list", { name: "Source locations" }).textContent).toContain(
    "Exercise harbour unresolved · WGS84 · Not plotted"
  );
  view.rerender(
    <MessageMap message={create(MessageRecordSchema, { structuredPayloadJson: "broken json" })} />
  );
  expect(view.queryByRole("region", { name: "Message chart" })).toBeNull();
});

test("map opens automatically and renders all supported geometry with local context", () => {
  const view = renderWithProviders(<MessageMap message={message()} />);
  const toggle = view.getByRole("button", { name: "Chart" });
  const panel = view.container.querySelector(`[id="${toggle.getAttribute("aria-controls")}"]`);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(panel?.hasAttribute("hidden")).toBe(false);
  const map = view.getByRole("group", { name: "Message coordinates and shapes" });
  expect(
    within(map)
      .getAllByRole("img")
      .map((item) => item.getAttribute("aria-label"))
  ).toEqual(["Exercise area", "Exercise circle", "Exercise route", "Exercise position"]);
  expect(map.textContent).toContain("°W");
  expect(map.textContent).toContain("°N");
  for (const location of locations) {
    const plotted = within(map).getByRole("img", { name: location.label });
    expect(plotted.getAttribute("d")).toMatch(/^M/);
    expect(plotted.getAttribute("d")).not.toMatch(/NaN|Infinity/);
  }
  expect(map.querySelector(".message-map-land")?.getAttribute("d")).toMatch(/^M/);
  expect(map.querySelectorAll(".message-map-graticule line").length).toBeGreaterThan(0);
  expect(view.container.textContent).not.toContain("internal-source-hidden");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(view.queryByRole("group", { name: "Message coordinates and shapes" })).toBeNull();
});

test("zoom, keyboard pan and fit change the plotted view and restore the message extent", () => {
  const view = renderWithProviders(<MessageMap message={message()} />);
  const route = view.getByRole("img", { name: "Exercise route" });
  const original = route.getAttribute("d");
  fireEvent.click(view.getByRole("button", { name: "Zoom in" }));
  expect(route.getAttribute("d")).not.toBe(original);
  fireEvent.click(view.getByRole("button", { name: "Fit message locations" }));
  expect(route.getAttribute("d")).toBe(original);

  const map = view.getByRole("group", { name: "Message coordinates and shapes" });
  fireEvent.keyDown(map, { key: "ArrowRight" });
  expect(route.getAttribute("d")).not.toBe(original);
  fireEvent.keyDown(map, { key: "Home" });
  expect(route.getAttribute("d")).toBe(original);
  fireEvent.keyDown(map, { key: "-" });
  expect(route.getAttribute("d")).not.toBe(original);
});

test("a new message resets the chart and identifies unplotted sources", () => {
  const view = renderWithProviders(<MessageMap message={message()} />);
  fireEvent.click(view.getByRole("button", { name: "Chart" }));
  expect(view.getByRole("button", { name: "Chart" }).getAttribute("aria-expanded")).toBe("false");
  view.rerender(
    <MessageMap
      message={message(
        [locations[3], { label: "Library", status: "unresolved" }],
        "different-internal-source"
      )}
    />
  );
  expect(view.getByRole("button", { name: "Chart" }).getAttribute("aria-expanded")).toBe("true");
  expect(view.queryByRole("img", { name: "Exercise route" })).toBeNull();
  const sources = view.getByRole("list", { name: "Source locations" }).textContent;
  expect(sources).toContain("Library unresolved · Not plotted");
  expect(sources).toContain("radius 18520 m");
});

test("source labels remain escaped and available to keyboard users", () => {
  const label = '<img src=x onerror="alert(1)">';
  const view = renderWithProviders(
    <MessageMap
      message={message([source(label, { type: "position", point: { lon: -45, lat: 30 } })])}
    />
  );
  const point = view.getByRole("img", { name: label });
  expect(point.getAttribute("tabindex")).toBe("0");
  fireEvent.focus(point);
  expect(view.getByRole("status").textContent).toBe(label);
  expect(view.container.querySelector("img, script")).toBeNull();
});

test("the disclosure precedes the reader tabs and remains available on each tab", () => {
  const view = renderWithProviders(<MessageReader message={message()} />);
  const disclosure = view.getByRole("region", { name: "Message chart" });
  const tabs = view.getByRole("tablist", { name: "Message views" });
  expect(disclosure.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(view.getByRole("tab", { name: "Raw message" }));
  expect(view.getByRole("group", { name: "Message coordinates and shapes" })).toBeTruthy();
  fireEvent.click(view.getByRole("tab", { name: "Lifecycle" }));
  expect(view.getByRole("group", { name: "Message coordinates and shapes" })).toBeTruthy();
});

test("only the captured pointer can drag a visible chart", () => {
  const view = renderWithProviders(<MessageMap message={message()} />);
  const map = view.getByRole("group", { name: "Message coordinates and shapes" });
  const path = () => view.getByRole("img", { name: "Exercise route" }).getAttribute("d");
  const original = path();
  let width = 0;
  const captured: number[] = [];
  const released: number[] = [];
  Object.defineProperties(map, {
    getBoundingClientRect: { value: () => ({ width }) },
    setPointerCapture: { value: (id: number) => captured.push(id) },
    releasePointerCapture: { value: (id: number) => released.push(id) },
  });
  const start = { pointerId: 1, clientX: 20, clientY: 30, button: 0 };
  const other = { ...start, pointerId: 2, clientX: 60 };
  fireEvent.pointerDown(map, start);
  width = 720;
  fireEvent.pointerDown(map, { ...start, button: 2 });
  expect(captured).toEqual([]);
  fireEvent.pointerDown(map, start);
  fireEvent.pointerDown(map, other);
  expect(captured).toEqual([1]);
  fireEvent.pointerMove(map, other);
  fireEvent.pointerCancel(map, other);
  fireEvent.lostPointerCapture(map, other);
  fireEvent.pointerUp(map, other);
  expect(released).toEqual([]);
  width = 0;
  fireEvent.pointerMove(map, { ...start, clientX: 50 });
  expect(path()).toBe(original);
  width = 720;
  fireEvent.pointerMove(map, { ...start, clientX: 60 });
  expect(path()).not.toBe(original);
  fireEvent.pointerUp(map, start);
  expect(released).toEqual([1]);
  fireEvent.keyDown(map, { key: "ArrowRight" });
  expect(path()).toBe(original);
  fireEvent.pointerDown(map, start);
  fireEvent.lostPointerCapture(map, start);
  fireEvent.pointerMove(map, { ...start, clientX: 60 });
  expect(path()).toBe(original);
  fireEvent.pointerDown(map, start);
  fireEvent.pointerCancel(map, start);
  fireEvent.pointerMove(map, { ...start, clientY: 60 });
  expect(path()).toBe(original);
});

test("keyboard and button zoom share limits and Home restores the starting extent", () => {
  const view = renderWithProviders(<MessageMap message={message()} />);
  const map = view.getByRole("group", { name: "Message coordinates and shapes" });
  const path = () => view.getByRole("img", { name: "Exercise route" }).getAttribute("d");
  const original = path();
  for (const [key, name] of [
    ["-", "Zoom out"],
    ["+", "Zoom in"],
  ] as const) {
    const control = view.getByRole("button", { name });
    for (let count = 0; count < 3; count++) {
      expect(control.hasAttribute("disabled")).toBe(false);
      fireEvent.keyDown(map, { key });
    }
    expect(control.hasAttribute("disabled")).toBe(true);
    const limit = path();
    fireEvent.keyDown(map, { key });
    expect(path()).toBe(limit);
    fireEvent.keyDown(map, { key: "Home" });
    expect(path()).toBe(original);
  }
});

test("chart grid labels stay inside the viewport and follow the zoom scale", () => {
  const point = source("Grid origin", { type: "position", point: { lon: 0, lat: 0 } });
  const view = renderWithProviders(<MessageMap message={message([point])} />);
  const map = view.getByRole("group", { name: "Message coordinates and shapes" });
  const zoom = (key: string) => fireEvent.keyDown(map, { key });
  const verifyGrid = (step: number) => {
    const grid = view.getByRole("group", { name: "Message coordinates and shapes" });
    const labels = Array.from(grid.querySelectorAll("text"));
    const text = labels.map((label) => label.textContent);
    expect(text).toContain(`${step}°E`);
    expect(text).toContain(`${step}°W`);
    const east = text.filter((label) => label?.endsWith("°E")).map((label) => parseFloat(label!));
    expect(Math.min(...east)).toBe(step);
    const lines = grid.querySelectorAll(".message-map-graticule line");
    expect(lines.length).toBe(labels.length);
    for (const [index, label] of labels.entries()) {
      const x = Number(label.getAttribute("x"));
      const y = Number(label.getAttribute("y"));
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(720);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(360);
      const axis = label.getAttribute("text-anchor") === "middle" ? "x" : "y";
      const line = lines[index]!;
      expect(line.getAttribute(axis + "1")).toBe(line.getAttribute(axis + "2"));
      expect(Number(line.getAttribute(axis + "1"))).toBeCloseTo(axis === "x" ? x : y + 5, 5);
    }
  };
  verifyGrid(1);
  zoom("+");
  zoom("+");
  verifyGrid(0.5);
  zoom("Home");
  for (const step of [5, 10]) {
    zoom("-");
    verifyGrid(step);
  }
  zoom("Home");
  const wide = [-55, 55].map((lon) =>
    source(String(lon), { type: "position", point: { lon, lat: 0 } })
  );
  view.rerender(<MessageMap message={message(wide)} />);
  verifyGrid(30);
});

test("the location list reports only items beyond the chart limit", () => {
  const items = Array.from({ length: 258 }, (_, index) => ({
    label: `Place ${index}`,
    status: "unresolved",
  }));
  const view = renderWithProviders(<MessageMap message={message(items)} />);
  expect(view.getByText("2 more locations exceed the chart limit.")).toBeTruthy();
  expect(view.getByText("Place 255")).toBeTruthy();
  expect(view.queryByText("Place 256")).toBeNull();
  view.rerender(<MessageMap message={message(items.slice(0, 256))} />);
  expect(view.queryByText(/exceed the chart limit/)).toBeNull();
});
