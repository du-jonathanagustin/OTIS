import { create } from "@bufbuild/protobuf";
import { expect, test } from "bun:test";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import { reviewTime } from "./review-time";
import type { TimelineItem } from "./source-data";
import { messageTitle, structuredIdentifiers } from "./structured-message-format";
import { setFieldLabel } from "./usmtf-sets";

test("MOVEREP distinguishes broadcast watches, call signs and net numbers", () => {
  const label = (position: number, value: string) =>
    setFieldLabel("BDCT", position, false, value, "usmtf-2003-moverep-v1");
  expect(label(1, "010000Z")).toBe("Set watch day-time");
  expect(label(2, "BCS:ABC")).toBe("Broadcast call sign");
  expect(label(3, "010800Z")).toBe("Shift watch day-time");
  expect(label(4, "007")).toBe("Naval/Amphibious communications net line number");
  expect(label(6, "07")).toBe("Broadcast designator");
});

test("MOVEREP labels preserve observed reference positions and explicit omissions", () => {
  const observed = "observed-moverep-b10112-v1";
  const standard = "usmtf-2003-moverep-v1";
  expect(setFieldLabel("REF", 3, true, "-", observed)).toBe("Omitted field");
  expect(setFieldLabel("REF", 3, true, "ABC", observed)).toBeUndefined();
  expect(setFieldLabel("REF", 3, false, "ABC", standard)).toBe("Reference originator");
  expect(setFieldLabel("MARACT", 3, true, "", observed)).toBe("Effective month date-time");
  expect(setFieldLabel("MARACT", 3, false, "", standard)).toBe(
    "Verified effective month date-time"
  );
  expect(setFieldLabel("COMMS", 1, false, "UD:ABC", standard)).toBe("Specific unit designator");
  expect(setFieldLabel("COMMS", 1, false, "ABC", standard)).toBe("Unit");
});

test("structured identifiers include only text values and individual review flags", () => {
  const message = (data: unknown) =>
    create(MessageRecordSchema, { structuredPayloadJson: JSON.stringify(data) });
  expect(structuredIdentifiers(message(null))).toBe("");
  expect(
    structuredIdentifiers(
      message({ type: "REF", serial: 1, review_flags: ["check", false, "missing"] })
    )
  ).toBe("REF · check · missing");
  expect(structuredIdentifiers(message({ originator: "ABC", review_flags: "invalid" }))).toBe(
    "ABC"
  );
});

test("review time distinguishes supplied labels, normalized clocks and missing starts", () => {
  const item: TimelineItem = {
    key: "1",
    messageKey: "msg",
    title: "Review",
    kind: "unresolved",
    reviewRequired: true,
  };
  const start = { endpoint: "start", status: "missing_date", label: "0800Z" };
  const end = { endpoint: "end", status: "missing_date", label: "0900Z" };
  expect(reviewTime({ ...item, timeDetails: [start, end] })).toBe(
    "No date in source: 0800Z–0900Z (day not given) · not plotted"
  );
  expect(
    reviewTime({
      ...item,
      timeDetails: [start, { endpoint: "end", status: "missing_date", clock: "09:00" }],
    })
  ).toContain("normalized clocks");
  expect(
    reviewTime({ ...item, timeDetails: [{ endpoint: "end", at: "2026-11-05T09:00:00Z" }] })
  ).toBe("End: Resolved endpoint — 2026-11-05T09:00:00Z; Start: not supplied · not plotted");
});

test("structured titles omit empty serials and keep raw subject and event fallbacks separate", () => {
  expect(
    messageTitle(
      create(MessageRecordSchema, { structuredPayloadJson: '{"type":"REF","serial":""}' })
    )
  ).toBe("REF");
  expect(
    messageTitle(create(MessageRecordSchema, { structuredPayloadJson: '{"serial":"123"}' }))
  ).toBe("Message type unavailable · 123");
  expect(
    messageTitle(create(MessageRecordSchema, { subject: "Raw", events: [{ title: "Event" }] }))
  ).toBe("Raw");
  expect(
    messageTitle(create(MessageRecordSchema, { subject: "", events: [{ title: "Event" }] }))
  ).toBe("Event");
  expect(messageTitle(create(MessageRecordSchema))).toBe("Subject unavailable");
});
