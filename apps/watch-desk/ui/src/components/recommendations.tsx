import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { accountRequest, useSession } from "./session";
import { sourceScopeKey } from "./source-data";
import type { RecommendationsPreferences, RecommendationsResults } from "../contracts.generated";

export function InterestEditor() {
  const { session, refresh } = useSession();
  const client = useQueryClient();
  const [edit, setEdit] = useState<{ topics: string; description: string }>();
  const initial = {
    topics: session?.interests?.tags.join(", ") ?? "",
    description: session?.interests?.description ?? "",
  };
  const draft = edit ?? initial;
  const save = useMutation({
    mutationFn: (data: RecommendationsPreferences) =>
      accountRequest<RecommendationsPreferences>("/api/v1/account/interests", {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    onSuccess: async () => {
      client.removeQueries({ queryKey: ["recommendations"] });
      await refresh();
      setEdit(undefined);
    },
  });
  return (
    <form
      aria-label="Message interests"
      className="card border border-base-300 bg-base-100 p-6 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          tags: draft.topics
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
          description: draft.description.trim(),
        });
      }}
    >
      <h2 className="text-lg font-semibold">Message interests</h2>
      <label className="flex flex-col gap-1">
        Topics
        <input
          className="input w-full"
          placeholder="Library, meetings, events"
          maxLength={504}
          disabled={save.isPending}
          value={draft.topics}
          onChange={(event) => {
            save.reset();
            setEdit({ ...draft, topics: event.target.value });
          }}
        />
      </label>
      <p className="text-sm">
        Separate up to 12 topics with commas. Each topic can have 40 characters.
      </p>
      <label className="flex flex-col gap-1">
        Describe what you want to see on Shift
        <input
          className="input w-full"
          maxLength={400}
          disabled={save.isPending}
          value={draft.description}
          onChange={(event) => {
            save.reset();
            setEdit({ ...draft, description: event.target.value });
          }}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary btn-sm" disabled={!edit || save.isPending}>
          Save interests
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          disabled={save.isPending || (!edit && !session?.interests)}
          onClick={() => save.mutate({ tags: [], description: "" })}
        >
          Clear interests
        </button>
      </div>
      {save.isError && <p role="alert">{save.error.message}</p>}
      {save.isSuccess && <p role="status">Interests saved.</p>}
    </form>
  );
}

export function Recommendations() {
  const { session } = useSession();
  const result = useQuery({
    queryKey: ["recommendations", session?.user?.id, sourceScopeKey(session), session?.interests],
    queryFn: ({ signal }) =>
      accountRequest<RecommendationsResults>("/api/v1/recommendations", {
        signal,
        cache: "no-store",
      }),
    enabled: !!session?.interests,
    retry: false,
    gcTime: 0,
  });
  if (!session?.interests) return null;
  return (
    <section
      className="card border border-base-300 bg-base-100 p-4 gap-2"
      aria-label="Recommended messages"
    >
      <h2 className="font-semibold">Recommended messages</h2>
      <p className="text-sm">
        Live matches for your{" "}
        <Link className="link" to="/account#interests">
          interests
        </Link>
        . Your sign-in briefing stays fixed.
      </p>
      {result.isPending ? (
        <p role="status">Finding matches…</p>
      ) : result.isError ? (
        <button type="button" className="btn btn-sm" onClick={() => void result.refetch()}>
          Retry recommendations
        </button>
      ) : result.data.items.length === 0 ? (
        <p>No matches in your current scope.</p>
      ) : (
        <ul className="space-y-1">
          {result.data.items.map((item) => (
            <li key={item.messageKey}>
              <Link
                className="link break-words"
                to={`/messages?${new URLSearchParams({ record: item.messageKey })}`}
              >
                {item.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
