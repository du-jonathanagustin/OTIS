import { create } from "@bufbuild/protobuf";
import { expect, test } from "bun:test";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import { renderWithProviders } from "../test-utils/render";
import { ExtractedTimeline } from "./extracted-timeline";
import { StructuredMessage } from "./structured-message";

function message(payload: object) {
  return create(MessageRecordSchema, { structuredPayloadJson: JSON.stringify(payload) });
}

test("only recognized profiles expand acknowledgement and validation codes", () => {
  const sets = [
    { set_id: "ICVALID", fields: [{ position: 2, value: "VALID" }], rows: [] },
    { set_id: "AKNLDG", fields: [{ position: 1, value: "NO" }], rows: [] },
  ];
  for (const profile of [
    "observed-casrep-b10112-v1",
    "usmtf-2003-subset-v1",
    "usmtf-2003-casrep-v1",
    "usmtf-2003-moverep-v1",
    "observed-moverep-b10112-v1",
    "unknown",
  ]) {
    const view = renderWithProviders(
      <StructuredMessage message={message({ source_profile: profile, sets })} />
    );
    try {
      expect(view.getByText("VALID")).toBeTruthy();
      expect(view.queryByText("(Validated)") !== null).toBe(profile !== "unknown");
      expect(view.queryByText("(Acknowledgement not required)") !== null).toBe(
        profile !== "unknown"
      );
    } finally {
      view.unmount();
    }
  }
});

test("baseline movement amplification keeps a field label instead of a narrative", () => {
  const sets = [{ set_id: "AMPN", fields: [{ position: 1, value: "Test note" }], rows: [] }];
  const view = renderWithProviders(
    <StructuredMessage message={message({ source_profile: "usmtf-2003-moverep-v1", sets })} />
  );
  expect(view.getByText("Free text")).toBeTruthy();
  expect(view.getByText("Test note").tagName).toBe("DD");
});

test("a withdrawn casualty shows its report time and explicitly marks a missing time", () => {
  const casualty_history = {
    state: "report_cancelled",
    history: [
      { report_type: "INITIAL", issued_at: "2026-11-05T12:00:00Z" },
      { report_type: "CANCEL" },
    ],
  };
  const view = renderWithProviders(
    <StructuredMessage message={message({ type: "CASREP", casualty: {}, casualty_history })} />
  );
  expect(view.getByText("Report withdrawn")).toBeTruthy();
  expect(view.getByText("INITIAL · 2026-11-05T12:00:00Z")).toBeTruthy();
  expect(view.getByText("CANCEL · Issue time unavailable")).toBeTruthy();
});

test("a partial timeline distinguishes empty windows, points and clipped intervals", () => {
  const from = Date.parse("2026-11-05T12:00:00Z");
  const range = { from, to: from + 3600000, returnTo: "/calendar" };
  const empty = renderWithProviders(<ExtractedTimeline {...range} items={[]} limited />);
  expect(empty.getByText(/Result window reached/)).toBeTruthy();
  expect(empty.getByText(/No timed events/)).toBeTruthy();
  empty.unmount();
  const item = { messageKey: "m", reviewRequired: true };
  const view = renderWithProviders(
    <ExtractedTimeline
      {...range}
      items={[
        { ...item, key: "a", title: "A", kind: "point", at: "2026-11-05T12:00:00Z" },
        {
          ...item,
          key: "b",
          title: "B",
          kind: "interval",
          start: "2026-11-05T11:00:00Z",
          end: "2026-11-05T12:30:00Z",
        },
      ]}
    />
  );
  expect(view.container.querySelector<HTMLElement>(".extracted-point")?.style.width).toBe("");
  expect(view.container.querySelector<HTMLElement>(".extracted-interval")?.style.width).toBe("50%");
});
