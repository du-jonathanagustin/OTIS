import { expect, type Locator } from "@playwright/test";
import { origin, test } from "./browser";
import { deskStyles } from "./styles";

async function checkBounds(locator: Locator) {
  await expect(locator).toBeVisible();
  const bounds = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return [rect.left, innerWidth - rect.right, el.clientWidth - el.scrollWidth];
  });
  expect
    .soft(
      Math.min(...bounds),
      (await locator.getAttribute("aria-label")) ?? (await locator.innerText()),
    )
    .toBeGreaterThanOrEqual(0);
}

for (const width of [320, 360, 640, 960, 961, 1380]) {
  test(`message filter panel and focused actions fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 640 ? 400 : 800 });
    await page.goto(origin + "/reader?filters");
    await page.addStyleTag({
      content:
        deskStyles +
        "\n* { box-sizing: border-box } button { font: inherit } fieldset { min-width: 0; margin: 0; padding: 0; border: 0 }",
    });
    const trigger = page.getByRole("button", { name: "Message filters" });
    const dialog = page.getByRole("dialog", { name: "Message filters" });
    const clear = dialog.getByRole("button", { name: "Clear filters" });
    const apply = dialog.getByRole("button", { name: "Apply filters" });
    await trigger.press("Enter");
    await expect(dialog.getByLabel("Message type")).toBeFocused();
    await checkBounds(dialog);
    for (let i = 0; i < 30 && !(await clear.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(clear).toBeFocused();
    await checkBounds(clear);
    await expect(clear).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(apply).toBeFocused();
    await checkBounds(apply);
    await expect(apply).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    for (const action of [clear, apply]) {
      await trigger.press("Space");
      await action.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(2, 2);
    await expect(dialog).toBeHidden();
    await trigger.press("Enter");
    await apply.press("Tab");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Sort results" })).toBeFocused();
  });
}
