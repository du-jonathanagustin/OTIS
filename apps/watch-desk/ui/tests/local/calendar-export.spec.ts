import { expect } from "@playwright/test";
import { test, origin } from "./browser";

test("download preserves UTC bounds and stable source identity without search state", async ({
  panel,
}) => {
  await panel.open("&mode=oidc");
  await expect(panel.sync).toHaveCount(0);
  await expect(panel.dialog.getByLabel("From (UTC)")).toHaveValue("2026-11-05");
  await expect(panel.preview.getByRole("status")).toHaveText("2 events from 1 message selected");
  await expect(panel.preview).toContainText("1 without a time, not included");
  const { name, contents } = await panel.save();
  expect(name).toBe("otis-optasks-20261105.ics");
  expect(contents.match(/^BEGIN:VEVENT/gm)).toHaveLength(2);
  expect(contents).toContain("DTSTART:20261105T234500Z\r\nDTEND:20261106T001500Z");
  expect(contents).toContain("DTSTART:20261106T000000Z\r\nDTEND:20261106T012000Z");
  expect(contents).toContain("Source message: Fictional roster");
  const link = origin + "/messages?record=fictional%40r1&returnTo=%2Fcalendar";
  expect(contents.match(/https:[^\\\r\n]+/g)).toEqual([link, link]);
  expect(contents).not.toMatch(/private-marker|Finch|RRULE/);
  const ids = ["UID:fictional%40r1#a@otis.local", "UID:fictional%40r1#b@otis.local"];
  expect(contents.match(/^UID:.+/gm)).toEqual(ids);
  expect((await panel.save()).contents.match(/^UID:.+/gm)).toEqual(ids);
});

test("ship and event filters constrain the file and reset on reopen", async ({ panel, page }) => {
  await panel.open();
  await expect(panel.choice("Ships", "Tern")).toBeChecked();
  await panel.choice("Ships", "Tern").uncheck();
  await expect(panel.download).toBeDisabled();
  await expect(panel.preview.getByRole("status")).toHaveText("0 events from 0 messages selected");
  await panel.choice("Ships", "Finch").check();
  await expect(panel.preview.getByRole("status")).toHaveText("1 event from 1 message selected");
  await panel.choice("Event types", "Inspection").uncheck();
  await expect(panel.download).toBeDisabled();
  await panel.choice("Event types", "Inspection").check();
  const { contents } = await panel.save();
  expect(contents.match(/^UID:.+/gm)).toEqual(["UID:fictional%40r1#c@otis.local"]);
  expect(contents).toContain("Inspection · Finch");
  await page.keyboard.press("Escape");
  await expect(panel.trigger).toBeFocused();
  await panel.trigger.click();
  await expect(panel.choice("Ships", "Tern")).toBeChecked();
  await expect(panel.choice("Ships", "Finch")).not.toBeChecked();
});

test("invalid range blocks download and inclusive UTC boundaries recover", async ({ panel }) => {
  await panel.open();
  for (const end of ["2026-11-04", "2026-12-17"]) {
    await panel.through.fill(end);
    await expect(panel.dialog.getByRole("alert")).toContainText("42 days");
    await expect(panel.preview).toHaveCount(0);
    await expect(panel.download).toBeDisabled();
  }
  await panel.through.fill("2026-12-16");
  await expect(panel.preview.getByRole("listitem")).toHaveCount(2);
  await panel.through.fill("2026-11-05");
  await expect(panel.preview.getByRole("listitem")).toHaveCount(1);
  expect((await panel.save()).contents.match(/^UID:.+/gm)).toEqual([
    "UID:fictional%40r1#a@otis.local",
  ]);
});

test("a failed read blocks export until retry and partial results stay labeled", async ({
  panel,
}) => {
  await panel.open("&retry");
  await expect(panel.dialog.getByRole("alert")).toContainText("Events could not be loaded");
  await expect(panel.download).toBeDisabled();
  await panel.dialog.getByRole("button", { name: "Retry" }).click();
  await expect(panel.preview).toContainText("Partial source results");
  await expect(panel.download).toBeEnabled();
});

test("demo sync rejects inconsistent counts and retries with the same events", async ({
  panel,
  page,
}) => {
  const bodies: { ics: string }[] = [];
  await page.route(origin + "/api/v1/calendar/outlook-sync", (route) => {
    expect(route.request().method()).toBe("POST");
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { synced: 2, created: 0, updated: bodies.length === 1 ? 1 : 2 } });
  });
  await panel.open("&mode=local_demo");
  await panel.sync.click();
  await expect(panel.dialog.getByRole("alert")).toContainText("invalid response");
  await panel.sync.click();
  await expect(panel.dialog.getByText(/Synced 2 events/)).toContainText("0 new, 2 updated");
  await expect(panel.dialog.getByRole("alert")).toHaveCount(0);
  expect(bodies).toHaveLength(2);
  for (const body of bodies) {
    expect(Object.keys(body)).toEqual(["ics"]);
    expect(body.ics).not.toContain("private-marker");
    expect(body.ics.match(/^UID:.+/gm)).toEqual([
      "UID:fictional%40r1#a@otis.local",
      "UID:fictional%40r1#b@otis.local",
    ]);
  }
});
