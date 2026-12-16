import { expect, type Page, type Request, type Route } from "@playwright/test";

type Operation = "timeline" | "list" | "search" | "detail";

export function sourcePath(operation: Operation) {
  return `/api/v1/messages/${operation}`;
}

function matches(request: Request, origin: string, operation: Operation, value?: string) {
  if (request.method() !== "POST" || request.url() !== new URL(sourcePath(operation), origin).href)
    return false;
  const body = request.postDataJSON();
  // Export also reads timeline, but without the Calendar's hybrid search mode.
  if (operation === "timeline") return body.mode === "hybrid" && !!body.from && !!body.to;
  if (operation === "detail") {
    return (
      body.key === value && body.dataset === (value?.startsWith("legacy:") ? "legacy" : "canonical")
    );
  }
  return body.dataset === "canonical" && (body.query ?? "").trim() === (value ?? "").trim();
}

export async function interceptRead(
  page: Page,
  origin: string,
  operation: "timeline" | "list",
  handle: (route: Route) => Promise<void>,
) {
  const url = new URL(sourcePath(operation), origin).href;
  const handler = (route: Route) =>
    matches(route.request(), origin, operation) ? handle(route) : route.fallback();
  await page.route(url, handler);
  return () => page.unroute(url, handler);
}

export function outage(route: Route) {
  return route.fulfill({
    status: 503,
    json: { code: "unavailable", message: "Controlled outage" },
  });
}

export async function retryRead(page: Page, operation: "timeline" | "list", status = 200) {
  const origin = page.url();
  const [response] = await Promise.all([
    page.waitForResponse((response) => matches(response.request(), origin, operation)),
    page.getByRole("button", { name: "Retry", exact: true }).click(),
  ]);
  expect(response.status()).toBe(status);
  const data = await response.json();
  if (status === 503) {
    expect(data).toMatchObject({ code: "unavailable", message: "Controlled outage" });
  } else {
    expect(Array.isArray(data.messages)).toBe(true);
    if (operation === "timeline") expect(Array.isArray(data.meta.timelineItems)).toBe(true);
    else expect(data.messages).toHaveLength(5);
  }
}

export async function reloadSharedSource(page: Page) {
  const url = new URL(page.url());
  const key = url.searchParams.get("record");
  if (!key) throw new Error("Privacy check requires a selected record");
  const query = url.searchParams.get("q") ?? "";
  const read = async (op: Operation, value: string) => {
    const response = await page.waitForResponse((r) => matches(r.request(), url.origin, op, value));
    expect(response.status()).toBe(200);
    const payload = await response.json();
    expect(Array.isArray(payload.messages)).toBe(true);
    expect(payload.messages.length).toBeGreaterThan(0);
    for (const message of payload.messages) expect(message.drafts ?? []).toEqual([]);
    return payload;
  };
  const [results, detail] = await Promise.all([
    read(query.trim() ? "search" : "list", query),
    read("detail", key),
    page.reload(),
  ]);
  expect(detail.messages).toEqual([expect.objectContaining({ sourceMessageId: key })]);
  return { results, detail };
}
