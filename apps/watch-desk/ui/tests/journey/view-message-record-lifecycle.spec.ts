import { reloadSharedSource } from "./source-reads";
import { MessageRecordsPage } from "./pages/messages";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { withEphemeralStack } from "../../../ark/pipeline/journey-stack";

test("inspect source-owned lifecycle without acknowledging a saved draft", async ({ page }) => {
  const stack = await withEphemeralStack({
    fixture: "fixtures/view-message-record-lifecycle.json",
    storyId: "view-message-record-lifecycle",
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.emulateMedia({ colorScheme: "light" });
    const returnTo = "/calendar?date=2026-11-04&view=month&q=watch";
    // direct-url: cold reader links must retain the opaque Calendar destination.
    await page.goto(
      `${stack.url}/messages?record=FICTIONAL-LIFECYCLE-001&returnTo=${encodeURIComponent(returnTo)}`,
    );
    const messages = new MessageRecordsPage(page);
    const reader = messages.selected;
    const tabs = reader.getByRole("tab");
    const panel = reader.getByRole("tabpanel");
    await expect(tabs).toHaveText(["Parsed Message", "Raw message", "Lifecycle"]);
    await expect(messages.tab("Parsed Message")).toHaveAttribute("aria-selected", "true");
    await expect(panel.getByRole("heading", { name: "Fictional briefing" })).toBeVisible();
    await messages.tab("Parsed Message").focus();
    for (const [key, tab] of [
      ["ArrowRight", "Raw message"],
      ["ArrowRight", "Lifecycle"],
      ["ArrowRight", "Parsed Message"],
      ["ArrowLeft", "Lifecycle"],
      ["Home", "Parsed Message"],
      ["End", "Lifecycle"],
    ] as const) {
      await page.keyboard.press(key);
      await expect(messages.tab(tab)).toBeFocused();
      await expect(messages.tab(tab)).toHaveAttribute("aria-selected", "true");
      await expect(messages.tab(tab)).toHaveAttribute("tabindex", "0");
      await expect(panel).toHaveAttribute(
        "id",
        (await messages.tab(tab).getAttribute("aria-controls"))!,
      );
      await expect(panel).toHaveAttribute(
        "aria-labelledby",
        (await messages.tab(tab).getAttribute("id"))!,
      );
      expect(new URL(page.url()).searchParams.get("record")).toBe("FICTIONAL-LIFECYCLE-001");
    }
    await expect(panel.getByRole("listitem")).toHaveCount(4);
    await expect(panel).toContainText("Fictional receipt evidence");
    await expect(panel).toContainText("2026-11-04 23:58 UTC");
    await expect(panel).toContainText("2026-11-05 00:01 UTC");
    await expect(panel).toContainText("Fictional external acknowledgement, not a saved draft");
    await expect(panel.getByRole("heading", { name: "Fictional briefing" })).toHaveCount(0);
    await reader.scrollIntoViewIfNeeded();
    await stack.screenshot({ page, deliverable: true });

    await messages.openRecord("Fictional partial processing example", "FICTIONAL-LIFECYCLE-002");
    await expect(messages.tab("Parsed Message")).toHaveAttribute("aria-selected", "true");
    const editor = messages.draftText;
    await editor.fill("Private fictional draft, not an acknowledgement milestone.");
    await messages.tab("Raw message").click();
    await expect(panel).toContainText("FICTIONAL / ILLUSTRATIVE ONLY");
    await messages.tab("Lifecycle").click();
    await expect(editor).toHaveValue("Private fictional draft, not an acknowledgement milestone.");
    const entries = panel.getByRole("listitem");
    await expect(entries).toHaveCount(5);
    await expect(entries.nth(1)).toContainText("Fictional first parse");
    await expect(entries.nth(2)).toContainText("Fictional tied ingestion");
    await expect(entries.nth(3)).toContainText("Fictional second parse");
    await expect(entries.nth(4)).toContainText("Fictional undated review");
    await expect(entries.nth(4)).toContainText(/time unavailable/i);
    await expect(panel).toContainText(/partial|incomplete/i);
    await expect(panel).not.toContainText("Fictional receipt evidence");
    const upstream = panel.getByRole("region", { name: "Message lifecycle" });
    await expect(upstream).not.toContainText("Acknowledged");
    await expect(panel).toContainText("Not recorded as acknowledged in personal tracking");
    const beforeSave = (await upstream.textContent())!;
    await messages.saveDraft.click();
    await expect(messages.savedUnsent).toBeVisible();
    await expect(upstream).toHaveText(beforeSave);
    await expect(reader.getByText("Updated", { exact: true })).toBeVisible();
    const shared = await reloadSharedSource(page);
    const sharedSource = shared.results;
    expect(sharedSource.messages).toHaveLength(4);
    expect(JSON.stringify(shared)).not.toContain("Private fictional draft");
    expect(
      sharedSource.messages.every((message: { drafts?: unknown[] }) => !message.drafts?.length),
    ).toBe(true);
    await expect(messages.tab("Parsed Message")).toHaveAttribute("aria-selected", "true");
    await expect(editor).toHaveValue("Private fictional draft, not an acknowledgement milestone.");
    await messages.tab("Lifecycle").click();
    await expect(upstream).toHaveText(beforeSave);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await panel.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const accessibility = await new AxeBuilder({ page })
      .include(".message-reader")
      .withRules(["color-contrast", "aria-valid-attr-value", "aria-required-children"])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await stack.screenshot({ page, deliverable: true, name: "journey-mobile-dark" });

    await messages.openRecord("Fictional missing history example", "FICTIONAL-LIFECYCLE-003");
    await expect(messages.tab("Parsed Message")).toHaveAttribute("aria-selected", "true");
    await messages.tab("Lifecycle").click();
    await expect(panel).toContainText(/unavailable/i);
    await expect(panel.getByRole("listitem")).toHaveCount(0);
    await messages.openRecord("Fictional legacy received-only example", "FICTIONAL-LIFECYCLE-004");
    await messages.tab("Lifecycle").click();
    await expect(panel.getByRole("listitem")).toHaveCount(1);
    await expect(panel).toContainText("Received");
    await expect(panel).not.toContainText("Parsed");
    await expect(messages.calendarLink).toHaveAttribute(
      "href",
      returnTo,
    );
    await messages.returnToCalendar();
    await expect(page).toHaveURL(`${stack.url}${returnTo}`);
    await stack.assertNoServerErrors();
  } finally {
    await stack.teardown();
  }
});
