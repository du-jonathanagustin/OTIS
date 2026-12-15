import {
  createContext,
  useCallback,
  useContext,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  DEFAULT_CALENDAR_PREFERENCES,
  type CalendarPreferences,
} from "./calendar-preference-storage";

export {
  DEFAULT_CALENDAR_PREFERENCES,
  type CalendarPreferences,
} from "./calendar-preference-storage";

/** Opaque, server-verified owner/role scope. Never derive this from a display name. */
export const BrowserPreferenceScope = createContext<string | null>(null);
export const CalendarPreferencesContext = createContext<{
  preferences: CalendarPreferences;
  update: (change: (current: CalendarPreferences) => CalendarPreferences) => void;
} | null>(null);

export function useCalendarPreference<K extends keyof CalendarPreferences>(
  key: K
): [CalendarPreferences[K], Dispatch<SetStateAction<CalendarPreferences[K]>>] {
  const context = useContext(CalendarPreferencesContext);
  const update = context?.update;
  const [local, setLocal] = useState<CalendarPreferences[K]>(DEFAULT_CALENDAR_PREFERENCES[key]);
  const setValue = useCallback<Dispatch<SetStateAction<CalendarPreferences[K]>>>(
    (value) => {
      if (update) {
        update((current) => ({
          ...current,
          [key]: typeof value === "function" ? value(current[key]) : value,
        }));
      } else {
        setLocal(value);
      }
    },
    [key, update]
  );
  return [context ? context.preferences[key] : local, setValue];
}
