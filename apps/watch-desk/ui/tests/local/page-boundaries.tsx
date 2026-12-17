// Day-only shell fixture. Time conversion, grid rendering, parsed content and
// ancillary panels are outside these checks. Unsupported operations fail loudly.
import type { ReactNode } from "react";

function unsupported(): never {
  throw Error("Outside the synthetic day / raw reader fixture");
}
export default { tz: unsupported };
export const moveMonth = unsupported;
export const utcDate = (value: string | null, fallback: string) => value ?? fallback;
export const monthBounds = () => ({});
export const weekBounds = () => ({});
export const civilDate = () => "2026-11-05";
export const civilHour = (day: string, hour: number) =>
  Date.parse(day + "T00:00:00Z") + hour * 3600000;
export const useDisplayTime = () => ({
  zone: new URLSearchParams(location.search).has("localFixture") ? "America/New_York" : "UTC",
});
export const useWatchCatchup = () => ({ newMessageKeys: new Set() });
export const usePlanning = () => ({});

export const DraftEditor = ({ children }: { children: ReactNode }) => <>{children}</>;
export const AnchorHistory = () => null;
export const AnchorEvents = unsupported;
export const PersonnelPlanning = unsupported;
export const MessageMap = () => null;
export const MessageSummary = unsupported;
export const MessageLifecycle = unsupported;
export const MessageAcknowledgement = () => null;
export const StructuredMessage = () => null;
export const DayTimeline = () => null;
export const WatchTurnoverPanel = () => null;

// The inbox fixture renders NotificationPanel with an explicit synthetic identity.
export const useIdentity = unsupported;
