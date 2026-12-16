import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { interceptRead, outage, reloadSharedSource, retryRead } from "../journey/source-reads";

const origin = "https://otis.invalid";
const key = "fictional@r1";
const record = { sourceMessageId: key, subject: "Synthetic watch" };
let bundle: string;
test.beforeAll(() => {
  bundle = execFileSync(
    "bun",
    ["--no-install", fileURLToPath(new URL("./build.ts", import.meta.url)), "source"],
    { encoding: "utf8", maxBuffer: 4_000_000 },
  );
});

test.beforeEach(async ({ page }) => {
  await page.context().route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/panel.js")
      return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (url.pathname === "/reads")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><body><script type="module" src="/panel.js"></script></body>',
      });
    if (request.method() === "POST") {
      switch (url.pathname) {
        case "/api/v1/messages/timeline":
          return route.fulfill({
            json: { messages: [], meta: { timelineItems: [], reviewItems: [] } },
          });
        case "/api/v1/messages/list":
        case "/api/v1/messages/search":
        case "/api/v1/messages/detail":
          return route.fulfill({ json: { messages: [record], meta: {} } });
      }
    }
    return route.abort();
  });
});

test("timeline decodes repeated 503 errors before a successful empty response", async ({
  page,
}) => {
  const restore = await interceptRead(page, origin, "timeline", outage);
  await page.goto(origin + "/reads");
  await expect(page.getByRole("status")).toHaveText("Controlled outage");
  await retryRead(page, "timeline", 503);
  await expect(page.getByRole("status")).toHaveText("Controlled outage");
  await restore();
  await retryRead(page, "timeline");
  await expect(page.getByRole("status")).toHaveText("0 events");
});

for (const query of ["", "watch"]) {
  test(`reload pairs ${query ? "search" : "list"} with the selected source detail`, async ({
    page,
  }) => {
    await page.goto(origin + "/reads?" + new URLSearchParams({ record: key, q: query }));
    await expect(page.getByRole("status")).toHaveText("1 records, Synthetic watch");
    const shared = await reloadSharedSource(page);
    expect(shared.results.messages).toEqual([record]);
    expect(shared.detail.messages).toEqual([record]);
    await expect(page.getByRole("status")).toHaveText("1 records, Synthetic watch");
  });
}

test("empty list, failed retry and restored five-record response stay distinct", async ({
  page,
}) => {
  const records = Array.from({ length: 5 }, (_, i) => ({
    ...record,
    sourceMessageId: "fixture-" + i,
  }));
  await interceptRead(page, origin, "list", (route) =>
    route.fulfill({ json: { messages: records, meta: { totalRecords: 5 } } }),
  );
  const restore = await interceptRead(page, origin, "list", outage);
  const empty = await interceptRead(page, origin, "list", (route) =>
    route.fulfill({ json: { messages: [], meta: { totalRecords: 0 } } }),
  );
  await page.goto(origin + "/reads?list");
  const result = page.getByRole("status");
  await expect(result).toHaveText("0 records");
  await empty();
  await retryRead(page, "list", 503);
  await expect(result).toHaveText("Controlled outage");
  await restore();
  await retryRead(page, "list");
  await expect(result).toHaveText("5 records");
});
