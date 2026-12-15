import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { accountRequest } from "./session";

interface Status {
  status: "unconfigured" | "absent" | "stale" | "pending" | "ready" | "failed";
  summary?: { text: string; model: string; generatedAt: string; truncated: boolean };
}

export function MessageSummary({ source }: { source: string }) {
  const client = useQueryClient();
  const queryKey = ["reader-summary", source];
  const read = (generate: boolean, signal?: AbortSignal) =>
    accountRequest<Status>("/api/v1/summary", {
      method: "POST",
      signal,
      body: JSON.stringify({ key: source, generate }),
    });
  const result = useQuery({
    queryKey,
    queryFn: ({ signal }) => read(false, signal),
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 2500 : false),
  });
  const generate = useMutation({
    mutationFn: () => read(true),
    onSuccess: (data) => client.setQueryData(queryKey, data),
  });
  if (result.isPending) return <span role="status">Checking for a summary…</span>;
  if (result.isError || generate.isError) {
    return (
      <div role="alert">
        Could not load the summary.{" "}
        <button
          className="btn btn-xs"
          onClick={() => {
            generate.reset();
            void result.refetch();
          }}
        >
          Retry
        </button>
      </div>
    );
  }
  const { status, summary } = result.data;
  if (status === "unconfigured") {
    return (
      <p className="text-xs mb-2">
        Summaries require an administrator to configure a model in{" "}
        <Link className="link" to="/account?settings=ai">
          Settings
        </Link>
        .
      </p>
    );
  }
  if (status === "ready" && summary) {
    return (
      <section
        aria-label="AI-generated summary"
        className="rounded-lg bg-base-200 p-3 mb-3 text-sm"
      >
        <h3 className="font-semibold">AI-generated summary</h3>
        <p className="whitespace-pre-wrap break-words">{summary.text}</p>
        {summary.truncated && <p role="note">The source or generated text was shortened.</p>}
        <small>
          {summary.model} · {summary.generatedAt} · Verify against the original message.
        </small>
      </section>
    );
  }
  const busy = generate.isPending || status === "pending";
  return (
    <div className="flex items-center flex-wrap gap-2 mb-2 text-sm">
      {status === "failed" && (
        <span role="alert">Summary unavailable. Check the source and model connection.</span>
      )}
      {status === "stale" && <span>Summary out of date.</span>}
      <button
        type="button"
        className="btn btn-outline btn-xs"
        disabled={busy}
        onClick={() => generate.mutate()}
      >
        {busy ? "Summarizing…" : status === "failed" ? "Retry summary" : "Summarize"}
      </button>
    </div>
  );
}
