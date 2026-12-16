// Inspect the decoded JSON from both shared reads before the existing wire-text
// assertion. JSON.stringify escapes line breaks, quotes and backslashes.
export function assertPrivateTextAbsent(
  shared: { results: unknown; detail: unknown },
  privateText: string,
) {
  if (!privateText) throw new Error("Expected a nonempty privacy marker");
  for (const scope of ["results", "detail"] as const) {
    const pending: unknown[] = [shared[scope]];
    while (pending.length) {
      const value = pending.pop();
      if (typeof value === "string") {
        if (value.includes(privateText)) {
          // Do not put the matched literal or surrounding payload in the report.
          throw new Error("Private marker found in shared " + scope);
        }
      } else if (value !== null && typeof value === "object") {
        for (const [name, child] of Object.entries(value)) {
          pending.push(name, child);
          // Canonical detail carries another layer of JSON in this string.
          if (name === "structuredPayloadJson" && typeof child === "string" && child) {
            try {
              pending.push(JSON.parse(child));
            } catch {
              throw new Error("Cannot check malformed structured payload in shared " + scope);
            }
          }
        }
      }
    }
  }
}
