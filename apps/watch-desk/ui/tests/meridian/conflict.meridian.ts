import { expect, test, type APIRequestContext } from "@playwright/test";
import { join } from "node:path";
import { DeskNavigation } from "../journey/pages/navigation";
import { amendmentKey, loopbackOrigin } from "./isolation";
import { DemoSignIn, MeridianCalendar } from "./planning";

const rejection = "Synthetic browser check: reject first alternative";
const acceptance = "Synthetic browser check: preserve fixed source window";

test.beforeAll(({}, info) => {
  const run = process.env.OTIS_MERIDIAN_RUN;
  if (!run || info.project.outputDir !== join(run, "results"))
    throw Error("Use the Meridian config without an output override");
  if (
    process.env.OTIS_MERIDIAN_STAGE !== "conflict" ||
    info.config.workers !== 1 ||
    info.project.retries !== 0 ||
    info.project.repeatEach !== 1 ||
    info.repeatEachIndex !== 0
  )
    throw Error(
      "A fresh isolated conflict stage requires one worker, one execution and no retries",
    );
  loopbackOrigin(process.env.PRIORITY_3_BASE_URL);

  // No trusted launcher binds this origin and its backing resources to this run.
  // Fail before page/context setup or the first HTTP request, even with demo flags.
  throw new Error("Meridian execution prohibited: no exclusive disposable launcher binding");
});

async function readLocal(request: APIRequestContext, path: string) {
  const response = await request.get(path, { maxRedirects: 0, timeout: 10_000 });
  expect(response.status(), path).toBe(200);
  return response.json();
}

test("Meridian keeps the source fixed while a local training conflict is rejected then accepted", async ({
  page,
  context,
  baseURL,
}, info) => {
  const origin = loopbackOrigin(baseURL);
  const expectedSource = amendmentKey();
  const calendar = new MeridianCalendar(page, origin);
  const navigation = new DeskNavigation(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  // Navigation redirects can bypass route callbacks. Observe the entire chain too.
  context.on("request", (request) => {
    if (new URL(request.url()).origin !== origin) errors.push("Off-origin request");
  });
  await context.routeWebSocket(/.*/, (socket) => {
    errors.push("Unexpected WebSocket");
    return socket.close();
  });
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    return route.abort();
  });

  async function screenshot(name: string) {
    await page.screenshot({ path: info.outputPath("calendar-" + name + ".png"), fullPage: true });
  }

  await test.step("Verify the ready Rust demo before entering the fictional admin session", async () => {
    const health = await readLocal(context.request, "/api/health");
    expect(health.backend).toBe("rust");
    expect(health.publicationReady).toBe(true);
    const ready = await readLocal(context.request, "/api/ready");
    expect(ready.publicationReady).toBe(true);
    expect(ready.modelReady).toBe(true);
    const roles = await readLocal(context.request, "/__ark/mock-roles");
    expect(roles.roles.some((role: { name: string }) => role.name === "admin")).toBe(true);
    await new DemoSignIn(page).signIn(origin);
    const session = await readLocal(context.request, "/api/v1/auth/session");
    expect(session.authMode).toBe("local_demo");
    expect(session.planningDemo).toBe(true);
    expect(session.user?.role).toBe("admin");
    expect(typeof session.user?.id === "string" && session.user.id.length > 0).toBe(true);
  });

  const sourceHref =
    await test.step("Inspect P-01, the provisional assessment and the amendment", async () => {
      await calendar.open("Day");
      await expect(calendar.panel).toBeVisible();
      await expect(calendar.conflict).toBeVisible();
      await expect(
        calendar.panel.getByText("Overlap: 2026-11-10 10:45–11:15 UTC", { exact: true }),
      ).toBeVisible();
      await expect(
        calendar.panel.getByText("Earliest feasible alternative: 2026-11-10 11:15–11:45 UTC", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(calendar.panel.getByText(/Provisional assessment/)).toBeVisible();
      await expect(calendar.accept).toHaveCount(0);
      await expect(calendar.history("accept")).toHaveCount(0);
      await expect(calendar.history("reject")).toHaveCount(0);
      const href = await calendar.fixedSource(expectedSource);
      await calendar.expectInterval("10:45", "11:15");
      await expect(calendar.localBlock).toHaveAttribute("href", /#personnel-planning-heading$/);
      await screenshot("conflict");
      return href;
    });

  const rejected =
    await test.step("Reject the move and retain the conflict after reload", async () => {
      expect(errors).toEqual([]);
      await calendar.decide("reject", rejection);
      const training = calendar.training.getByText("2026-11-10 10:45–11:15 UTC", { exact: true });
      const saved = await calendar.expectDecision("reject", rejection);
      await expect(training).toBeVisible();
      expect(await calendar.fixedSource(expectedSource)).toBe(sourceHref);
      await page.reload();
      expect(await calendar.expectDecision("reject", rejection)).toBe(saved);
      await expect(training).toBeVisible();
      await expect(calendar.conflict).toBeVisible();
      expect(await calendar.fixedSource(expectedSource)).toBe(sourceHref);
      await calendar.expectInterval("10:45", "11:15");
      await screenshot("rejected");
      return saved;
    });

  await test.step("Accept a new proposal and persist both decisions without moving the fixed event", async () => {
    expect(errors).toEqual([]);
    await calendar.decide("accept", acceptance);
    const training = calendar.training.getByText("2026-11-10 11:15–11:45 UTC", { exact: true });
    const saved = await calendar.expectDecision("accept", acceptance);
    await expect(training).toBeVisible();
    expect(await calendar.fixedSource(expectedSource)).toBe(sourceHref);
    await page.reload();
    await expect(training).toBeVisible();
    expect(await calendar.expectDecision("accept", acceptance)).toBe(saved);
    expect(await calendar.expectDecision("reject", rejection)).toBe(rejected);
    await expect(calendar.conflict).toHaveCount(0);
    expect(await calendar.fixedSource(expectedSource)).toBe(sourceHref);
    await calendar.expectInterval("11:15", "11:45");
    await screenshot("accepted");
  });

  await test.step("Keep one accepted local block in Week and Month", async () => {
    for (const view of ["Week", "Month"] as const) {
      await calendar.open(view);
      await calendar.expectInterval("11:15", "11:45");
      await screenshot("accepted-" + view.toLowerCase());
    }
  });

  await test.step("Exclude the next day and Halyard, then restore Meridian", async () => {
    await calendar.open("Day", "2026-11-11");
    await expect(calendar.localBlock).toHaveCount(0);
    await expect(calendar.panel).toHaveCount(0);
    await calendar.open("Day", "2026-11-10", "halyard");
    await expect(calendar.localBlock).toHaveCount(0);
    await expect(calendar.panel).toHaveCount(0);
    await calendar.open("Day", "2026-11-10", "meridian");
    await calendar.expectInterval("11:15", "11:45");
    await expect(calendar.panel).toBeVisible();
  });

  await test.step("Reach Assigned work from the accepted plan on a narrow display", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await calendar.expectInterval("11:15", "11:45");
    await calendar.history("accept").scrollIntoViewIfNeeded();
    await navigation.toggle.click();
    await navigation.destination("Assigned work").click();
    await expect(page.getByRole("region", { name: "Task queue", exact: true })).toBeVisible();
  });
  expect(errors).toEqual([]);
});
