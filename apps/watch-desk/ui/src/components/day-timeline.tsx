import { hasText } from "./text-value";
import { CommandChips } from "./command-chips";
import { AppButton } from "./ui";
import { clone, create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ExtractedEventSchema } from "../gen/app/v1/models_pb";
import type { TimelineItem } from "./source-data";
import { Link, useNavigate } from "react-router-dom";
import { TbArrowLeft, TbArrowRight, TbList, TbX } from "react-icons/tb";
import {
  cloneElement,
  isValidElement,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  createContext,
  useContext,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import {
  Calendar as CalendarWrapper,
  type EventProps,
  type EventWrapperProps,
  type DayLayoutFunction,
} from "react-big-calendar";
import type { MessageRecord, ExtractedEvent } from "../gen/app/v1/models_pb";
import { instant, geometry, type CalendarView } from "./calendar-time";
import { calendarLocalizer } from "./calendar-localizer";
import { messageHref } from "./calendar-links";
import { SessionVisibility } from "./session-visibility";
import { useDisplayTime, civilDate, civilHour } from "./display-time";
import moment from "moment-timezone";
import { UNASSIGNED } from "./ship-calendars";
import { commandColor, commandKeys, commandName, type Command } from "./command-roster";
import { OptaskIcon } from "./optask-icons";
import { structuredPayload } from "./structured-message-format";
import { CalendarAccessibility } from "./calendar-accessibility";
import { useCalendarZoom } from "./calendar-zoom";
import { calendarLanes, useCalendarMeasurements } from "./calendar-layout";
import { inShipColumns, shipResources, type ShipResource } from "./calendar-resources";
import {
  calendarGridWidth,
  openingScrollTime,
  useOpeningScroll,
  useCalendarOverflow,
} from "./calendar-viewport";
import { useCalendarFocus } from "./calendar-focus";

// Date and view come from the URL, and selection navigates to the reader.
// Use react-big-calendar's controlled implementation directly. Its optional
// uncontrollable 7 wrapper still creates elements with legacy JSX metadata.
const Calendar = (
  CalendarWrapper as typeof CalendarWrapper & {
    ControlledComponent: typeof CalendarWrapper;
  }
).ControlledComponent;

export interface LocalCalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  unit: string;
  href: string;
  reviewRequired: boolean;
}
interface ScheduleEntry {
  message: MessageRecord | null;
  event: ExtractedEvent;
  start: Date;
  end: Date;
  title: string;
  href: string;
  before: boolean;
  after: boolean;
  point?: boolean;
  reviewRequired?: boolean;
  sourceType?: string;
  commandIds?: string[];
  placementIds?: string[];
  movementAction?: TimelineItem["movementAction"];
  unitMatchReview?: boolean;
  recurrence?: TimelineItem["recurrence"];
  commands: Command[];
  resourceId?: string;
  sourceFactId?: string;
  isNew?: boolean;
}
const WeekDisclosure = createContext<((row: ScheduleEntry) => void) | null>(null);

// RBC's public wrapper hook keeps positioning and layout. EventContent's native
// control is the sole target. Do not nest it in a button role or
// retain the duplicate selection handlers on its noninteractive container.
function SourceEventWrapper({
  children,
}: EventWrapperProps<ScheduleEntry> & { children?: ReactNode }) {
  if (!isValidElement<HTMLAttributes<HTMLElement>>(children)) {
    return children;
  }
  return cloneElement(children, {
    role: undefined,
    tabIndex: undefined,
    onClick: undefined,
    onDoubleClick: undefined,
    onKeyDown: undefined,
    onKeyPress: undefined,
  });
}
function sourceType(message: MessageRecord) {
  const value = structuredPayload(message)?.type;
  return typeof value === "string" ? value : undefined;
}
function eventKey(row: ScheduleEntry) {
  return `${row.message?.sourceMessageId ?? "local-plan"}#${row.event.sourceEventId ?? String(row.event.id)}${hasText(row.resourceId) ? `:${row.resourceId}` : ""}`;
}

