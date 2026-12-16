import { expect, type Page } from "@playwright/test";

export class MessageRecordsPage {
  constructor(private readonly page: Page) {}

  get selected() {
    return this.page.getByRole("article", { name: "Selected message" });
  }

  get rawText() {
    return this.selected.getByRole("region", { name: "Raw message text", exact: true });
  }

  async rawLines() {
    // Preserve block boundaries as well as empty lines, whitespace and trailing newlines.
    return (await this.rawText.getByRole("code").allTextContents()).map((block) =>
      block.split("\n"),
    );
  }

  get search() {
    return this.page.getByRole("searchbox", { name: "Search Message records" });
  }

  get records() {
    return this.page.getByRole("region", { name: "Message record list" }).getByRole("button");
  }

  get resultCount() {
    return this.page.getByRole("status").filter({ hasText: /^\d+ (?:records|top matches)$/ });
  }

  get calendarLink() {
    return this.page.getByRole("link", { name: "Return to Calendar", exact: true });
  }

  get draftText() {
    return this.page.getByRole("textbox", { name: "Acknowledgement text", exact: true });
  }

  get saveDraft() {
    return this.page.getByRole("button", { name: "Save draft", exact: true });
  }

  get savedUnsent() {
    return this.page.getByText("Saved · Unsent", { exact: true });
  }

  card(subject: string) {
    return this.records.filter({ has: this.page.getByText(subject, { exact: true }) });
  }

  async openRecord(subject: string, key?: string) {
    await this.card(subject).click();
    if (key) await expect(this.page).toHaveURL((url) => url.searchParams.get("record") === key);
  }

  tab(name: "Raw message" | "Parsed Message" | "Lifecycle") {
    return this.selected
      .getByRole("tablist", { name: "Message views" })
      .getByRole("tab", { name, exact: true });
  }

  async showTab(name: "Raw message" | "Parsed Message" | "Lifecycle") {
    await this.tab(name).click();
  }

  async returnToCalendar() {
    await this.calendarLink.click();
  }
}
