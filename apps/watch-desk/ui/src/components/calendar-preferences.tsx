import { CalendarPreferencesContext } from "./calendar-preference-context";
import { hasText } from "./text-value";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  calendarPreferenceStorage,
  DEFAULT_CALENDAR_PREFERENCES,
  sanitizeCalendarPreferences,
  type CalendarPreferences,
  type CalendarPreferenceStorage,
} from "./calendar-preference-storage";

export function CalendarPreferencesProvider({
  scope,
  storage = calendarPreferenceStorage,
  defaultView = "day",
  children,
}: {
  scope?: string | null;
  storage?: CalendarPreferenceStorage;
  defaultView?: CalendarPreferences["view"];
  children: ReactNode;
}) {
  // A keyed child prevents late reads or writes from crossing account boundaries.
  return (
    <PreferenceSession
      key={scope ?? "ephemeral"}
      scope={scope}
      storage={storage}
      defaultView={defaultView}
    >
      {children}
    </PreferenceSession>
  );
}

function PreferenceSession({
  scope,
  storage,
  defaultView,
  children,
}: {
  scope?: string | null;
  storage: CalendarPreferenceStorage;
  defaultView: CalendarPreferences["view"];
  children: ReactNode;
}) {
  const [preferences, setPreferences] = useState<CalendarPreferences>(() => ({
    ...DEFAULT_CALENDAR_PREFERENCES,
    view: defaultView,
  }));
  const [ready, setReady] = useState(!hasText(scope));
  const latest = useRef(preferences);
  const mounted = useRef(true);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    if (hasText(scope)) {
      void storage
        .read(scope)
        .catch(() => undefined)
        .then((saved) => {
          if (!active) {
            return;
          }
          latest.current = sanitizeCalendarPreferences(saved ?? { view: defaultView });
          setPreferences(latest.current);
          setReady(true);
        });
    }
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [scope, storage, defaultView]);

  const update = useCallback(
    (change: (current: CalendarPreferences) => CalendarPreferences) => {
      if (!mounted.current) {
        return;
      }
      const next = sanitizeCalendarPreferences(change(latest.current));
      if (JSON.stringify(next) === JSON.stringify(latest.current)) {
        return;
      }
      latest.current = next;
      setPreferences(next);
      // Storage serializes writes. Failure leaves this visit fully usable in memory.
      if (hasText(scope)) {
        void storage.write(scope, next).catch(() => undefined);
      }
    },
    [scope, storage]
  );

  if (!ready) {
    return <p role="status">Loading calendar…</p>;
  }
  return (
    <CalendarPreferencesContext.Provider value={{ preferences, update }}>
      {children}
    </CalendarPreferencesContext.Provider>
  );
}
