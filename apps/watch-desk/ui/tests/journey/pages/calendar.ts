import type { Page } from "@playwright/test";

export class CalendarPage {
  constructor(readonly page: Page) {}

  get search() {
    return this.controls.getByRole("searchbox", { name: "Search schedule", exact: true });
  }
  get controls() {
    return this.page.getByRole("region", { name: "Calendar controls" });
  }
  get exportButton() {
    return this.controls.getByRole("button", { name: "Export calendar", exact: true });
  }
  get exportDialog() {
    return this.page.getByRole("dialog", { name: "Export calendar", exact: true });
  }
  get upcoming() {
    return this.page.getByRole("region", { name: "Next upcoming events" });
  }
  get reviewSummary() {
    return this.page.getByText(/^Source candidates needing review \(\d+\)$/);
  }

  get browseEvents() {
    return this.page.getByRole("button", { name: /^Browse \d+ events? in window$/ });
  }
  get utcScrollRegion() {
    return this.page.getByRole("region", { name: "Zulu UTC calendar, scrollable", exact: true });
  }
  get scrollRegion() {
    return this.page.getByRole("region", { name: /calendar, scrollable/ });
  }
  get utcDate() {
    return this.controls.getByLabel("UTC date", { exact: true });
  }
  get interval() {
    return this.page.getByLabel("Grid interval");
  }
  visibleHours(zone: "UTC" | "Local") {
    return this.page.getByLabel(`Visible hours (${zone})`);
  }
  button(name: string) {
    return this.page.getByRole("button", { name, exact: true });
  }
  get localDate() {
    return this.controls.getByLabel("Date", { exact: true });
  }

  eventDetails(title: string) {
    return this.page.getByRole("dialog", { name: title, exact: true });
  }

  async showView(view: "Day" | "Week" | "Month") {
    await this.button(view).click();
  }

  async move(direction: "Next" | "Previous", unit: "day" | "week" | "month") {
    await this.button(`${direction} ${unit}`).click();
  }
}
