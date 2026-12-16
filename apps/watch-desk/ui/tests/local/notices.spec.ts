import { deskStyles } from "./styles";
import type { XnetNotice } from "../../src/gen/contracts";
import { expect } from "@playwright/test";
import { test, origin } from "./browser";

const notice: XnetNotice = {
  id: "synthetic-1",
  version: 3,
  sentAt: "2026-11-05T10:00:01Z",
  unread: true,
  clearedAt: null,
  acknowledgedAt: "2026-11-05T09:00:00Z",
  payload: {
    shipId: "Tern",
    count: 2,
    highestPrecedence: "ROUTINE",
    firstWaitingAt: "2026-11-05T08:00:00Z",
    latestWaitingAt: "2026-11-05T10:00:00Z",
  },
};

test("later traffic requires versioned acknowledgement and failed writes stay actionable", async ({
  notices,
  page,
}) => {
  const requests: unknown[] = [];
  await page.route(origin + "/api/v1/xnet/list", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...notice,
            unread: requests.length < 2,
            acknowledgedAt: requests.length < 2 ? notice.acknowledgedAt : "2026-11-05T10:10:00Z",
          },
        ],
      },
    }),
  );
  await page.route(origin + "/api/v1/xnet/acknowledge", (route) => {
    expect(route.request().method()).toBe("POST");
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: requests.length === 1 ? { error: "Synthetic outage" } : {} });
  });
  await notices.open("LOW");
  await expect(notices.list).toContainText("new traffic since acknowledgement");
  await expect(notices.list).toContainText("2 messages · ROUTINE · since 0800Z");
  await notices.acknowledge.press("Enter");
  await expect(notices.banner.getByRole("alert")).toContainText("Could not acknowledge");
  await page.keyboard.press("Tab");
  await expect(notices.acknowledge).toBeFocused();
  await notices.acknowledge.press("Enter");
  await expect(notices.list).toContainText("Acknowledged by you at 1010Z");
  await expect(notices.acknowledge).toHaveCount(0);
  await expect(notices.list.getByRole("listitem")).toBeFocused();
  await expect(notices.banner.getByRole("alert")).toHaveCount(0);
  const expected = { shipId: "Tern", id: "synthetic-1", version: 3 };
  expect(requests).toEqual([expected, expected]);
});

test("cleared notices appear only in history and HIGH omits the notice feed", async ({
  notices,
  page,
}) => {
  let reads = 0;
  await page.route(origin + "/api/v1/xnet/list", (route) => {
    reads++;
    return route.fulfill({
      json: {
        items: [
          {
            ...notice,
            payload: { ...notice.payload, count: 1 },
            clearedAt: "2026-11-05T11:00:00Z",
            unread: false,
          },
        ],
      },
    });
  });
  await notices.open("LOW");
  const history = notices.banner.getByText("Cleared traffic notice history");
  await expect(history).toBeVisible();
  await expect(notices.list).toHaveCount(0);
  await history.click();
  await expect(notices.list).toContainText("1 message · ROUTINE");
  await expect(notices.list).toContainText("cleared 1100Z");
  await expect(notices.acknowledge).toHaveCount(0);
  const before = reads;
  await notices.open("HIGH");
  await expect(notices.banner).toContainText("Desk: HIGH (fictional)");
  await expect(history).toHaveCount(0);
  expect(reads).toBe(before);
});

for (const input of ["keyboard", "pointer"]) {
  test(`inbox retains focus and Escape after ${input} acknowledgement of the second notice`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: input === "pointer" ? 360 : 1380, height: 800 });
    const writes: unknown[] = [];
    await page.route(origin + "/api/v1/notifications/list", (route) =>
      route.fulfill({
        json: { items: [], unread: 0, watermark: 0, nextBefore: null, catchingUp: false },
      }),
    );
    await page.route(origin + "/api/v1/xnet/list", (route) =>
      route.fulfill({
        json: {
          items: [
            notice,
            {
              ...notice,
              id: "synthetic-2",
              version: 4,
              payload: { ...notice.payload, shipId: "Finch" },
              unread: !writes.length,
              acknowledgedAt: writes.length ? "2026-11-05T10:10:00Z" : null,
            },
          ],
        },
      }),
    );
    await page.route(origin + "/api/v1/xnet/acknowledge", (route) => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: {} });
    });
    await page.goto(origin + "/notices?inbox&desk=LOW");
    await page.addStyleTag({ content: deskStyles + "\n* {box-sizing: border-box}" });
    const bell = page.getByRole("button", { name: /^Notifications/ });
    await expect(bell).toHaveAccessibleName("Notifications, 2 unread");
    if (input === "pointer") await bell.click();
    else await bell.press("Enter");
    const panel = page.getByRole("region", { name: "Notifications" });
    const rows = panel.getByRole("listitem");
    await expect(rows).toHaveCount(2);
    const target = panel.getByRole("button", { name: "Acknowledge traffic notice for Finch" });
    if (input === "pointer") {
      await target.click();
    } else {
      const first = rows.first().getByRole("button");
      for (let i = 0; i < 6 && !(await first.evaluate((b) => b === document.activeElement)); i++) {
        await page.keyboard.press("Tab");
      }
      await expect(first).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(rows.nth(1)).toContainText("Acknowledged by you at 1010Z");
    await expect(target).toHaveCount(0);
    await expect(
      rows.first().getByRole("button", { name: /Acknowledge traffic notice for Tern/ }),
    ).toBeEnabled();
    await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
    expect(writes).toEqual([{ shipId: "Finch", id: "synthetic-2", version: 4 }]);
    expect.soft(await rows.nth(1).evaluate((row) => row === document.activeElement)).toBe(true);
    await page.keyboard.press("Escape");
    await expect.soft(bell).toBeFocused();
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toHaveCount(0);
  });
}
