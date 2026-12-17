import { expect } from "@playwright/test";
import { test } from "./browser";
import { deskStyles } from "./styles";

for (const width of [320, 360, 640, 1380]) {
  test(`native export dates fit and recover at ${width}px`, async ({ page, panel }) => {
    await page.setViewportSize({ width, height: width === 640 ? 400 : 800 });
    await panel.open();
    // The local harness omits Tailwind's reset and the input theme.
    await page.addStyleTag({
      content:
        deskStyles +
        "\n* { box-sizing: border-box } input { font: 16px system-ui; padding-inline: 12px }",
    });
    const from = panel.dialog.getByLabel("From (UTC)");
    const through = panel.through;
    async function checkDates(invalid: boolean) {
      for (const field of [from, through]) {
        await expect(field).toHaveAttribute("type", "date");
        await expect(field).toHaveAttribute("aria-invalid", String(invalid));
        // Measure the native segments and picker with the same font and padding.
        const sizes = await field.evaluate((el) => {
          const probe = el.cloneNode(true) as HTMLInputElement;
          probe.style.cssText = "position: absolute; visibility: hidden; width: max-content";
          el.after(probe);
          const required = probe.getBoundingClientRect().width;
          probe.remove();
          return { available: el.getBoundingClientRect().width, required };
        });
        expect.soft(sizes.available).toBeGreaterThanOrEqual(sizes.required);
        expect.soft(await field.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      }
      expect(
        await panel.dialog.evaluate((el) =>
          [el, document.documentElement].every((node) => node.scrollWidth <= node.clientWidth),
        ),
      ).toBe(true);
    }
    await expect(from).toHaveValue("2026-11-05");
    await expect(through).toHaveValue("2026-11-12");
    if (width >= 640) {
      expect((await from.boundingBox())!.y).toBeCloseTo((await through.boundingBox())!.y, 0);
    }
    await checkDates(false);
    await from.focus();
    await page.keyboard.press("ArrowUp");
    await expect(from).not.toHaveValue("2026-11-05");
    for (
      let i = 0;
      i < 5 && !(await through.evaluate((el) => el === document.activeElement));
      i++
    ) {
      await page.keyboard.press("Tab");
    }
    await expect(through).toBeFocused();
    await through.press("ArrowDown");
    await expect(through).not.toHaveValue("2026-11-12");
    await from.fill("2026-11-05");
    await through.fill("2026-11-04");
    await expect(panel.dialog.getByRole("alert")).toContainText("42 days");
    await expect(panel.download).toBeDisabled();
    await checkDates(true);
    await through.fill("");
    await checkDates(true);
    await through.fill("2026-11-12");
    await expect(panel.download).toBeEnabled();
    await checkDates(false);
    await page.keyboard.press("Escape");
    await expect(panel.trigger).toBeFocused();
  });
}
