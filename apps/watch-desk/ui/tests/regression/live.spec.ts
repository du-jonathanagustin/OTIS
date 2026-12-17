import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loopbackOrigin } from "../meridian/isolation";

const calendar = "/calendar?date=2026-11-10&view=day";

async function audit(page: Page, label: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    label
  ).toBeLessThanOrEqual(1);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  // Report selectors only. A failure does not need a copy of the message body.
  expect
    .soft(
      result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      label
    )
    .toEqual([]);
}

for (const width of [390, 1280]) {
  test(`Rust demo navigation, message review and accessibility at ${width}px`, async ({ page }) => {
    const base = loopbackOrigin(process.env.PRIORITY_3_BASE_URL);
    await page.setViewportSize({ width, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.name));
    await page.context().route("**/*", (route) => {
      if (new URL(route.request().url()).origin === base) return route.continue();
      errors.push("Unexpected external request");
      return route.abort();
    });
    await page.goto(base + "/__ark/mock-login?return=/calendar");
    await page.getByLabel("Demo account").selectOption("admin");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(
      (url) => url.origin === base && ["/shift", "/calendar"].includes(url.pathname)
    );
    await page.goto(base + calendar);
    await expect(
      page.getByRole("region", { name: "Personnel planning", exact: true })
    ).toBeVisible();
    await expect(page.locator('[data-calendar-event^="local-plan#"]').first()).toBeVisible();
    await audit(page, "Calendar");

    const trigger = page.getByRole("button", { name: /^Account menu for .+/ });
    await trigger.focus();
    await trigger.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.getByRole("button", { name: "Navigation menu" }).click();
    await page.getByRole("link", { name: "Message Search", exact: true }).click();
    const card = page.locator(".record-entry").first();
    await expect(card).toBeVisible();
    await audit(page, "Search");
    await card.click();
    await expect(page.getByRole("article", { name: "Selected message" })).toBeVisible();
    const parsed = page.getByRole("tab", { name: "Parsed Message" });
    await expect(parsed).toBeVisible();
    await audit(page, "Parsed message");
    await parsed.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Raw message" })).toBeFocused();
    await expect(page.getByRole("region", { name: "Raw message text" })).toBeVisible();
    await audit(page, "Raw message");
    await page.getByRole("button", { name: "Close message" }).click();
    await expect(card).toBeFocused();
    await page.getByRole("button", { name: "New message", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Message builder" });
    await expect(dialog.getByLabel("Private drafts")).toBeEnabled();
    await audit(page, "Builder");
    await dialog.getByRole("button", { name: /Go to first error/ }).click();
    await expect(dialog.locator('[aria-invalid="true"]').first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    // A page heading can appear while the actual form or list is still loading.
    const ready = {
      account: page.getByRole("navigation", { name: "Settings sections" }),
      users: page.getByRole("button", { name: "Save station assignment" }).first(),
      "assigned-work": page.getByRole("region", { name: "Task queue" }),
      "watch-settings": page.getByRole("form", { name: "Watch settings" }),
      shift: page.getByRole("region", { name: "Briefing window" }),
      about: page.getByRole("navigation", { name: "Licenses and attribution" }),
    };
    for (const [path, content] of Object.entries(ready)) {
      await page.goto(base + "/" + path);
      await expect(page.getByRole("main").getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(content).toBeVisible();
      await expect(trigger).toBeVisible();
      await audit(page, path);
    }
    expect(errors).toEqual([]);
  });
}
