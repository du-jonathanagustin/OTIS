import { expect } from "@playwright/test";
import { origin, test } from "./browser";

declare global {
  interface Window {
    noticeProbe: {
      contractRequest: typeof import("../../src/components/contract-request").contractRequest;
      AccountRequestError: typeof import("../../src/components/session").AccountRequestError;
    };
  }
}

// HIGH disables automatic notice polling. Each test owns a disposable page.
test.beforeEach(async ({ page }) => {
  await page.goto(origin + "/notices?desk=HIGH&probe");
});

for (const status of [401, 403]) {
  for (const endpoint of ["list", "message"] as const) {
    test(`${endpoint} preserves ${status} and the application exception before reading the body`, async ({
      page,
    }) => {
      const result = await page.evaluate(
        async ({ endpoint, status }) => {
          const browser: Window = window;
          const { contractRequest, AccountRequestError } = window.noticeProbe;
          const replies = [];
          for (const body of ['{"message":"private"}', "plain text", "", null]) {
            let decoded = false;
            browser.fetch = async () => {
              const response = new Response(body ?? new ReadableStream(), { status });
              const json = response.json.bind(response);
              response.json = async () => {
                decoded = true;
                if (body === null) throw new Error("Unfinished body");
                return json();
              };
              return response;
            };
            try {
              if (endpoint === "list") await contractRequest("POST /api/v1/xnet/list", {});
              else await contractRequest("POST /api/v1/xnet/message", { key: "synthetic" });
              throw new Error("Denial resolved");
            } catch (error) {
              if (!(error instanceof AccountRequestError)) throw error;
              replies.push([error.status, error.message, decoded]);
            }
          }
          return replies;
        },
        { endpoint, status },
      );
      expect(result).toEqual(Array(4).fill([status, "Notice access denied.", false]));
    });
  }
}

test("notice requests keep the caller signal through fetch and body cancellation", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const browser: Window = window;
    const { contractRequest, AccountRequestError } = window.noticeProbe;
    const events = [];
    for (const phase of ["before", "fetch", "body"]) {
      const controller = new AbortController();
      const { signal } = controller;
      if (phase === "before") controller.abort();
      const pending = () =>
        new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          controller.abort();
        });
      browser.fetch = async (_, init) => {
        if (init?.signal !== signal || init.cache !== "no-store") throw new Error("Lost options");
        if (phase === "before") signal.throwIfAborted();
        if (phase === "fetch") return pending();
        const response = Response.json({});
        response.json = pending;
        return response;
      };
      try {
        await contractRequest("POST /api/v1/xnet/list", {}, { signal, cache: "no-store" });
        throw new Error("Cancelled request resolved");
      } catch (error) {
        if (!signal.aborted || error instanceof AccountRequestError || !(error instanceof Error))
          throw error;
        events.push([phase, error.name, error === signal.reason, error.message]);
      }
    }
    return events;
  });
  // The account decoder normalizes body failures. Neither failure is a denial.
  expect(result).toEqual([
    ["before", "AbortError", true, expect.any(String)],
    ["fetch", "AbortError", true, expect.any(String)],
    ["body", "Error", false, "The server returned an unexpected response. Please retry."],
  ]);
});

test("a structured outage preserves its status and the next notice request recovers", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const browser: Window = window;
    const { contractRequest, AccountRequestError } = window.noticeProbe;
    browser.fetch = async () => Response.json({ message: "Retry later" }, { status: 503 });
    const read = () => contractRequest("POST /api/v1/xnet/list", {});
    const failure = await read().catch((error: unknown) => {
      if (!(error instanceof AccountRequestError)) throw error;
      return [error.status, error.message];
    });
    browser.fetch = async () => Response.json({ items: [] });
    return [failure, await read()];
  });
  expect(result).toEqual([[503, "Retry later"], { items: [] }]);
});
