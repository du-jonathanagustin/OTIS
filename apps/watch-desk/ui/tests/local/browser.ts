import { ShipsSidebar } from "../journey/pages/ships";
import { roster } from "./roster";
import { Notices } from "./pages/notices";
import { test as base, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CalendarExport } from "./pages/calendar-export";

export const origin = "https://otis.invalid";
let bundle: string;
base.beforeAll(() => {
  bundle = execFileSync(
    "bun",
    ["--no-install", fileURLToPath(new URL("./build.ts", import.meta.url))],
    { encoding: "utf8", maxBuffer: 4_000_000 },
  );
});

export const test = base.extend<{ panel: CalendarExport; notices: Notices; ships: ShipsSidebar }>({
  ships: async ({ page }, use) => {
    await use(new ShipsSidebar(page));
  },
  notices: async ({ page }, use) => {
    await use(new Notices(page));
  },
  panel: async ({ page }, use) => {
    await use(new CalendarExport(page));
  },
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.context().route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin === origin &&
        ["/calendar", "/notices", "/ships", "/reader", "/controls"].includes(url.pathname)
      ) {
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><meta charset="utf-8"><style>body,dialog {font: 16px system-ui; color:#183854} button {padding:6px 12px} :root {--brand-space-2:6px; --brand-space-3:10px}</style><div id="root"></div><script src="/panel.js"></script>',
        });
      }
      if (url.href === origin + "/api/v1/commands/list" && route.request().method() === "POST") {
        return route.fulfill({ json: roster });
      }
      if (url.href === origin + "/panel.js")
        return route.fulfill({ contentType: "text/javascript", body: bundle });
      errors.push(url.href);
      return route.abort();
    });
    await use(page);
    expect(errors).toEqual([]);
  },
});
