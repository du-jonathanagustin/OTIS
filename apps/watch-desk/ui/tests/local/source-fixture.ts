// Only the transport and decoder are production code. This harness supplies the calls.
import { readSource } from "../../src/components/source-data";

const params = new URLSearchParams(location.search);
const key = params.get("record");
const query = params.get("q") ?? "";
const status = document.createElement("p");
status.role = "status";
document.body.append(status);

async function load() {
  try {
    if (params.has("list")) {
      const result = await readSource("list", { dataset: "canonical", query });
      status.textContent = result.messages.length + " records";
    } else if (key) {
      const [results, detail] = await Promise.all([
        readSource(query ? "search" : "list", { query, dataset: "canonical" }),
        readSource("detail", { key, dataset: "canonical" }),
      ]);
      status.textContent = results.messages.length + " records, " + detail.messages[0].subject;
    } else {
      const result = await readSource("timeline", {
        dataset: "canonical",
        mode: "hybrid",
        query,
        from: "2026-11-04T00:00:00Z",
        to: "2026-11-05T00:00:00Z",
      });
      status.textContent = result.meta.timelineItems?.length + " events";
    }
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Unknown failure";
  }
}
const retry = document.createElement("button");
retry.textContent = "Retry";
retry.onclick = load;
document.body.append(retry);
void load();