function showsAssignmentReview(row: ScheduleEntry) {
  return (
    row.resourceId === undefined &&
    (row.commandIds?.length ?? 0) === 0 &&
    !(row.sourceType === "MOVEREP" && row.reviewRequired === true)
  );
}

function eventStyle(row: ScheduleEntry): CSSProperties {
  const placement = row.resourceId ?? commandKeys(row.placementIds ?? row.commandIds)[0];
  const color = commandColor(placement, row.commands);
  // Placement can differ from applicability. Hide only the edge already explained by Review.
  if (!row.event.isRevised && placement === UNASSIGNED && showsAssignmentReview(row)) {
    // Replace the 5px stripe with padding to keep the original text inset.
    return { borderLeft: "none", paddingLeft: 9 };
  }
  return {
    "--ship-color": color,
    borderLeft: `5px solid ${row.event.isRevised ? "var(--color-warning)" : color}`,
  } as CSSProperties;
}

function EventContent({ event: row }: EventProps<ScheduleEntry>) {
  const { format: utc } = useDisplayTime();
  const disclose = useContext(WeekDisclosure);
  const information = [
    row.title,
    row.message === null ? "Local training plan — separately authored" : undefined,
    row.sourceType,
    row.movementAction ? `MOVEREP action: ${row.movementAction}` : undefined,
    row.isNew === true ? "New since last watch · not reviewed" : undefined,
    row.recurrence
      ? `${row.recurrence.description}\nRule: ${row.recurrence.rule}\nOccurrence: ${row.recurrence.occurrenceId}\nAudited rule fact: ${row.recurrence.ruleFactId}`
      : undefined,
    row.point === true
      ? `Point: ${utc(row.event.startAt)}`
      : `Start: ${utc(row.event.startAt)}\nEnd: ${utc(row.event.endAt)}`,
    `Applicability: ${commandKeys(row.commandIds)
      .map((key) => commandName(key, row.commands))
      .join(", ")}`,
    row.placementIds
      ? `Calendar placement: ${commandKeys(row.placementIds)
          .map((key) => commandName(key, row.commands))
          .join(", ")}`
      : undefined,
    row.unitMatchReview === true ? "Ship name needs matching review" : undefined,
    (row.event.location ?? "") !== "" ? `Location: ${row.event.location}` : undefined,
    row.reviewRequired === true ? "Requires review" : undefined,
    row.event.isRevised ? "Revised" : undefined,
    row.before ? "Continues from earlier" : undefined,
    row.after ? "Continues later" : undefined,
  ]
    .filter((value) => value !== undefined)
    .join("\n");
  const content = (
    <>
      {row.recurrence && (
        <span aria-hidden="true" title="Recurring source fact">
          ↻
        </span>
      )}
      <OptaskIcon type={row.sourceType} />
      {row.movementAction && <span className="movement-action-badge">{row.movementAction}</span>}
      {row.sourceType === "MOVEREP" && row.reviewRequired === true && (
        <span className="movement-review-badge">Review</span>
      )}
      <span className="calendar-event-title">{row.title}</span>
    </>
  );
  const target = disclose ? (
    <button
      type="button"
      className="week-event calendar-event-card"
      data-calendar-event={eventKey(row)}
      aria-label={`${row.title}, event details`}
      title={information}
      onClick={() => disclose(row)}
    >
      {content}
    </button>
  ) : (
    <Link
      className="calendar-event-card"
      data-calendar-event={eventKey(row)}
      to={row.href}
      aria-label={`${row.title}, ${row.message === null ? "local plan" : "source record"}`}
      title={information}
    >
      {content}
    </Link>
  );
  return (
    <div className="calendar-event-copy">
      {row.resourceId === undefined && (row.commandIds?.length ?? 0) > 0 && (
        <CommandChips ids={row.commandIds} commands={row.commands} />
      )}
      {row.isNew === true && (
        <span className="calendar-new-marker" title="Unreviewed message since last watch">
          new
        </span>
      )}
      {target}
      {showsAssignmentReview(row) && <CommandChips commands={row.commands} />}
    </div>
  );
}

