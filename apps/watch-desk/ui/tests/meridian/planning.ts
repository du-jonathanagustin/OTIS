import { expect, type Page } from "@playwright/test";
import { calendarRead, calendarReturn } from "./isolation";
import { CalendarPage } from "../journey/pages/calendar";

type View = "Day" | "Week" | "Month";
type Decision = "reject" | "accept";

const historyText = {
  accept: /^Accepted local training move ·/,
  reject: /^Rejected proposal ·/,
};

export class MeridianCalendar extends CalendarPage {
  constructor(
    page: Page,
    private readonly origin: string,
  ) {
    super(page);
  }

  get panel() {
    return this.page.getByRole("region", { name: "Personnel planning", exact: true });
  }
  get training() {
    return this.panel.getByRole("article", { name: /^Local training/ });
  }
  get fixed() {
    return this.panel.getByRole("article", { name: /^Communications window/ });
  }
  get conflict() {
    return this.panel.getByText("Personnel conflict: P-01", { exact: true });
  }
  get localBlock() {
    // The same event is a Week button and a Day/Month link. Count every placement.
    return this.page.locator('[data-calendar-event^="local-plan#"]');
  }
  get accept() {
    return this.panel.getByRole("button", { name: "Accept local training move", exact: true });
  }

  async open(view: View, date = "2026-11-10", ship?: "halyard" | "meridian") {
    const query = new URLSearchParams({ date, view: view.toLowerCase() });
    if (ship) query.set("ships", JSON.stringify([`unit:demo-${ship}`]));
    const [response] = await Promise.all([
      this.page.waitForResponse(
        (response) => {
          const request = response.request();
          return (
            request.method() === "POST" &&
            response.url() === this.origin + "/api/v1/messages/timeline" &&
            calendarRead(request.postDataJSON(), date, view === "Day", ship)
          );
        },
        { timeout: 15_000 },
      ),
      this.page.goto("/calendar?" + query),
    ]);
    expect(response.status()).toBe(200);
    const { meta } = await response.json();
    expect(meta?.dataset).toBe("canonical");
    expect(Array.isArray(meta?.timelineItems)).toBe(true);
    await expect(this.utcDate).toHaveValue(date);
    await expect(this.controls.getByRole("button", { name: view, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const refresh = this.controls.getByRole("button", { name: "Refresh calendar", exact: true });
    await expect(refresh).toBeVisible();
    await expect(refresh).toBeEnabled();
    await expect(
      this.page.getByRole("alert").filter({
        hasText: /Calendar could not be loaded|Refresh failed/,
      }),
    ).toHaveCount(0);
  }

  async expectInterval(start: string, end: string) {
    await expect(this.localBlock).toHaveCount(1);
    await expect(this.localBlock).toBeVisible();
    await expect(this.localBlock).toHaveAttribute(
      "title",
      /Local training plan — separately authored/,
    );
    await expect(this.localBlock).toHaveAttribute("title", new RegExp("Start:.*" + start));
    await expect(this.localBlock).toHaveAttribute("title", new RegExp("End:.*" + end));
  }

  async fixedSource(key: string) {
    await expect(this.fixed.getByText("2026-11-10 10:30–11:15 UTC", { exact: true })).toBeVisible();
    const link = this.fixed.getByRole("link", { name: /^View source:/ });
    await expect(link).toBeVisible();
    const href = await link.getAttribute("href");
    if (!href) throw Error("Missing fixed event source link");
    expect(
      calendarReturn(href, this.origin, key),
      "Expected the amendment and original Day return",
    ).toBe(true);
    return href;
  }

  async decide(action: Decision, reason: string) {
    await this.panel
      .getByRole("button", { name: "Calculate and save proposal", exact: true })
      .click();
    await this.panel.getByLabel("Decision reason (optional)", { exact: true }).fill(reason);
    const reject = this.panel.getByRole("button", { name: "Reject proposal", exact: true });
    await (action === "accept" ? this.accept : reject).click();
  }

  history(action: Decision) {
    return this.panel.getByText(historyText[action]);
  }

  async expectDecision(action: Decision, reason: string) {
    const entry = this.panel
      .getByRole("listitem")
      .filter({ has: this.page.getByText(historyText[action]) });
    const summary = this.history(action);
    await expect(summary).toBeVisible();
    await expect(summary).toHaveText(/ · [^·]+ · .+/);
    await expect(entry.getByText("Reason: " + reason, { exact: true })).toBeVisible();
    return summary.innerText();
  }
}

export class DemoSignIn {
  constructor(private readonly page: Page) {}

  async signIn(origin: string) {
    await this.page.goto("/__ark/mock-login?return=/calendar");
    await this.page
      .getByRole("combobox", { name: "Demo account", exact: true })
      .selectOption("admin");
    await this.page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(this.page).toHaveURL(
      (url) =>
        url.origin === origin &&
        url.pathname === "/shift" &&
        url.searchParams.get("returnTo") === "/calendar",
    );
  }
}
