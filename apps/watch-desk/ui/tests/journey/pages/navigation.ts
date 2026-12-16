import type { Page } from "@playwright/test";

export class DeskNavigation {
  constructor(private readonly page: Page) {}

  get toggle() {
    return this.page.getByRole("button", { name: "Navigation menu", exact: true });
  }

  destination(name: "Calendar" | "Message Search" | "Assigned work") {
    return this.page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name, exact: true });
  }

  async openMessages() {
    await this.toggle.click();
    await this.destination("Message Search").click();
  }
}