export function DayTimeline({
  messages,
  localEvents = [],
  sourceItems,
  from,
  to,
  interval,
  returnTo,
  view = "day",
  startHour,
  endHour,
  onDay,
  expanded = false,
  commands = [],
  shipLayout = "combined",
  selectedShips,
  ready = true,
  newMessageKeys,
}: {
  messages: MessageRecord[];
  localEvents?: LocalCalendarEvent[];
  sourceItems?: TimelineItem[];
  from: number;
  to: number;
  interval: number;
  returnTo: string;
  view?: CalendarView;
  startHour?: number;
  endHour?: number;
  onDay?: (date: string) => void;
  expanded?: boolean;
  commands?: Command[];
  shipLayout?: "combined" | "side";
  selectedShips?: Set<string>;
  ready?: boolean;
  newMessageKeys?: ReadonlySet<string>;
}) {
  const navigate = useNavigate();
  const { zone, mode, label, format } = useDisplayTime();
  const dialog = useRef<HTMLDialogElement>(null);
  const sessionVisible = useContext(SessionVisibility);
  const lastFocused = useRef<HTMLElement | null>(null);
  const calendarRoot = useRef<HTMLDivElement>(null);
  useCalendarZoom(
    calendarRoot,
    view,
    interval,
    `${from}:${to}:${shipLayout}:${JSON.stringify(selectedShips ? [...selectedShips] : null)}`
  );
  const measurements = useCalendarMeasurements(calendarRoot);
  const [weekPanel, setWeekPanel] = useState<
    { page: "index"; focusKey?: string } | { page: "details"; key: string } | null
  >(null);
  function disclose(row: ScheduleEntry) {
    setWeekPanel({ page: "details", key: eventKey(row) });
  }
  const localizer = useMemo(() => calendarLocalizer(zone), [zone]);
  // A week has seven independent clock windows, not one long min/max range.
  const windows =
    view === "week"
      ? Array.from({ length: 7 }, (_, index) => {
          const day = moment.tz(from, zone).add(index, "day").format("YYYY-MM-DD");
          return {
            from: civilHour(day, startHour ?? 0, zone),
            to: civilHour(day, endHour ?? 24, zone),
          };
        })
      : [];
  const legacyRows: ScheduleEntry[] = messages
    .flatMap((message) =>
      message.events.flatMap((event) => {
        const position = geometry(event, from, to);
        const parts = windows.map((window) => geometry(event, window.from, window.to));
        if (view === "week" && !parts.some((part) => part !== null)) {
          return [];
        }
        return position
          ? [
              {
                message,
                event,
                start: new Date(instant(event.startAt)),
                end: new Date(instant(event.endAt)),
                title: event.title,
                href: messageHref(message.sourceMessageId, returnTo),
                before: position.before || parts.some((part) => part?.before === true),
                after: position.after || parts.some((part) => part?.after === true),
                sourceType: sourceType(message),
                commands,
              },
            ]
          : [];
      })
    )
    .sort((a, b) => +a.start - +b.start);
  const parents = new Map(messages.map((message) => [message.sourceMessageId, message]));
  const rows: ScheduleEntry[] = (
    sourceItems === undefined
      ? legacyRows
      : sourceItems
          .flatMap((item) => {
            const message = parents.get(item.messageKey);
            const point = item.kind === "point";
            const start = Date.parse(point ? (item.at ?? "") : (item.start ?? ""));
            const end = point ? start : Date.parse(item.end ?? "");
            if (
              !message ||
              item.kind === "unresolved" ||
              !Number.isFinite(start) ||
              !Number.isFinite(end) ||
              (!point && end <= start) ||
              (point ? start < from || start >= to : start >= to || end <= from)
            ) {
              return [];
            }
            const existing = message.events.find((event) => event.sourceEventId === item.factId);
            const event = existing
              ? clone(ExtractedEventSchema, existing)
              : create(ExtractedEventSchema);
            event.title = item.title;
            event.sourceEventId = item.factId ?? item.key;
            event.startAt = timestampFromDate(new Date(start));
            event.endAt = point ? undefined : timestampFromDate(new Date(end));
            event.scheduleStatus = "needs_review";
            return [
              {
                message,
                event,
                start: new Date(start),
                end: new Date(end),
                title: item.title,
                href: messageHref(item.messageKey, returnTo),
                before: start < from,
                after: !point && end > to,
                point,
                reviewRequired: item.reviewRequired,
                sourceType: item.sourceType,
                commandIds: item.commandIds ?? [],
                placementIds: item.placementIds,
                movementAction: item.movementAction,
                unitMatchReview: item.unitMatchReview,
                recurrence: item.recurrence,
                sourceFactId: item.sourceFactId,
                isNew: newMessageKeys?.has(item.messageKey) === true,
                commands,
              },
            ];
          })
          .sort((a, b) => +a.start - +b.start)
  ).filter(
    (row) =>
      selectedShips === undefined ||
      commandKeys(row.placementIds ?? row.commandIds).some((key) => selectedShips.has(key))
  );
  for (const local of localEvents) {
    const start = Date.parse(local.start);
    const end = Date.parse(local.end);
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      start >= to ||
      end <= from
    ) {
      continue;
    }
    rows.push({
      message: null,
      commands,
      commandIds: [local.unit],
      event: create(ExtractedEventSchema, {
        sourceEventId: local.id,
        title: local.title,
        unit: local.unit,
        startAt: timestampFromDate(new Date(start)),
        endAt: timestampFromDate(new Date(end)),
      }),
      start: new Date(start),
      end: new Date(end),
      title: local.title,
      href: local.href,
      before: start < from,
      after: end > to,
      reviewRequired: local.reviewRequired,
    });
  }
  rows.sort((a, b) => +a.start - +b.start);
  // Resolve the selection against this snapshot, even if a refresh reordered the rows.
  const showIndex = weekPanel?.page === "index";
  const selected =
    weekPanel?.page === "details" ? rows.find((row) => eventKey(row) === weekPanel.key) : undefined;
  const hasWeekRows = view === "week" && rows.length > 0;
  const canShowPanel = hasWeekRows && (showIndex || selected !== undefined);
  useLayoutEffect(() => {
    if (!weekPanel) {
      return;
    }
    const panel = dialog.current;
    if (!panel || !canShowPanel) {
      panel?.close();
      setWeekPanel(null);
      return;
    }
    // Revalidating the session temporarily hides the desk and clears browser focus.
    if (!sessionVisible) {
      return;
    }
    if (panel.open && lastFocused.current && panel.contains(lastFocused.current)) {
      lastFocused.current.focus();
      return;
    }
    if (!panel.open) {
      panel.showModal();
    }
    if (weekPanel.page === "index") {
      const choices = panel.querySelectorAll<HTMLButtonElement>(".week-details-row");
      const previous = Array.from(choices).find(
        (choice) => choice.dataset.choice === weekPanel.focusKey
      );
      if (previous) {
        previous.focus();
      } else if (choices.length > 0) {
        choices[0].focus();
      }
    } else {
      panel.querySelector<HTMLElement>(".week-details-source")?.focus();
    }
  }, [weekPanel, canShowPanel, sessionVisible]);
  const side = view === "day" && shipLayout === "side";
  const resources = shipResources(commands, rows, selectedShips);
  const displayed = side ? inShipColumns(rows, resources) : rows;
  const minimumHeight = (row: ScheduleEntry) => measurements.titles.get(eventKey(row)) ?? 40;
  const laneGroups = side
    ? resources.map((r) => displayed.filter((row) => row.resourceId === r.id))
    : [rows];
  const columns = Math.max(
    1,
    ...laneGroups.flatMap((group) =>
      calendarLanes(
        group.map((row) => ({
          event: row,
          top: Math.max(from, +row.start),
          height: Math.max(
            +row.end - Math.max(from, +row.start),
            (minimumHeight(row) / measurements.height) * 86400000
          ),
        }))
      ).map((row) => row.columns)
    )
  );
  const dayLanes = windows.map((window) =>
    Math.max(
      1,
      ...calendarLanes(
        rows
          .filter(
            (row) =>
              +row.start < window.to &&
              (row.point === true ? +row.start >= window.from : +row.end > window.from)
          )
          .map((row) => ({
            event: row,
            top: Math.max(window.from, +row.start),
            height: Math.max(
              Math.min(window.to, +row.end) - Math.max(window.from, +row.start),
              (minimumHeight(row) / measurements.height) * (window.to - window.from)
            ),
          }))
      ).map((row) => row.columns)
    )
  );
  const gridWidth = calendarGridWidth(view, side, resources.length, columns, expanded, dayLanes);
  const overflow = useCalendarOverflow(calendarRoot, gridWidth);
  function scrollCalendar(direction: -1 | 1) {
    const grid = calendarRoot.current;
    if (!grid) {
      return;
    }
    // Keep a portion of the previous window visible on narrow screens.
    grid.scrollBy({
      left: direction * Math.min(320, grid.clientWidth * 0.85),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  const layout: DayLayoutFunction<ScheduleEntry> = ({ events, slotMetrics }) => {
    // The library's public hook types slotMetrics as any; narrow it at this boundary.
    const metrics = slotMetrics as {
      getRange: (start: Date, end: Date) => { top: number; height: number };
    };
    return calendarLanes(
      events.map((event) => {
        const range = metrics.getRange(event.start, event.end);
        return {
          event,
          top: range.top,
          height: Math.max(range.height, (minimumHeight(event) / measurements.height) * 100),
        };
      })
    ).map(({ event, top, height, lane, columns: count }) => ({
      event,
      style: {
        top,
        height,
        width: `calc(${100 / count}% - 4px)`,
        xOffset: `calc(${(lane * 100) / count}% + 2px)`,
      },
    }));
  };
  const day = civilDate(new Date(from), zone);
  const midnight = civilHour(day, 0, zone);
  const axisStart = civilHour(day, startHour ?? 0, zone);
  const axisEnd = civilHour(day, endHour ?? 24, zone);
  const opening = openingScrollTime(
    from,
    to,
    displayed.map((row) => +row.start),
    Date.now(),
    view,
    zone
  );
  const focusParams = new URLSearchParams(returnTo.split("?")[1] ?? "");
  const focusKey = `${view}:${from}:${to}:${interval}:${shipLayout}:${focusParams.get("q")}:${focusParams.get("dataset")}:${JSON.stringify(selectedShips ? [...selectedShips].sort() : null)}`;
  const focused = displayed.find(
    (row) =>
      row.message?.sourceMessageId === focusParams.get("focusMessage") &&
      +row.start === Date.parse(focusParams.get("focusAt") ?? "") &&
      (!hasText(focusParams.get("focusFact")) ||
        row.event.sourceEventId === focusParams.get("focusFact") ||
        row.sourceFactId === focusParams.get("focusFact"))
  );
  const highlighted = useCalendarFocus(
    calendarRoot,
    focused ? eventKey(focused) : undefined,
    ready
  );
  // Turnover disclosure/UTC edits are not schedule navigation and must not reset scrolling.
  useOpeningScroll(
    calendarRoot,
    focusKey,
    ready && view !== "month",
    (opening - axisStart) / (axisEnd - axisStart)
  );
  if (side && resources.length === 0) {
    return (
      <p className="calendar-result-limit">
        No valid ship calendars selected. Choose a ship or Unassigned.
      </p>
    );
  }
  return (
    <>
      {overflow && (
        <div className="calendar-overflow">
          {view === "month" ? (
            "Scroll horizontally to see the rest of the week."
          ) : (
            <>
              Readable lanes extend beyond this view. Scroll horizontally for more{" "}
              {side ? "ships" : "days"}.
            </>
          )}
          <button
            className="btn btn-xs"
            aria-label="Scroll calendar left"
            onClick={() => scrollCalendar(-1)}
          >
            <TbArrowLeft aria-hidden="true" />
          </button>
          <button
            className="btn btn-xs"
            aria-label="Scroll calendar right"
            onClick={() => scrollCalendar(1)}
          >
            <TbArrowRight aria-hidden="true" />
          </button>
        </div>
      )}
      <div
        ref={calendarRoot}
        style={
          view === "month"
            ? undefined
            : ({
                "--calendar-grid-min-width": `${gridWidth}px`,
              } as CSSProperties)
        }
        className={`calendar-scroll ${view === "week" ? `week-scroll ${expanded ? "week-expanded" : "week-fit"}` : ""}`}
        role="region"
        aria-label={`${mode === "utc" ? "Zulu UTC" : label} calendar, scrollable`}
        tabIndex={0}
      >
        <WeekDisclosure.Provider value={view === "week" ? disclose : null}>
          <CalendarAccessibility>
            <Calendar<ScheduleEntry, ShipResource>
              className={`ship-calendar ${view === "week" ? "ship-calendar-week" : ""}${side ? " ship-calendar-resources" : ""}`}
              key={`${zone}-${from}-${to}`}
              localizer={localizer}
              date={new Date(midnight)}
              view={view}
              views={["day", "week", "month"]}
              toolbar={false}
              events={displayed}
              resources={side ? resources : undefined}
              resourceIdAccessor="id"
              resourceTitleAccessor="title"
              resourceAccessor="resourceId"
              onNavigate={(date) => onDay?.(civilDate(date, zone))}
              onView={() => {
                /* View is owned by the URL controls. */
              }}
              onDrillDown={(date) => onDay?.(civilDate(date, zone))}
              onSelectEvent={(row) => {
                void navigate(row.href);
              }}
              selectable={false}
              showMultiDayTimes
              dayLayoutAlgorithm={layout}
              popup
              step={interval}
              timeslots={1}
              min={
                new Date(
                  startHour === undefined
                    ? from
                    : civilHour(civilDate(new Date(from), zone), startHour, zone)
                )
              }
              max={
                new Date(
                  endHour === undefined
                    ? to - 1
                    : civilHour(civilDate(new Date(from), zone), endHour, zone) - 1
                )
              }
              scrollToTime={new Date(opening)}
              getNow={() => new Date()}
              tooltipAccessor={() => ""}
              dayPropGetter={(date) => {
                if (view !== "week" || expanded) {
                  return {};
                }
                const index = windows.findIndex(
                  (window) => civilDate(new Date(window.from), zone) === civilDate(date, zone)
                );
                return { style: { minWidth: `${Math.max(1, dayLanes[index] ?? 1) * 128}px` } };
              }}
              eventPropGetter={(row) => ({
                className: [
                  row.event.isRevised ? "calendar-revised" : "",
                  row.point === true ? "calendar-point" : "",
                  highlighted === eventKey(row) ? "calendar-catchup-focus" : "",
                ]
                  .filter(Boolean)
                  .join(" "),
                style: eventStyle(row),
              })}
              formats={{
                timeGutterFormat: (date) =>
                  moment.tz(date, zone).format(mode === "utc" ? "HH:mm" : "HH:mm [UTC]Z"),
                dayHeaderFormat: (date) =>
                  view === "week"
                    ? moment.tz(date, zone).format("ddd DD MMM")
                    : `${moment.tz(date, zone).format("dddd DD MMMM")} · ${label}`,
                eventTimeRangeFormat: () => "",
                eventTimeRangeStartFormat: () => "",
                eventTimeRangeEndFormat: () => "",
              }}
              components={{
                eventWrapper: SourceEventWrapper,
                event: EventContent,
                resourceHeader: ({ resource }) => (
                  <span
                    className="resource-ship-chip"
                    title={resource.name}
                    style={{ backgroundColor: commandColor(resource.id, commands) }}
                  >
                    {resource.id === "unassigned:" ? "Unassigned" : resource.title}
                  </span>
                ),
                // Public 1.20 hook; @types 1.16 predates it. Suppress a retained
                // indicator when changing to a window that excludes the real now.
                ...{
                  timeIndicatorWrapper: ({ children }: { children?: ReactNode }) =>
                    Date.now() >= from && Date.now() < to ? children : null,
                },
                month: {
                  dateHeader: ({ date, label }) => (
                    <AppButton
                      variant="ghost"
                      size="xs"
                      aria-label={`Open ${civilDate(date, zone)} in Day view`}
                      onClick={() => onDay?.(civilDate(date, zone))}
                    >
                      {label}
                    </AppButton>
                  ),
                },
              }}
            />
          </CalendarAccessibility>
        </WeekDisclosure.Provider>
      </div>
      {hasWeekRows && (
        <>
          <AppButton
            variant="ghost"
            size="xs"
            className="week-index"
            aria-label={`Browse ${rows.length} ${rows.length === 1 ? "event" : "events"} in window`}
            onClick={() => setWeekPanel({ page: "index" })}
          >
            <TbList aria-hidden="true" />
            Events in window <span className="week-index-count">{rows.length}</span>
          </AppButton>
          <dialog
            ref={dialog}
            className="modal"
            aria-labelledby="week-detail-heading"
            onFocusCapture={(event) => {
              lastFocused.current = event.target;
            }}
            onClose={() => {
              lastFocused.current = null;
              setWeekPanel(null);
            }}
          >
            <div className="modal-box week-details">
              <header className="week-details-header">
                <div className="week-details-heading">
                  {weekPanel?.page === "details" && (
                    <AppButton
                      variant="ghost"
                      size="xs"
                      className="week-details-icon"
                      aria-label="Back to events"
                      onClick={() => setWeekPanel({ page: "index", focusKey: weekPanel.key })}
                    >
                      <TbArrowLeft aria-hidden="true" />
                    </AppButton>
                  )}
                  <h2 id="week-detail-heading">
                    {showIndex ? `Events in window (${rows.length})` : selected?.title}
                  </h2>
                </div>
                <form method="dialog">
                  <AppButton
                    type="submit"
                    variant="ghost"
                    size="xs"
                    className="week-details-icon"
                    aria-label="Close window"
                    title="Close window"
                  >
                    <TbX aria-hidden="true" />
                  </AppButton>
                </form>
              </header>
              {showIndex ? (
                <ul className="week-details-list">
                  {rows.map((row) => (
                    <li key={eventKey(row)}>
                      <AppButton
                        variant="ghost"
                        size="xs"
                        className="week-details-row"
                        data-choice={eventKey(row)}
                        onClick={() => disclose(row)}
                      >
                        <span className="week-details-row-title">{row.title}</span>
                        <span className="week-details-row-meta">
                          <time dateTime={row.start.toISOString()}>
                            {format(row.event.startAt)}
                          </time>
                          <CommandChips ids={row.commandIds} commands={commands} />
                          {row.event.isRevised && <span>Revised</span>}
                        </span>
                        {row.message &&
                          (hasText(row.message.subject?.trim()) ||
                            hasText(row.message.sender?.trim())) && (
                            <span className="week-details-origin">
                              {[row.message.sender?.trim(), row.message.subject?.trim()]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          )}
                      </AppButton>
                    </li>
                  ))}
                </ul>
              ) : (
                selected && (
                  <div className="week-details-body">
                    <p>
                      <CommandChips ids={selected.commandIds} commands={commands} /> ·{" "}
                      {(selected.event.location ?? "").trim() !== ""
                        ? selected.event.location
                        : "Location unavailable"}
                    </p>
                    <p>
                      {selected.point === true
                        ? `Point: ${format(selected.event.startAt)}`
                        : `${format(selected.event.startAt)} → ${format(selected.event.endAt)}`}
                      {selected.reviewRequired === true && " · Requires review"}
                    </p>
                    {selected.recurrence && <p>↻ {selected.recurrence.description}</p>}
                    {selected.before && <p>Continues from earlier than a selected window.</p>}
                    {selected.after && <p>Continues later than a selected window.</p>}
                    {selected.event.isRevised && (
                      <p className="revision-history">
                        Revised
                        {selected.event.revisions.length === 0
                          ? " · Prior schedule unavailable"
                          : ""}
                      </p>
                    )}
                    {selected.event.revisions.map((revision) => (
                      <p key={revision.sequence}>
                        {revision.description} · Prior: {format(revision.priorStartAt)} →{" "}
                        {format(revision.priorEndAt)}
                      </p>
                    ))}
                    <Link className="btn btn-outline btn-xs week-details-source" to={selected.href}>
                      {selected.message === null ? "View local plan" : "View source message"}
                    </Link>
                  </div>
                )
              )}
            </div>
          </dialog>
        </>
      )}
    </>
  );
}
