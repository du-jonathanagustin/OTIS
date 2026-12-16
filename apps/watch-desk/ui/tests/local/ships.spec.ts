import { expect } from "@playwright/test";
import { origin, test } from "./browser";
import { roster } from "./roster";

test("only the selected ship exports and closing the dialog leaves the sidebar unchanged", async ({
  ships,
  panel,
  page,
}) => {
  await page.goto(origin + "/ships");
  await ships.expand();
  await expect(ships.choice("Tern")).toBeChecked();
  await ships.button("Only Finch").click();
  await expect(ships.choice("Tern")).not.toBeChecked();
  await expect(ships.choice("Finch")).toBeChecked();
  await panel.trigger.click();
  await expect(panel.choice("Ships", "Finch")).toBeChecked();
  await expect(panel.choice("Ships", "Tern")).not.toBeChecked();
  expect((await panel.save()).contents.match(/^UID:.+/gm)).toEqual([
    "UID:fictional%40r1#c@otis.local",
  ]);
  await panel.choice("Ships", "Tern").check();
  await expect(panel.preview.getByRole("listitem")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(ships.choice("Tern")).not.toBeChecked();
  await expect(ships.choice("Finch")).toBeChecked();
  await ships.apply("Clear all");
  await panel.trigger.click();
  await expect(panel.download).toBeDisabled();
  await page.keyboard.press("Escape");
  await ships.apply("Use app defaults");
  await expect(ships.choice("Tern")).toBeChecked();
  await expect(ships.choice("Finch")).not.toBeChecked();
});

test("filtered group changes preserve hidden selections and mixed state across collapse", async ({
  ships,
  page,
}) => {
  await page.goto(origin + "/ships");
  await ships.expand();
  await ships.choice("Finch").check();
  await ships.search.fill("plov");
  await expect(ships.choice("Finch")).toHaveCount(0);
  await ships.choice("Fictional").check();
  await ships.search.clear();
  await expect(ships.choice("Finch")).toBeChecked();
  await expect(ships.choice("Plover")).toBeChecked();
  await expect(ships.choice("Wren")).not.toBeChecked();
  await expect(ships.choice("Fictional")).toBeChecked({ indeterminate: true });
  await ships.button("Collapse ship calendars").click();
  await expect(ships.search).toBeHidden();
  await ships.expand();
  await expect(ships.choice("Fictional")).toBeChecked({ indeterminate: true });
  await ships.apply("Select all");
  await expect(ships.choice("Fictional")).toBeChecked();
  await expect(ships.choice("Unassigned")).toBeChecked();
});

test("duplicate ship identifiers block selection until a valid roster loads", async ({
  ships,
  page,
}) => {
  await page.route(
    origin + "/api/v1/commands/list",
    (route) =>
      route.fulfill({ json: { ...roster, commands: [...roster.commands, roster.commands[0]] } }),
    { times: 1 },
  );
  await page.goto(origin + "/ships");
  await ships.expand();
  await expect(ships.sidebar.getByRole("alert")).toContainText("Ships unavailable");
  await expect(ships.choice("Tern")).toHaveCount(0);
  await ships.button("Retry roster").click();
  await expect(ships.choice("Tern")).toBeChecked();
  await expect(ships.sidebar.getByRole("alert")).toHaveCount(0);
});
