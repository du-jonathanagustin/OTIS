import { create } from "@bufbuild/protobuf";
import { expect, test } from "bun:test";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import {
  createMessageMapProjection,
  mapLongitudeCenter,
  messageLocations,
} from "./message-map-geometry";

function locations(geometries: unknown[]) {
  const locations = geometries.map((geometry) => ({
    status: "inferred",
    datum: "WGS84",
    shape: geometry,
  }));
  return messageLocations(
    create(MessageRecordSchema, { structuredPayloadJson: JSON.stringify({ locations }) })
  );
}

test("a dateline route stays centered west of 180 degrees at custom and fallback dimensions", () => {
  const { features } = locations([
    { type: "Point", coordinates: [179, 0] },
    {
      type: "LineString",
      coordinates: [
        [179, 0],
        [-175, 0],
      ],
    },
  ]);
  expect(features.map((f) => f.properties.kind)).toEqual(["point", "line"]);
  expect(mapLongitudeCenter(features)).toBe(-178);
  expect(createMessageMapProjection(features, 400, 200).clipExtent()).toEqual([
    [0, 0],
    [400, 200],
  ]);
  expect(createMessageMapProjection(features, 0, -1).clipExtent()).toEqual([
    [0, 0],
    [720, 320],
  ]);
});

test("the coordinate budget counts each route vertex and each point exactly once", () => {
  const point = { type: "Point", coordinates: [0, 0] };
  const route = (length: number) => ({
    type: "LineString",
    coordinates: Array.from({ length }, (_, i) => [i / 100, 1]),
  });
  const full = route(4096);
  const { features, details } = locations([full, full, full, route(4095), point, point]);
  expect(features).toHaveLength(5);
  expect(details.map((d) => d.plotted)).toEqual([true, true, true, true, true, false]);
});
