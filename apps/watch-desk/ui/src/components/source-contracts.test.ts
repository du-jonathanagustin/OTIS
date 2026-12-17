import { readCommands } from "./command-roster";
import { acknowledgementDefaults } from "./acknowledgement-format";
import { create } from "@bufbuild/protobuf";
import { expect, spyOn, test } from "bun:test";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import { isCurrentEvent } from "./anchor-data";
import { briefingScopeLabel } from "./briefing-data";
import { shipOptions } from "./ship-calendars";
import { readSource } from "./source-data";

test("a review can lack a source fact or token without inventing a task version", () => {
  const review = {
    actor: "admin",
    responsibilityId: "ops",
    recordedAt: "2026-11-05T08:00:00Z",
    eventVersion: 1,
    source: { messageKey: "source", factId: null },
    currentVersionToken: null,
  };
  const event = {
    logicalEventId: "original",
    status: "pending",
    versionToken: null,
    current: null,
    original: null,
    previous: null,
    history: [],
    nextEffectiveAt: null,
    problems: [],
    taskId: null,
    taskVersion: null,
    eventVersion: null,
    canReview: false,
    reviewed: false,
    reviews: [review],
  };
  expect(isCurrentEvent(event)).toBe(true);
  for (const invalid of [
    { nextEffectiveAt: 0 },
    { taskId: 0 },
    { taskVersion: -1 },
    { reviews: [{ ...review, currentVersionToken: false }] },
    { reviews: [{ ...review, source: { messageKey: "source", factId: 1 } }] },
  ]) {
    expect(isCurrentEvent({ ...event, ...invalid })).toBe(false);
  }
});

test.serial(
  "similar results distinguish omitted evidence from invalid station metadata",
  async () => {
    const effectiveScope = {
      commandIds: [],
      matchNone: false,
      allCommands: true,
      includeUnassigned: false,
      messageTypes: null,
    };
    const meta = { similarTo: { messageKey: "source", subject: "Subject" }, effectiveScope };
    const fetch = spyOn(globalThis, "fetch");
    const read = (extra: object) => {
      fetch.mockResolvedValueOnce(Response.json({ meta: { ...meta, ...extra } }));
      return readSource("similar", { key: "source" });
    };
    try {
      expect((await read({})).meta).toEqual(meta);
      const stationContext = { stationAssignment: null, effectiveScope };
      expect((await read({ stationContext })).meta.stationContext).toEqual(stationContext);
      for (const invalid of [
        { matchedExcerpts: null },
        { stationContext: null },
        { stationContext: { ...stationContext, stationAssignment: 42 } },
        { effectiveScope: { ...effectiveScope, messageTypes: false } },
      ]) {
        await expect(read(invalid)).rejects.toThrow(
          "Similar message results could not be verified"
        );
      }
    } finally {
      fetch.mockRestore();
    }
  }
);

test("an empty briefing selection excludes unassigned traffic explicitly", () => {
  expect(briefingScopeLabel({ allCommands: false, commandIds: [], includeUnassigned: false })).toBe(
    "No commands selected; unassigned traffic excluded"
  );
});

test("only review messages without events need an unassigned ship option", () => {
  const assigned = create(MessageRecordSchema, {
    processingStatus: "needs_review",
    events: [{ unit: "Bravo" }, { unit: "Alpha" }],
  });
  expect(shipOptions([assigned])).toEqual([
    ["unit:Alpha", "Alpha"],
    ["unit:Bravo", "Bravo"],
  ]);
  expect(shipOptions([create(MessageRecordSchema, { processingStatus: "needs_review" })])).toEqual([
    ["unassigned:", "Unassigned / ship unavailable"],
  ]);
});

test("acknowledgement serials come from the declared source profile", () => {
  const serial = (profile: string) =>
    acknowledgementDefaults(
      create(MessageRecordSchema, {
        structuredPayloadJson: JSON.stringify({
          source_profile: profile,
          sets: [
            {
              set_id: "MSGID",
              fields: ["A", "B", "003", "D", "005"].map((value, i) => ({ position: i + 1, value })),
              rows: [],
            },
          ],
        }),
      })
    ).serial;
  expect(serial("usmtf-2003-subset-v1")).toBe("003");
  expect(serial("observed-optask-extensions-v1")).toBe("005");
  expect(serial("unknown")).toBe("");
});

test("turnover times are strings, even when midnight starts with zeroes", async () => {
  const fetch = spyOn(globalThis, "fetch");
  try {
    const read = (turnoverUtc: unknown[]) => {
      fetch.mockResolvedValueOnce(
        Response.json({
          commands: [],
          source: "test",
          version: "1",
          provenance: "demo",
          assignmentEnabled: false,
          turnoverUtc,
        })
      );
      return readCommands();
    };
    expect((await read(["0000Z"])).turnoverUtc).toEqual(["0000Z"]);
    await expect(read([0])).rejects.toThrow("UTC watch turnover configuration");
  } finally {
    fetch.mockRestore();
  }
});
