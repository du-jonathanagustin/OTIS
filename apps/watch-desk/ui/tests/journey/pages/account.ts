import { expect, type Page } from "@playwright/test";

export class AccountPage {
  constructor(private readonly page: Page) {}

  get displayTime() {
    return this.page.getByRole("combobox", { name: "Display time", exact: true });
  }

  async open() {
    await this.page.getByRole("link", { name: "Account & settings", exact: true }).click();
    await expect(this.page.getByRole("heading", { name: "Calendar preferences" })).toBeVisible();
  }

  async saveZone(zone: string) {
    await this.displayTime.selectOption(zone);
    await this.page.getByRole("button", { name: "Save settings", exact: true }).click();
    await expect(
      this.page.getByRole("status").filter({ hasText: "Settings saved." }),
    ).toBeVisible();
  }

  async returnToCalendar() {
    await this.page.getByRole("link", { name: "OTIS calendar", exact: true }).click();
  }
}
