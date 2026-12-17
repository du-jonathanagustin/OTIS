import { hasText } from "./text-value";
import { contractRequest } from "./contract-request";
import { settingsRequest, useSettings } from "./settings-data";
import { useMutation } from "@tanstack/react-query";
import type { DeskNetwork } from "./xnet-data";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  readXnetItems,
  useDeskScope,
  useAcknowledgeXnet,
  useDeskNetwork,
  useShipName,
  useXnetNotices,
  xnetTime,
  xnetTitle,
  type XnetMessageNotice,
  type XnetNotice,
} from "./xnet-data";
import { AppButton, Notice } from "./ui";
import "./xnet.css";

export function DeskNetworkLabel() {
  const desk = useDeskNetwork();
  if (!desk) {
    return null;
  }
  return (
    <p className="xnet-view-note">
      Desk: {desk === "ALL" ? "ALL networks (fictional)" : `${desk} (fictional)`}. This filters the
      demo view. Station permissions still apply.
    </p>
  );
}
export function XnetNoticeList({ items }: { items: XnetNotice[] }) {
  return items.length === 0 ? null : <XnetNoticeItems items={items} />;
}
function XnetNoticeItems({ items }: { items: XnetNotice[] }) {
  const acknowledge = useAcknowledgeXnet();
  const shipName = useShipName();
  return (
    <div className="xnet-notices">
      {acknowledge.isError && (
        <Notice tone="error" role="alert">
          Could not acknowledge notice. Try Acknowledge again.
        </Notice>
      )}
      <ul aria-label="Cross-network traffic notices">
        {items.map((notice) => {
          const ship = shipName(notice.payload.shipId);
          const prominent = ["FLASH", "IMMEDIATE"].includes(notice.payload.highestPrecedence);
          return (
            <li
              key={notice.id}
              tabIndex={-1}
              className={`xnet-notice ${prominent && !hasText(notice.clearedAt) ? "xnet-prominent" : "xnet-quiet"}`}
            >
              <strong>
                {hasText(notice.clearedAt)
                  ? `HIGH (fictional) traffic notice for ${ship} · ${notice.payload.count} ${notice.payload.count === 1 ? "message" : "messages"} · ${notice.payload.highestPrecedence}`
                  : xnetTitle(notice, ship)}
              </strong>
              <span title={notice.payload.latestWaitingAt}>
                Latest waiting {xnetTime(notice.payload.latestWaitingAt)}
              </span>
              {hasText(notice.clearedAt) ? (
                <span>
                  cleared{" "}
                  <time dateTime={notice.clearedAt} title={notice.clearedAt}>
                    {xnetTime(notice.clearedAt)}
                  </time>
                </span>
              ) : (
                <>
                  {hasText(notice.acknowledgedAt) && (
                    <span>
                      Acknowledged by you at {xnetTime(notice.acknowledgedAt)}
                      {notice.unread ? " · new traffic since acknowledgement" : ""}
                    </span>
                  )}
                  {notice.unread && (
                    <AppButton
                      size="sm"
                      disabled={acknowledge.isPending}
                      aria-label={`Acknowledge traffic notice for ${ship}`}
                      onClick={(event) => {
                        // Keep Escape inside the inbox even after a pointer click removes the button.
                        event.currentTarget.closest("li")?.focus({ preventScroll: true });
                        acknowledge.mutate(notice);
                      }}
                    >
                      Acknowledge
                    </AppButton>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
export function XnetBanner() {
  const desk = useDeskNetwork();
  const feed = useXnetNotices();
  const items = feed.data?.items ?? [];
  if (!desk) {
    return null;
  }
  return (
    <section className="xnet-banner" aria-label="Fictional desk network">
      <DeskNetworkLabel />
      {desk !== "HIGH" &&
        (feed.isError ? (
          <Notice tone="error" role="alert">
            Cross-network notices unavailable.{" "}
            <AppButton size="sm" onClick={() => void feed.refetch()}>
              Retry notices
            </AppButton>
          </Notice>
        ) : feed.isPending ? (
          <Notice role="status">Loading cross-network notices…</Notice>
        ) : (
          <>
            <XnetNoticeList items={items.filter((n) => !hasText(n.clearedAt))} />
            {items.some((n) => hasText(n.clearedAt)) && (
              <details>
                <summary>Cleared traffic notice history</summary>
                <XnetNoticeList items={items.filter((n) => n.clearedAt !== null)} />
              </details>
            )}
          </>
        ))}
    </section>
  );
}
/** Mount only after a canonical message has actually been rendered, never for
 * search cards, background prefetches, or failed detail requests. */
export function XnetMessageStatus({
  messageKey,
  networks = [],
}: {
  messageKey: string;
  networks?: ("HIGH" | "LOW")[];
}) {
  const desk = useDeskNetwork();
  const client = useQueryClient();
  const [failure, setFailure] = useState(false);
  const [retry, setRetry] = useState(0);
  const high = networks.includes("HIGH");
  const scope = useDeskScope();
  const eligible = high && !!desk && desk !== "LOW";
  useEffect(() => {
    if (!eligible) {
      return;
    }
    const controller = new AbortController();
    let active = true;
    setFailure(false);
    void contractRequest(
      "POST /api/v1/xnet/opened",
      { key: messageKey },
      { signal: controller.signal }
    )
      .then(() => {
        if (active) {
          void client.invalidateQueries({ queryKey: ["xnet"] });
        }
      })
      .catch(() => {
        if (active) {
          setFailure(true);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [messageKey, eligible, desk, client, retry]);
  const notices = useQuery({
    queryKey: ["xnet", desk, "message", messageKey, ...scope],
    queryFn: (context) =>
      readXnetItems(context, (signal) =>
        contractRequest("POST /api/v1/xnet/message", { key: messageKey }, { signal })
      ),
    enabled: eligible,
    retry: false,
    staleTime: 5000,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  if (!desk) {
    return null;
  }
  return (
    <div className="xnet-message-status">
      <p>
        Arrival:{" "}
        {networks.length > 0
          ? networks.map((n) => `${n} (fictional)`).join(" · ")
          : "network not recorded"}
      </p>
      {failure && (
        <Notice tone="error" role="alert">
          Could not record this message as copied.{" "}
          <AppButton size="sm" onClick={() => setRetry((v) => v + 1)}>
            Retry copy record
          </AppButton>
        </Notice>
      )}
      {eligible && notices.isError && (
        <Notice tone="error" role="alert">
          Traffic notice status unavailable.{" "}
          <AppButton size="sm" onClick={() => void notices.refetch()}>
            Retry notice status
          </AppButton>
        </Notice>
      )}
      {eligible &&
        notices.data?.items.map((notice) => (
          <XnetMessageNoticeLine key={notice.shipId} notice={notice} />
        ))}
    </div>
  );
}
function XnetMessageNoticeLine({ notice }: { notice: XnetMessageNotice }) {
  const shipName = useShipName();
  return (
    <p>
      Notice sent to LOW desk at {xnetTime(notice.sentAt)} for {shipName(notice.shipId)} ·{" "}
      {notice.acknowledgements.length > 0
        ? notice.acknowledgements
            .map(
              (ack) =>
                `acknowledged by ${ack.username} at ${xnetTime(ack.at)}${ack.version < notice.version ? " (before latest traffic)" : ""}`
            )
            .join(" · ")
        : "not yet acknowledged"}
      {hasText(notice.clearedAt) && ` · cleared ${xnetTime(notice.clearedAt)}`}
    </p>
  );
}

export function DeskPreference() {
  const { timezone, deskNetwork } = useSettings();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (network: DeskNetwork) =>
      settingsRequest("save-preferences", { timezone, deskNetwork: network }),
    onSuccess: async () => {
      await Promise.all(
        ["settings", "parse-command-source", "notifications", "xnet"].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        )
      );
    },
  });
  if (!deskNetwork) {
    return null;
  }
  return (
    <section aria-label="Fictional desk preferences">
      <label>
        Desk network
        <select
          className="select select-sm"
          value={deskNetwork}
          disabled={save.isPending}
          onChange={(e) => save.mutate(e.target.value as DeskNetwork)}
        >
          <option value="ALL">All demo mailboxes</option>
          <option value="LOW">LOW (fictional)</option>
          <option value="HIGH">HIGH (fictional)</option>
        </select>
      </label>
      <p>This filters the local demo. Opening a HIGH message on HIGH or ALL marks it copied.</p>
      {save.isError && <p role="alert">Unable to update the desk. Try again.</p>}
    </section>
  );
}
