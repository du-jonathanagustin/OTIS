import { expect, test } from "bun:test";
import { messageSearchState } from "./message-search-state";

test("search filters use source originator and inclusive Zulu dates across calendar boundaries", () => {
  const params = new URLSearchParams({
    messageType: "OPTASK COMMS",
    sender: "TRAINING COMMAND",
    fromDate: "2008-03-31",
    throughDate: "2008-04-01",
    sort: "issued_asc",
  });
  const state = messageSearchState(params, "communications", "opaque");
  expect(state.error).toBeUndefined();
  expect(state.activeFilters).toBe(3);
  expect(state.request).toEqual({
    query: "communications",
    mode: "hybrid",
    dataset: "canonical",
    sort: "issued_asc",
    pageToken: "opaque",
    filters: {
      messageTypes: ["OPTASK COMMS"],
      originators: ["TRAINING COMMAND"],
      issuedFrom: "2008-03-31T00:00:00.000Z",
      issuedTo: "2008-04-02T00:00:00.000Z",
    },
  });
});
test("invalid or reversed dates block search and default sorting follows query context", () => {
  for (const fields of [
    { fromDate: "2008-02-30" },
    { fromDate: "2008-04-02", throughDate: "2008-04-01" },
  ]) {
    expect(messageSearchState(new URLSearchParams(fields), "").error).toBeDefined();
  }
  expect(messageSearchState(new URLSearchParams(), "").sort).toBe("issued_desc");
  expect(messageSearchState(new URLSearchParams(), "comms").sort).toBe("relevance");
});

test("CASREP filters survive URL state and become exact metadata filters", () => {
  const state = messageSearchState(
    new URLSearchParams({
      messageType: "CASREP",
      casualtySerial: "2026001",
      casualtyUic: "N54321",
      casualtyCategory: "2",
      casualtyReportType: "UPDATE",
    }),
    "radar"
  );
  expect(state.activeFilters).toBe(5);
  expect(state.request.filters).toEqual({
    messageTypes: ["CASREP"],
    casualtySerials: ["2026001"],
    casualtyUics: ["N54321"],
    casualtyCategories: ["2"],
    casualtyReportTypes: ["UPDATE"],
  });
});

test("optional movement filters map once and use a whole local day across daylight saving", () => {
  const params = new URLSearchParams({
    movementAction: "ADD",
    movementActivity: "Meeting",
    movementUnit: "Example",
    movementLocation: "Library",
    movementFromDate: "2026-11-01",
    movementThroughDate: "2026-11-01",
    fromDate: "2026-03-08",
    throughDate: "2026-03-08",
    sort: "issued_desc",
  });
  const state = messageSearchState(params, "hours", undefined, "America/New_York");
  expect(state.error).toBeUndefined();
  expect(state.activeFilters).toBe(6);
  expect(state.sort).toBe("issued_desc");
  expect(state.request.filters).toEqual({
    movementActions: ["ADD"],
    movementActivities: ["Meeting"],
    movementUnits: ["Example"],
    movementLocations: ["Library"],
    movementFrom: "2026-11-01T04:00:00.000Z",
    movementTo: "2026-11-02T05:00:00.000Z",
    issuedFrom: "2026-03-08T05:00:00.000Z",
    issuedTo: "2026-03-09T04:00:00.000Z",
  });
});

test("empty URL fields never become filters and either date bound can stand alone", () => {
  const params = new URLSearchParams({
    movementAction: "",
    movementActivity: "",
    movementUnit: "",
    movementLocation: "",
    movementFromDate: "",
    movementThroughDate: "",
    casualtySerial: "",
    casualtyUic: "",
    casualtyCategory: "",
    casualtyReportType: "",
    throughDate: "",
    fromDate: "",
  });
  const blank = messageSearchState(params, "   ");
  expect(blank.activeFilters).toBe(0);
  expect(blank.request.filters).toEqual({});
  expect(blank.error).toBeUndefined();
  params.set("movementThroughDate", "2024-02-29");
  const upper = messageSearchState(params, "");
  expect(upper.activeFilters).toBe(1);
  expect(upper.request.filters).toEqual({ movementTo: "2024-03-01T00:00:00.000Z" });
  params.delete("movementThroughDate");
  params.set("movementFromDate", "2024-02-29");
  const lower = messageSearchState(params, "");
  expect(lower.activeFilters).toBe(1);
  expect(lower.request.filters).toEqual({ movementFrom: "2024-02-29T00:00:00.000Z" });
});

test("malformed, reversed and overflowing date ranges block the request", () => {
  for (const query of [
    "movementFromDate=2026-02-29",
    "movementThroughDate=2026-1-2",
    "movementThroughDate=9999-12-31",
  ]) {
    const state = messageSearchState(new URLSearchParams(query), "");
    expect(state.error).toBe("Choose valid movement dates.");
    expect(state.request.filters?.movementTo).toBeUndefined();
  }
  const reversed = messageSearchState(
    new URLSearchParams({ movementFromDate: "2024-03-01", movementThroughDate: "2024-02-29" }),
    ""
  );
  expect(reversed.error).toBe("The movement-date end must be on or after its start.");
  for (const throughDate of ["2024-04-31", "9999-12-31"]) {
    const state = messageSearchState(new URLSearchParams({ throughDate }), "");
    expect(state.error).toBe("Choose valid issue dates.");
    expect(state.request.filters?.issuedTo).toBeUndefined();
  }
});
