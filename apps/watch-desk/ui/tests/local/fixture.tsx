import { MessageSearchControls } from "../../src/components/message-search-controls";
import { NavigationMenu } from "../../src/components/navigation-menu";
import { BrowserRouter } from "react-router-dom";
import Calendar from "../../src/pages/calendar";
import { NotificationPanel } from "../../src/components/notifications";
import { MessageScopeEditor } from "../../src/components/message-scope";
import { MessageReader } from "../../src/components/message-reader";
import { create } from "@bufbuild/protobuf";
import { MessageRecordSchema } from "../../src/gen/app/v1/models_pb";
import records from "../journey/fixtures/inspect-message-records.json";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MessageSearchCard } from "../../src/components/message-search-card";
import {
  ResponsibilitySelection,
  ResponsibilitySummary,
} from "../../src/components/responsibility-selection";
import { XnetMessageStatus, XnetBanner } from "../../src/components/xnet-notices";
import { CalendarOutlook } from "../../src/components/calendar-outlook";
import { ShipsSidebar } from "../../src/components/ships-sidebar";
import { useCommands } from "../../src/components/command-roster";
import { roster } from "./roster";
import { contractRequest } from "../../src/components/contract-request";
import { AccountRequestError } from "../../src/components/session";
import { AccountRequestError as adapterError } from "./services";

// Expose the bundled request path only in the isolated contract probe.
if (location.pathname === "/notices" && new URLSearchParams(location.search).has("probe")) {
  if (adapterError !== AccountRequestError) throw new Error("Different session error classes");
  Object.assign(window, { noticeProbe: { contractRequest, AccountRequestError } });
}

function ProfileSelection() {
  const [ids, setIds] = useState<string[]>(["retired", "communications"]);
  return (
    <>
      <ResponsibilitySelection selected={ids} onChange={setIds} />
      <ResponsibilitySummary selected={ids} />
    </>
  );
}

function ShipSelection() {
  const result = useCommands();
  const defaults = () => new Set(["unit:tern"]);
  const [selection, setSelection] = useState<Set<string> | undefined>(defaults);
  return (
    <>
      <ShipsSidebar
        roster={result.data}
        selected={selection}
        pending={result.isPending}
        error={result.error?.message}
        retry={() => void result.refetch()}
        onChange={setSelection}
        onReset={() => setSelection(defaults())}
      />
      {result.data && (
        <CalendarOutlook
          date="2026-11-05"
          commands={result.data.commands}
          selectedShips={selection}
          dataset="canonical"
        />
      )}
    </>
  );
}

const params = new URLSearchParams(location.search);
const source = records.message_records[0];
const record = create(MessageRecordSchema, {
  sourceMessageId: source.source_message_id,
  subject: source.subject,
  rawText: source.raw_text,
  processingStatus: source.processing_status,
  events: [],
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    {location.pathname === "/notices" && params.has("inbox") ? (
      <BrowserRouter>
        <NotificationPanel identity="synthetic" />
      </BrowserRouter>
    ) : location.pathname === "/reader" && params.has("commands") ? (
      <MessageScopeEditor
        userId="synthetic"
        disabled={false}
        scope={{ allCommands: false, commandIds: ["COMMAND-A"], includeUnassigned: true }}
        onChange={() => {}}
      />
    ) : location.pathname === "/reader" && params.has("filters") ? (
      <div className="search-region message-search-toolbar">
        <div className="message-search-label">Search Message records</div>
        <input type="search" className="input" aria-label="Search" />
        <div className="message-search-actions">
          <button type="button">Clear search</button>
          <MessageSearchControls
            fields={{ messageType: "", sender: "", fromDate: "", throughDate: "" }}
            sort="issued_desc"
            query=""
            activeFilters={0}
            optionsPending={false}
            optionsFailed={false}
            retryOptions={() => {}}
            onApply={() => {}}
            onSort={() => {}}
          />
        </div>
      </div>
    ) : location.pathname === "/controls" ? (
      <BrowserRouter>
        <NavigationMenu />
        <Calendar />
      </BrowserRouter>
    ) : location.pathname === "/reader" ? (
      <BrowserRouter>
        {params.has("layout") ? (
          <>
            <div className="messages-workspace" data-reader-open="true">
              <section className="record-list" aria-label="Message record list">
                <MessageSearchCard message={record} selected onSelect={() => {}} />
                <MessageSearchCard
                  message={record}
                  header={{ originator: "COMMUNICATIONS HQ" }}
                  selected={false}
                  onSelect={() => {}}
                />
              </section>
              <div className="message-viewer">
                <button className="message-viewer-close" aria-label="Close message">
                  ×
                </button>
                <XnetMessageStatus messageKey={record.sourceMessageId} />
                <MessageReader message={record} />
              </div>
            </div>
            {params.has("profiles") ? (
              <ProfileSelection />
            ) : (
              <ResponsibilitySelection selected={[]} onChange={() => {}} />
            )}
          </>
        ) : (
          <MessageReader message={record} />
        )}
      </BrowserRouter>
    ) : location.pathname === "/notices" ? (
      <XnetBanner />
    ) : location.pathname === "/ships" ? (
      <ShipSelection />
    ) : (
      <CalendarOutlook
        date="2026-11-05"
        commands={roster.commands.slice(0, 2)}
        selectedShips={new Set(["unit:tern"])}
        dataset="canonical"
      />
    )}
  </QueryClientProvider>,
);
