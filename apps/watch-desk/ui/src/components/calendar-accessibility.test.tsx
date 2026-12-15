import { create } from "@bufbuild/protobuf";
import { MessageRecordSchema } from "../gen/app/v1/models_pb";
import { expect, test } from "bun:test";
import { renderWithProviders } from "../test-utils/render";
import { DayTimeline } from "./day-timeline";
import { fireEvent, waitFor } from "@testing-library/react";

for (const view of ["day", "week", "month"] as const) {
  test(`empty ${view} calendar mounts without invalid table layout semantics`, async () => {
    const result = renderWithProviders(
      <DayTimeline
        messages={[]}
        from={Date.UTC(2026, 10, 4)}
        to={Date.UTC(2026, 10, 5)}
        interval={60}
        returnTo="/calendar"
        view={view}
      />
    );
    expect(result.getByRole("region", { name: "Zulu UTC calendar, scrollable" })).toBeTruthy();
    await waitFor(() =>
      expect(
        result.container.querySelectorAll(
          '[role="row"], [role="rowgroup"], [role="cell"], [role="columnheader"]'
        ).length
      ).toBe(0)
    );
  });
}

test("canonical point events render in the calendar without a fabricated duration or confirmation", () => {
  const message = create(MessageRecordSchema, { sourceMessageId: "source@r1" });
  const result = renderWithProviders(
    <DayTimeline
      messages={[message]}
      sourceItems={[
        {
          key: "source@r1#point",
          messageKey: "source@r1",
          factId: "point",
          sourceType: "OPTASK COMMS",
          title: "Source check",
          kind: "point",
          at: "2026-11-04T10:00:00Z",
          reviewRequired: true,
        },
      ]}
      from={Date.UTC(2026, 10, 4)}
      to={Date.UTC(2026, 10, 5)}
      interval={60}
      returnTo="/calendar"
    />
  );
  expect(result.getByRole("link", { name: "Source check, source record" })).toBeTruthy();
  const card = result.getByRole("link", { name: "Source check, source record" });
  expect(card.textContent).toBe("Source check");
  expect(card.getAttribute("title")).toContain("Point: 2026-11-04 10:00 UTC");
  expect(card.getAttribute("title")).toContain("Requires review");
  expect(card.getAttribute("title")).not.toContain("End:");
  expect(result.getByRole("img", { name: "OPTASK COMMS" })).toBeTruthy();
  expect(result.container.querySelectorAll(".calendar-point").length).toBe(1);
});

for (const view of ["day", "week"] as const) {
  test(`a revised interval keeps its source, location and both clipped boundaries in ${view} view`, () => {
    const key = "library@r1";
    const message = create(MessageRecordSchema, {
      sourceMessageId: key,
      events: [
        { sourceEventId: "other", location: "Elsewhere" },
        { sourceEventId: "room", location: "Reading room", isRevised: true },
      ],
    });
    const from = Date.UTC(2026, 10, 1);
    const to = from + (view === "week" ? 7 : 1) * 86400000;
    const result = renderWithProviders(
      <DayTimeline
        messages={[message]}
        sourceItems={[
          {
            key: key + "#room",
            messageKey: key,
            factId: "room",
            title: "Library hours",
            kind: "interval",
            start: new Date(from - 60000).toISOString(),
            end: new Date(to + 60000).toISOString(),
            reviewRequired: true,
            unitMatchReview: true,
          },
          {
            key: key + "#next",
            messageKey: key,
            title: "Outside",
            kind: "point",
            at: new Date(to).toISOString(),
            reviewRequired: false,
          },
        ]}
        newMessageKeys={new Set([key])}
        from={from}
        to={to}
        view={view}
        interval={60}
        returnTo="/calendar"
      />
    );
    const selector = view === "day" ? "link" : "button";
    const card = result.getAllByRole(selector, { name: /^Library hours,/ })[0]!;
    const notes = card.title.split("\n");
    for (const line of [
      "Location: Reading room",
      "Revised",
      "Ship name needs matching review",
      "New since last watch · not reviewed",
      "Continues from earlier",
      "Continues later",
      "Requires review",
    ])
      expect(notes).toContain(line);
    expect(card.closest(".calendar-revised")).toBeTruthy();
    expect(result.queryByRole(selector, { name: /^Outside,/ })).toBeNull();
    expect(message.events[1]!.startAt).toBeUndefined();
    if (view === "week") {
      fireEvent.click(card);
      const details = result.container.querySelector(".week-details-body")!.textContent;
      expect(details).toContain("Reading room");
      expect(details).toContain("Requires review");
      expect(details).toContain("Prior schedule unavailable");
      expect(details).toContain("→");
    }
  });
}
