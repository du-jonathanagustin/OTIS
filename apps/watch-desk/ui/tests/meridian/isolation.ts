import { createHash } from "node:crypto";
import { lstatSync, existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function loopbackOrigin(input: string | undefined) {
  // Check the literal host too. URL normalizes integer addresses and dot segments.
  if (!input || !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}\/?$/.test(input)) {
    throw Error(
      "Set PRIORITY_3_BASE_URL to the isolated HTTP loopback origin with an explicit port",
    );
  }
  const url = new URL(input);
  if (!url.port) throw Error("A non-default loopback port is required");
  return url.origin;
}

function outsideGit(root: string) {
  for (let dir = root; ; dir = dirname(dir)) {
    // A linked worktree has a .git file in place of a directory.
    const bare = ["HEAD", "objects", "refs"].every((name) => existsSync(join(dir, name)));
    if (bare || lstatSync(join(dir, ".git"), { throwIfNoEntry: false }))
      throw Error("Meridian evidence must stay outside Git");
    if (dirname(dir) === dir) break;
  }
}

export function evidenceRoot(parent = tmpdir()) {
  const root = realpathSync(parent);
  outsideGit(root);
  return mkdtempSync(join(root, "otis-meridian-"));
}

export function workerEvidence(run: string | undefined) {
  if (
    !run ||
    !/^otis-meridian-[a-zA-Z0-9]{6}$/.test(basename(run)) ||
    dirname(run) !== realpathSync(tmpdir()) ||
    realpathSync(run) !== run
  ) {
    throw Error("Expected a private Meridian directory under the temporary root");
  }
  outsideGit(run);
  for (const child of ["results", "results.json"]) {
    const path = join(run, child);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("Redirected evidence path");
  }
  return run;
}

const pinnedAmendment =
  "sha256:fca90b907a8366b75d546065dbfd1badc6de5f16807a6dc261c91cf0ef2d9039@priority-1-demo-v1";

export function amendmentKey() {
  const directory = fileURLToPath(
    new URL("../../../../../backend/config/priority-2/", import.meta.url),
  );
  const rows: { name: string; file: string; sourceKey: string }[] = JSON.parse(
    readFileSync(join(directory, "sources.json"), "utf8"),
  );
  const matches = rows.filter((row) => row.name === "amendment");
  const hash = createHash("sha256")
    .update(readFileSync(join(directory, "amendment.txt")))
    .digest("hex");
  if (
    matches.length !== 1 ||
    matches[0].file !== "amendment.txt" ||
    matches[0].sourceKey !== pinnedAmendment ||
    matches[0].sourceKey !== `sha256:${hash}@priority-1-demo-v1`
  ) {
    throw Error("Expected one pinned fictional Meridian amendment");
  }
  return matches[0].sourceKey;
}

// Scope the read to the selected calendar, excluding export and unrelated requests.
export function calendarRead(
  body: {
    dataset?: string;
    mode?: string;
    query?: string;
    from?: string;
    to?: string;
    filters?: { commandIds?: string[]; unassignedOnly?: boolean; noCommands?: boolean };
  },
  date: string,
  day: boolean,
  ship?: string,
) {
  if (body.dataset !== "canonical" || body.mode !== "hybrid" || body.query !== "") return false;
  const start = Date.parse(body.from ?? "");
  const end = Date.parse(body.to ?? "");
  const midnight = Date.parse(date + "T00:00:00Z");
  if (!(start <= midnight && end > midnight)) return false;
  if (day && (start !== midnight || end !== midnight + 86_400_000)) return false;
  if (!ship) return true;
  const filters = body.filters;
  return (
    filters?.commandIds?.length === 1 &&
    filters.commandIds[0] === "demo-" + ship &&
    filters.noCommands === false &&
    filters.unassignedOnly === false
  );
}

export function calendarReturn(href: string, origin: string, key: string) {
  const url = new URL(href, origin);
  const returns = url.searchParams.getAll("returnTo");
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.pathname !== "/messages" ||
    url.searchParams.getAll("record").length !== 1 ||
    url.searchParams.get("record") !== key ||
    returns.length !== 1 ||
    !returns[0].startsWith("/calendar?")
  )
    return false;
  const params = new URL(returns[0], origin).searchParams;
  return (
    params.getAll("date").length === 1 &&
    params.get("date") === "2026-11-10" &&
    params.getAll("view").length === 1 &&
    params.get("view") === "day"
  );
}
