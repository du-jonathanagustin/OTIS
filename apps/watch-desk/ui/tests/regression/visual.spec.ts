import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const build = fileURLToPath(new URL("../../build/", import.meta.url));
const origin = "https://otis.invalid";
const user = {
  id: "demo:watch",
  username: "watch",
  displayName: "Alex Morgan",
  email: "watch@example.invalid",
  role: "admin",
  active: true,
};
const watch = {
  ownShipId: "",
  shipName: "",
  operationName: "Exercise Meridian",
  groupCommand: "",
  defaultShips: ["unassigned:"],
  turnoverUtc: ["0000Z", "0400Z"],
};
const messages = ["Communications schedule", "Training coordination", "Watch turnover"].map(
  (subject, index) => ({
    id: String(index + 1),
    sourceMessageId: `exercise${index}@r1`,
    subject,
    processingStatus: "parsed",
  })
);

// Keep pixels independent of live accounts, traffic and wall time.
async function fixture(page: Page) {
  const responses = new Map<string, unknown>(
    Object.entries({
      "/auth/session": {
        scope: "a".repeat(64),
        expiresAt: null,
        sessionExpiresAt: null,
        mode: "local_demo",
      },
      "/api/v1/auth/session": {
        authenticated: true,
        authMode: "local_demo",
        loginUrl: "/auth/login",
        user,
        permissions: ["schedule:read", "draft:write", "users:manage", "settings:manage"],
        settings: { timezone: "UTC", calendarRefreshSeconds: 30, defaultCalendarView: "day" },
      },
      "/api/v1/settings/get": {
        settings: {
          ...watch,
          version: 2,
          unitName: "",
          commandIds: [],
          outgoingCommand: "EXAMPLE",
          actionAuthority: "OPS",
          defaultTimezone: "UTC",
          ai: null,
        },
        revision: "1:1",
      },
      "/api/v1/settings/preferences": { timezone: "UTC" },
      "/api/v1/commands/list": {
        commands: [],
        version: "test",
        source: "synthetic",
        provenance: "synthetic",
        assignmentEnabled: false,
      },
      "/api/v1/watch-context/get": {
        context: watch,
        confirmations: {},
        updatedBy: null,
        updatedAt: null,
        canEdit: true,
        suggestions: [],
        defaultsSource: "Shared settings",
        suggestionState: "available",
      },
      "/api/v1/messages/list": {
        messages,
        meta: {
          page: 1,
          totalPages: 1,
          totalRecords: messages.length,
          messageHeaders: {
            "exercise0@r1": {
              type: "OPTASK COMMS",
              originator: "MERIDIAN",
              issuedAt: "2026-11-10T09:15:00Z",
            },
            "exercise1@r1": {
              type: "GENADMIN",
              originator: "TRAINING",
              issuedAt: "2026-11-10T08:00:00Z",
            },
          },
        },
      },
      "/api/v1/messages/options": { senders: [], messageTypes: [] },
      "/api/v1/notifications/list": {
        items: [],
        unread: 0,
        watermark: 0,
        nextBefore: null,
        catchingUp: false,
      },
      "/api/v1/message-drafts": { items: [] },
    })
  );
  await page.clock.setFixedTime(new Date("2026-11-10T10:30:00Z"));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (route.request().isNavigationRequest())
      return route.fulfill({ path: join(build, "index.html") });
    if (/^\/(assets\/|main\.js$|styles\.css$|main\.css$)/.test(path))
      return route.fulfill({ path: join(build, path) });
    if (path.endsWith("/GetIdentity")) return route.fulfill({ json: user });
    if (!responses.has(path)) throw Error(`Unexpected fixture request ${path}`);
    return route.fulfill({ json: responses.get(path) });
  });
}

for (const width of [390, 1280]) {
  test(`Watch Desk visual baselines at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await fixture(page);
    await page.goto(origin + "/messages");
    await expect(page.locator(".record-entry")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Account menu for watch" })).toBeVisible();
    await expect(page).toHaveScreenshot(`search-${width}.png`);
    await page.getByRole("button", { name: "New message", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Message builder" });
    await expect(dialog.getByLabel("Private drafts")).toBeEnabled();
    await expect(dialog).toHaveScreenshot(`builder-${width}.png`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Switch to dark mode/ }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "app-dark");
    await page.getByRole("button", { name: "Navigation menu" }).click();
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(page).toHaveScreenshot(`navigation-dark-${width}.png`);
  });
}
