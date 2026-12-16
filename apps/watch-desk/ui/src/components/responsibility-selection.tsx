import { useId, useRef } from "react";
import { useResponsibilities, type ResponsibilityProfile } from "./responsibility-data";

function profileSelection(profiles: ResponsibilityProfile[], selected: string[]) {
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const unknown = selected.filter((id) => !byId.has(id));
  const noCategories =
    selected.length > 0 && !selected.some((id) => (byId.get(id)?.messageTypes.length ?? 0) > 0);
  return { byId, unknown, noCategories };
}

export function ResponsibilitySelection({
  selected,
  onChange,
  selectionRequired = false,
}: {
  selected: string[];
  onChange: (ids: string[]) => void;
  selectionRequired?: boolean;
}) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const catalog = useResponsibilities();
  const profiles = catalog.data?.items ?? [];
  const { unknown, noCategories } = profileSelection(profiles, selected);
  const selectedIds = new Set(selected);
  function toggle(id: string, checked: boolean) {
    onChange(checked ? [...selected, id] : selected.filter((value) => value !== id));
  }
  return (
    <section className="border-t border-base-300 pt-4 space-y-3" aria-labelledby={headingId}>
      <h3 ref={heading} tabIndex={-1} id={headingId} className="font-semibold">
        Department or watch role
      </h3>
      <p className="text-sm text-bc-muted">
        Administrators define these profiles and their message categories. Selecting profiles
        includes messages in any of their categories, within your command selection.
      </p>
      {(catalog.isPending || (catalog.isSuccess && profiles.length === 0)) && (
        <p role="status">
          {catalog.isPending
            ? "Loading department and watch profiles…"
            : "No department or watch profiles have been configured yet."}
        </p>
      )}
      {catalog.isError && (
        <p role="alert" className="settings-load-error">
          <span>
            Department and watch profiles are unavailable. Your saved selections are unchanged.
          </span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => {
              // Retry disappears while loading. Keep focus in this section without
              // reclaiming it if the user moves on before the request completes.
              heading.current?.focus();
              void catalog.refetch();
            }}
          >
            Retry profiles
          </button>
        </p>
      )}
      <div
        role="group"
        aria-label="Department and watch profiles"
        className="max-h-72 overflow-y-auto space-y-3"
      >
        {profiles.map((profile) => (
          <label className="flex items-start gap-2" key={profile.id}>
            <input
              className="checkbox checkbox-sm"
              type="checkbox"
              checked={selectedIds.has(profile.id)}
              onChange={(event) => toggle(profile.id, event.target.checked)}
            />
            <span className="profile-text">
              <span className="font-medium">{profile.name}</span>
              <small className="block text-bc-muted">
                {profile.kind === "department" ? "Department" : "Watch role"} ·{" "}
                {profile.messageTypes.length === 0
                  ? "No message categories configured"
                  : profile.messageTypes.join(", ")}
              </small>
            </span>
          </label>
        ))}
        {unknown.map((id) => (
          <label className="flex items-start gap-2 break-all" key={id}>
            <input
              className="checkbox checkbox-sm"
              type="checkbox"
              checked
              onChange={(event) => toggle(id, event.target.checked)}
            />
            <span>
              Saved profile: {id}
              <small className="block text-bc-muted">
                {catalog.isPending
                  ? "Loading profile name…"
                  : "Profile unavailable; selection retained"}
              </small>
            </span>
          </label>
        ))}
      </div>
      {selected.length === 0 ? (
        <p className="text-sm">
          {selectionRequired
            ? "Choose at least one department or watch profile for this station."
            : "No profile selected: all message categories are included within your assigned station."}
        </p>
      ) : unknown.length > 0 && catalog.isSuccess ? (
        <p className="text-sm">
          A saved profile is unavailable. Remove it or ask an administrator to restore it before
          opening your briefing.
        </p>
      ) : noCategories && catalog.isSuccess ? (
        <p className="text-sm">
          These profiles include no message categories, so no messages will match.
        </p>
      ) : (
        <p className="text-sm">Empty profiles do not add message categories.</p>
      )}
    </section>
  );
}

export function ResponsibilitySummary({ selected }: { selected: string[] }) {
  const catalog = useResponsibilities(selected.length > 0);
  if (selected.length === 0) {
    return <p className="text-sm">All message categories</p>;
  }
  const { byId, unknown, noCategories } = profileSelection(catalog.data?.items ?? [], selected);
  return (
    <div className="space-y-1 text-sm">
      <p className="profile-text">
        Department / watch:{" "}
        {selected.map((id) => byId.get(id)?.name ?? `Saved profile ${id}`).join(", ")}
      </p>
      {catalog.isError && (
        <p>Profile names are unavailable. Your saved responsibility filters still apply.</p>
      )}
      {catalog.isSuccess && unknown.length > 0 ? (
        <p>A selected profile is unavailable. Update your relevant message settings.</p>
      ) : (
        catalog.isSuccess &&
        noCategories && <p>Selected profiles currently include no message categories.</p>
      )}
    </div>
  );
}
