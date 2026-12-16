import type { Page } from "@playwright/test";

export class Notices {
  constructor(readonly page: Page) {}
  get banner() {
    return this.page.getByRole("region", { name: "Fictional desk network" });
  }
  get list() {
    return this.banner.getByRole("list", { name: "Cross-network traffic notices" });
  }
  get acknowledge() {
    return this.banner.getByRole("button", { name: "Acknowledge traffic notice for Tern" });
  }
  async open(desk: "HIGH" | "LOW") {
    await this.page.goto("https://otis.invalid/notices?desk=" + desk);
  }
}
