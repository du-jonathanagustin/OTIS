import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { origin, test } from "./browser";

// Exercise the product rules without requiring a Tailwind build or fetching imports.
const css = readFileSync(new URL("../../src/index.css", import.meta.url), "utf8")
  .replace(/^@import.*$/gm, "")
  .replace("@theme {", ":root {");
const brand = readFileSync(new URL("../../src/brand.css", import.meta.url), "utf8").replace(
  '@plugin "daisyui/theme" {',
  ":root {",
);

async function checkRetryLayout(page: Page, name: string) {
  const alert = page.getByRole("alert");
  const retry = alert.getByRole("button", { name });
  await expect(retry).toBeVisible();
  const text = await alert.locator("span").boundingBox();
  const button = await retry.boundingBox();
  expect(button!.x).toBeCloseTo(text!.x, 0);
  expect(button!.y - text!.y - text!.height).toBeGreaterThanOrEqual(8);
  return retry;
}

for (const width of [1380, 360]) {
  test(`message metadata and profile retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let requests = 0;
    await page.route(origin + "/api/v1/briefing/responsibilities", (route) =>
      route.fulfill({ json: ++requests === 1 ? {} : { items: [], messageTypes: [] } }),
    );
    await page.goto(origin + "/reader?layout&desk=LOW");
    await page.addStyleTag({
      content: `${brand}\n${css}\n* { box-sizing: border-box } button { font: inherit } p { margin: 0 }`,
    });
    await expect(page.getByText("Originator unavailable")).toBeVisible();
    const metadata = await page.locator(".record-card-metadata > span").evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node);
        return [style.fontFamily, style.fontWeight, style.fontSize, style.letterSpacing];
      }),
    );
    expect(metadata).toHaveLength(2);
    expect.soft(metadata[0]).toEqual(metadata[1]);
    const arrival = await page.getByText("Arrival: network not recorded").boundingBox();
    const title = await page.locator(".message-reader h2").boundingBox();
    const close = await page.locator(".message-viewer-close").boundingBox();
    expect.soft(arrival!.x).toBe(title!.x);
    expect.soft(arrival!.x + arrival!.width).toBeLessThan(close!.x);

    const retry = await checkRetryLayout(page, "Retry profiles");
    for (let i = 0; i < 10 && !(await retry.evaluate((b) => b === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(retry).toBeFocused();
    expect(await retry.evaluate((b) => b.matches(":focus-visible"))).toBe(true);
    await expect(retry).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "No department or watch profiles have been configured yet." }),
    ).toBeVisible();
    expect(requests).toBe(2);
  });
}

test("long profile names wrap and keyboard edits preserve unresolved selections", async ({
  page,
}) => {
  const name = "Communications".repeat(7);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route(origin + "/api/v1/briefing/responsibilities", (route) =>
    route.fulfill({
      json: {
        items: [
          { id: "communications", name, kind: "department", messageTypes: ["OPTASK COMMS"] },
          { id: "empty", name: "Unconfigured profile", kind: "department", messageTypes: [] },
        ],
        messageTypes: ["OPTASK COMMS"],
      },
    }),
  );
  await page.goto(origin + "/reader?layout&profiles&desk=LOW");
  // Supply the label's flex layout and scroll container from the utility stylesheet.
  await page.addStyleTag({
    content: `${brand}\n${css}\n.flex {display:flex} .gap-2 {gap:8px} .overflow-y-auto {overflow-y:auto} .block {display:block}`,
  });
  const group = page.getByRole("group", { name: "Department and watch profiles" });
  const known = group.getByRole("checkbox", { name: new RegExp(name) });
  const saved = group.getByRole("checkbox", { name: /Saved profile: retired/ });
  const summary = page.getByText(/^Department \/ watch:/);
  await expect(known).toBeChecked();
  await expect(saved).toBeChecked();
  await expect(summary).toHaveText("Department / watch: Saved profile retired, " + name);
  for (const container of [group, summary]) {
    expect.soft(await container.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await known.press("Space");
  await expect(saved).toBeChecked();
  await expect(summary).toHaveText("Department / watch: Saved profile retired");
  await saved.press("Space");
  await expect(page.getByText("All message categories", { exact: true })).toBeVisible();
  await group.getByRole("checkbox", { name: /Unconfigured profile/ }).press("Space");
  await expect(
    page.getByText("Selected profiles currently include no message categories."),
  ).toBeVisible();
});

test("each message tab controls the rendered panel through keyboard navigation", async ({
  page,
}) => {
  await page.goto(origin + "/reader");
  const tabs = page.getByRole("tablist", { name: "Message views" }).getByRole("tab");
  const panel = page.getByRole("tabpanel");
  for (const index of [0, 1]) {
    const selected = tabs.nth(index);
    await expect(selected).toHaveAttribute("aria-selected", "true");
    await expect(panel).toHaveAttribute("aria-labelledby", (await selected.getAttribute("id"))!);
    const id = await panel.getAttribute("id");
    expect
      .soft(await tabs.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-controls"))))
      .toEqual([id, id, id]);
    if (index === 0) await selected.press("ArrowRight");
  }
});

test("invalid export dates expose their shared error and recover", async ({ panel }) => {
  await panel.open();
  const from = panel.dialog.getByLabel("From (UTC)");
  await panel.through.fill("2026-11-04");
  await expect(panel.download).toBeDisabled();
  for (const field of [from, panel.through]) {
    expect.soft(await field.getAttribute("aria-invalid")).toBe("true");
    await expect.soft(field).toHaveAccessibleDescription(/42 days/, { timeout: 500 });
  }
  await panel.through.fill("2026-11-05");
  for (const field of [from, panel.through]) {
    await expect(field).not.toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription("");
  }
  await expect(panel.download).toBeEnabled();
});

for (const width of [1380, 360]) {
  test(`command retry stays below the error at ${width}px and preserves saved IDs`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    let calls = 0;
    await page.route(origin + "/api/v1/briefing/commands", (r) =>
      r.fulfill({ json: ++calls === 1 ? {} : { commandIds: ["COMMAND-B"], limited: false } }),
    );
    await page.route(origin + "/api/v1/briefing/responsibilities", (r) =>
      r.fulfill({ json: { items: [], messageTypes: [] } }),
    );
    await page.goto(origin + "/reader?commands");
    await page.addStyleTag({ content: brand + "\n" + css });
    const retry = await checkRetryLayout(page, "Retry command choices");
    await page.getByRole("checkbox", { name: "All assigned commands" }).press("Tab");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("checkbox", { name: "COMMAND-B" })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: /COMMAND-A.*Saved selection/ })).toBeChecked();
    expect(calls).toBe(2);
  });
}

for (const all of [true, false]) {
  test(`inbox keeps visible keyboard focus after marking ${all ? "all" : "one"} read`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: all ? 1380 : 360, height: 800 });
    let read = false;
    await page.route(origin + "/api/v1/notifications/list", (r) =>
      r.fulfill({
        json: {
          items: [
            {
              id: 1,
              version: 2,
              kind: "traffic",
              count: 1,
              context: "Synthetic",
              messageKey: "fictional@r1",
              at: "2026-11-04T22:30:00Z",
              detail: "",
              resolvedAt: null,
              unread: !read,
            },
          ],
          unread: read ? 0 : 1,
          watermark: 2,
          nextBefore: null,
          catchingUp: false,
        },
      }),
    );
    await page.route(origin + "/api/v1/notifications/read", (r) => {
      expect(r.request().postDataJSON()).toEqual(all ? { through: 2 } : { id: 1, version: 2 });
      read = true;
      return r.fulfill({ json: {} });
    });
    await page.goto(origin + "/notices?inbox&desk=HIGH");
    await page.addStyleTag({ content: brand + "\n" + css });
    const bell = page.getByRole("button", { name: /^Notifications/ });
    await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
    await bell.press("Enter");
    const heading = page.getByRole("heading", { name: "Notifications" });
    await expect(heading).toBeFocused();
    expect.soft(await heading.evaluate((h) => getComputedStyle(h).outlineStyle)).toBe("solid");
    await page
      .getByRole("button", { name: all ? "Mark all as read" : /Mark as read:/ })
      .press("Enter");
    await expect(bell).toHaveAccessibleName("Notifications");
    await expect(heading).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
    await expect(bell).toHaveAttribute("aria-expanded", "false");
  });
}
