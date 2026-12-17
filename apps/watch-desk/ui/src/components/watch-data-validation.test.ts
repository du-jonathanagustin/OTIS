import { expect, spyOn, test } from "bun:test";
import { notificationItems, type DeskNotification } from "./notification-data";
import { readResponsibilities } from "./responsibility-data";
import { beginSessionAccess } from "./session-access";

test("overlapping notification pages keep the latest version for each notice", () => {
  const notice = (id: number, version: number): DeskNotification => ({
    id,
    version,
    kind: "traffic",
    context: "watch",
    messageKey: "record",
    at: "2026-11-05T08:00:00Z",
    detail: "",
    resolvedAt: null,
    count: 1,
    unread: true,
  });
  const page = (...items: DeskNotification[]) => ({
    items,
    unread: items.length,
    watermark: 5,
    nextBefore: null,
    catchingUp: false,
  });
  expect(
    notificationItems([page(notice(1, 1), notice(2, 4)), page(notice(1, 5), notice(2, 2))])
  ).toEqual([notice(1, 5), notice(2, 4)]);
});

test.serial(
  "responsibility reads reject invalid availability flags and preserve ordinary errors",
  async () => {
    const access = beginSessionAccess();
    const fetch = spyOn(globalThis, "fetch");
    try {
      access.accept("catalog-test", null);
      const read = (body: unknown, status = 200) => {
        fetch.mockResolvedValueOnce(Response.json(body, { status }));
        return readResponsibilities();
      };
      const catalog = {
        items: [{ id: "ops", kind: "department", name: "Operations", messageTypes: ["REF"] }],
        messageTypes: ["REF"],
        messageTypesLimited: false,
        observedTypesAvailable: true,
      };
      expect(await read(catalog)).toEqual(catalog);
      for (const field of ["messageTypesLimited", "observedTypesAvailable"]) {
        await expect(read({ ...catalog, [field]: "false" })).rejects.toThrow(
          "Message category availability could not be verified."
        );
      }
      await expect(read({ message: "Request expired" }, 409)).rejects.toThrow("Request expired");
      for (const body of [null, "unexpected", { message: 42 }]) {
        await expect(read(body, 500)).rejects.toThrow("The request could not be completed.");
      }
    } finally {
      fetch.mockRestore();
      access.release();
    }
  }
);
