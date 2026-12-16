import { hasText } from "./text-value";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { messageHref } from "./calendar-links";
import { useSettingsReadScope, settingsRequest, type SettingsReply } from "./settings-data";

export interface ContextCitation {
  messageKey: string;
  auditId: string;
  setId: string;
  recordedAt: string;
  startByte: number;
  endByte: number;
  lineStart: number;
  lineEnd: number;
}
export interface ContextSuggestion {
  id: string;
  field: "operationName";
  values: string[];
  sources?: ContextCitation[];
}
export interface SuggestionsReply {
  suggestions: ContextSuggestion[];
  state: "available" | "unavailable";
  limited: boolean;
  revision: string;
}
function Citation({ source }: { source: ContextCitation }) {
  return (
    <Link
      to={messageHref(source.messageKey, "/calendar")}
      title={`${source.setId} · ${source.messageKey}`}
    >
      {source.setId} message ·{" "}
      {source.lineStart === source.lineEnd
        ? `line ${source.lineStart}`
        : `lines ${source.lineStart}–${source.lineEnd}`}
    </Link>
  );
}
interface WatchSuggestionsProps {
  active: boolean;
  current: string;
  revision?: string;
  dirty: boolean;
  onSaved: (reply: SettingsReply) => void;
}
/** Suggestions and their citations come from scoped messages. Only the
 * originating view may apply the result of an audited settings write. */
export function WatchSuggestions(props: WatchSuggestionsProps) {
  const scope = useSettingsReadScope();
  return props.active ? <SuggestionList key={scope} {...props} scope={scope} /> : null;
}
function SuggestionList({
  scope,
  current,
  revision,
  dirty,
  onSaved,
}: WatchSuggestionsProps & { scope: string }) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const client = useQueryClient();
  const access = useRef({ generation: 0 });
  const queryKey = ["settings", "suggestions", scope];
  const queryHash = hashKey(queryKey);
  useLayoutEffect(() => {
    const owner = access.current;
    // settingsRequest replaces the exact denied snapshot with null before
    // throwing. Observe that write even if recovery is batched with denial.
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.type === "updated" &&
        event.query.queryHash === queryHash &&
        event.action.type === "success" &&
        event.action.data === null
      ) {
        owner.generation++;
        setPending(false);
        setFailure("");
      }
    });
    return () => {
      owner.generation++;
      unsubscribe();
    };
  }, [client, queryHash]);
  const query = useQuery({
    queryKey,
    queryFn: async (context) => {
      const reply = await settingsRequest<SuggestionsReply>("suggestions", {}, context);
      if (!Array.isArray(reply.suggestions)) {
        throw new Error("Suggestions response is invalid");
      }
      return reply;
    },
    retry: false,
    staleTime: 15_000,
  });
  async function act(operation: "use-suggestion" | "dismiss-suggestion", suggestion: string) {
    // A click can reach an old render after denial or a batched recovery.
    // Only act on the exact successful snapshot that supplied this button.
    const live = client.getQueryState<SuggestionsReply>(queryKey);
    if (
      live?.status !== "success" ||
      live.data !== query.data ||
      query.isError ||
      pending ||
      dirty ||
      !hasText(revision)
    ) {
      return;
    }
    const owner = access.current;
    const generation = owner.generation;
    const currentAction = () => owner.generation === generation;
    setPending(true);
    setFailure("");
    try {
      const saved = await settingsRequest<SettingsReply>(operation, { suggestion, revision });
      if (!currentAction()) {
        return;
      }
      onSaved(saved);
      await query.refetch();
    } catch (error) {
      if (currentAction()) {
        setFailure(error instanceof Error ? error.message : "Could not save. Retry.");
      }
    } finally {
      if (currentAction()) {
        setPending(false);
      }
    }
  }
  const data = query.data;
  const others = data?.suggestions.filter((s) => s.values[0] !== current) ?? [];
  return (
    <section className="context-suggestions" aria-label="Source suggestions">
      <div className="settings-actions context-suggestions-heading">
        <h2>Suggestions from messages</h2>
        <button
          type="button"
          className="btn btn-sm"
          disabled={query.isFetching || pending}
          onClick={() => {
            void query.refetch();
          }}
        >
          Refresh
        </button>
      </div>
      <p>Operation and exercise names found in recent messages. Choose Use to apply one.</p>
      {dirty && <p>Save or cancel your changes before using or dismissing a suggestion.</p>}
      {failure && <p role="alert">{failure}</p>}
      {query.isPending && <p role="status">Loading suggestions…</p>}
      {(query.isError || data?.state === "unavailable") && (
        <p role="status">Suggestions are unavailable. Saved settings are still shown.</p>
      )}
      {data?.state === "available" && data.suggestions.length === 0 && (
        <p>No suggestions found in recent messages.</p>
      )}
      {data?.limited === true && <p>More suggestions may be available.</p>}
      {others.length > 1 && (
        <p className="context-conflict">
          Different names were found. Choose the one for this watch.
        </p>
      )}
      {data?.suggestions.map((suggestion) => (
        <article key={suggestion.id} className="context-suggestion">
          <h3>
            {suggestion.values.join(", ")}
            {suggestion.values[0] === current && <small> · matches current</small>}
          </h3>
          {suggestion.sources?.[0] ? (
            <Citation source={suggestion.sources[0]} />
          ) : (
            <p>Source unavailable</p>
          )}
          {suggestion.sources && suggestion.sources.length > 1 && (
            <details>
              <summary>+{suggestion.sources.length - 1} more sources</summary>
              <ul>
                {suggestion.sources.slice(1).map((s) => (
                  <li key={`${s.auditId}:${s.startByte}`}>
                    <Citation source={s} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="settings-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              aria-label={`Use ${suggestion.values.join(", ")}`}
              disabled={
                query.isError ||
                pending ||
                dirty ||
                !hasText(revision) ||
                !((suggestion.sources?.length ?? 0) > 0)
              }
              onClick={() => {
                void act("use-suggestion", suggestion.id);
              }}
            >
              Use
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm context-suggestion-dismiss"
              aria-label={`Dismiss ${suggestion.values.join(", ")}`}
              disabled={query.isError || pending || dirty || !hasText(revision)}
              onClick={() => {
                void act("dismiss-suggestion", suggestion.id);
              }}
            >
              Dismiss
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
