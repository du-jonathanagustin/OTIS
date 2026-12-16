import type { Page } from "@playwright/test";

export class ShipsSidebar {
  constructor(private readonly page: Page) {}

  get sidebar() {
    return this.page.getByRole("complementary", { name: "Ship calendars" });
  }
  get search() {
    return this.sidebar.getByRole("searchbox", { name: "Find ship" });
  }
  choice(name: string) {
    return this.sidebar.getByRole("checkbox", { name, exact: true });
  }
  button(name: string) {
    return this.sidebar.getByRole("button", { name, exact: true });
  }
  count(selected: number, total: number) {
    return this.sidebar.getByTitle(`${selected} of ${total} selected`, { exact: true });
  }
  swatch(name: string) {
    return this.sidebar
      .locator("label")
      .filter({ has: this.page.getByRole("checkbox", { name, exact: true }) })
      .locator(".ship-swatch");
  }
  async expand() {
    const toggle = this.sidebar.getByRole("button", { name: /^(Expand|Collapse) ship calendars$/ });
    if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  }
  async apply(option: "Clear all" | "Select all" | "Use app defaults") {
    await this.button("Ship calendar options").click();
    await this.button(option).click();
  }
}
