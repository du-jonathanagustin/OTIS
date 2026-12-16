import { expect, spyOn, test } from "bun:test";
import { contractRequest } from "./contract-request";
import { AccountRequestError } from "./session";
import { beginSessionAccess } from "./session-access";

async function rejectionOf(request: Promise<unknown>): Promise<unknown> {
  try {
    await request;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the notice request to reject, but it resolved");
}

const reads = [
  {
    path: "/api/v1/xnet/list",
    body: {},
    send: () => contractRequest("POST /api/v1/xnet/list", {}),
  },
  {
    path: "/api/v1/xnet/message",
    body: { key: "synthetic" },
    send: () => contractRequest("POST /api/v1/xnet/message", { key: "synthetic" }),
  },
];

const denials = {
  json: (status: number) => Response.json({ message: "Synthetic private detail" }, { status }),
  malformed: (status: number) => new Response("not JSON", { status }),
  empty: (status: number) => new Response(null, { status }),
  unreadable: (status: number) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("Synthetic body failure"));
        },
      }),
      { status }
    ),
};

// Only fetch is substituted. Both sessionFetch and accountRequest see the real Response.
// These cases own the session gate and global fetch until their finally blocks run.
for (const read of reads) {
  for (const status of [401, 403]) {
    for (const [kind, reply] of Object.entries(denials)) {
      test.serial(`${read.path} rejects ${status} before decoding the ${kind} body`, async () => {
        const response = reply(status);
        const json = spyOn(response, "json");
        // A clone can be consumed without setting bodyUsed on the original response.
        const clone = spyOn(response, "clone");
        const fetch = spyOn(globalThis, "fetch").mockResolvedValue(response);
        const access = beginSessionAccess();
        try {
          access.accept("synthetic-viewer", null);
          const failure = await rejectionOf(read.send());
          expect(fetch).toHaveBeenCalledTimes(1);
          const [path, init] = fetch.mock.calls[0]!;
          expect(path).toBe(read.path);
          expect(init?.method).toBe("POST");
          expect(init?.body).toBe(JSON.stringify(read.body));
          expect(json).not.toHaveBeenCalled();
          expect(response.bodyUsed).toBe(false);
          expect(failure).toBeInstanceOf(AccountRequestError);
          if (!(failure instanceof AccountRequestError)) throw failure;
          expect(failure.constructor).toBe(AccountRequestError);
          expect(failure.status).toBe(status);
          expect(failure.message).toBe("Notice access denied.");
          expect(clone).not.toHaveBeenCalled();
        } finally {
          access.release();
          fetch.mockRestore();
          clone.mockRestore();
          json.mockRestore();
        }
      });
    }
  }

  test.serial(`${read.path} still decodes an outage and the next successful response`, async () => {
    const outage = Response.json({ message: "Retry later" }, { status: 503 });
    const success = Response.json({ items: [] });
    const fetch = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(outage)
      .mockResolvedValue(success);
    const access = beginSessionAccess();
    try {
      access.accept("synthetic-viewer", null);
      const failure = await rejectionOf(read.send());
      expect(failure).toBeInstanceOf(AccountRequestError);
      expect(failure).toMatchObject({ status: 503, message: "Retry later" });
      expect(outage.bodyUsed).toBe(true);
      expect(await read.send()).toEqual({ items: [] });
      expect(success.bodyUsed).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      access.release();
      fetch.mockRestore();
    }
  });
}
