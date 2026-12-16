import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export class CalendarExport {
  constructor(readonly page: Page) {}
  get trigger() {
    return this.page.getByRole("button", { name: "Export calendar", exact: true });
  }
  get dialog() {
    return this.page.getByRole("dialog", { name: "Export calendar" });
  }
  get preview() {
    return this.dialog.getByRole("region", { name: "Export preview" });
  }
  get through() {
    return this.dialog.getByLabel("Through (UTC)");
  }
  get download() {
    return this.dialog.getByRole("button", { name: "Download .ics" });
  }
  get sync() {
    return this.dialog.getByRole("button", { name: "Sync demo calendar" });
  }
  choice(group: "Ships" | "Event types", name: string) {
    return this.dialog
      .getByRole("group", { name: group })
      .getByRole("checkbox", { name, exact: true });
  }
  async open(query = "") {
    await this.page.goto("https://otis.invalid/calendar?search=private-marker" + query);
    await this.trigger.click();
  }
  async save() {
    const pending = this.page.waitForEvent("download");
    await this.download.click();
    const file = await pending;
    const text = await readFile(await file.path(), "utf8");
    return { name: file.suggestedFilename(), contents: text.replace(/\r\n[ \t]/g, "") };
  }
}
