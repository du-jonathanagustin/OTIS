import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import moment from "moment-timezone";
import { useIdentity } from "../hooks/useIdentity";
import { AppButton, Notice, SelectInput, TextInput } from "./ui";
import { AppearancePreferences } from "./appearance-preferences";
import {
  settingsRequest,
  useSettings,
  useSettingsReadScope,
  type CommandSettings,
  type SettingsReply,
} from "./settings-data";
import { commandName, useCommands } from "./command-roster";
import { UNASSIGNED } from "./ship-calendars";
import { DeskPreference } from "./xnet-notices";
import { WatchSuggestions } from "./watch-suggestions";
import { DemoReset } from "./watch-demo-reset";
/** Comma- or space-separated Zulu times, normalized to the stored ascending list. */
function parseTurnovers(text: string): string[] {
  const values = text
    .split(/[\s,]+/)
    .map((v) => v.trim().toUpperCase())
    .filter(Boolean);
  return [...new Set(values)].sort();
}
interface Options {
  commands: string[];
  aiEndpoints: string[];
  secretRefs: string[];
}
interface User {
  id: string;
  username: string;
  email: string;
  role: string;
  enabled: boolean;
  lastLogin: string;
  revision: string;
}
interface Users {
  users: User[];
  nextAfter: string | null;
}
export function SettingsContent({
  active = true,
  includePreferences = true,
  initialTab,
}: {
  active?: boolean;
  includePreferences?: boolean;
  initialTab?: "command" | "ai" | "users";
}) {
  const { role } = useIdentity();
  const { shared, timezone } = useSettings();
  const [tab, setTab] = useState(initialTab ?? (includePreferences ? "preferences" : "command"));
  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab]);
  const [zone, setZone] = useState(timezone);
  const [form, setForm] = useState<CommandSettings | undefined>(shared?.settings);
  const [revision, setRevision] = useState(shared?.revision);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [turnovers, setTurnovers] = useState((shared?.settings.turnoverUtc ?? []).join(", "));
  const client = useQueryClient();
  const roster = useCommands();
  const admin = role === "admin";
  const scope = useSettingsReadScope();
  const options = useQuery({
    queryKey: ["settings", "options", scope],
    queryFn: (context) => settingsRequest<Options>("options", {}, context),
    enabled: admin && active,
    retry: false,
  });
  // Saved and edited form values are independent of the optional catalog.
  const available = active && admin ? options.data : undefined;
  const endpoints = new Set(available?.aiEndpoints);
  const references = new Set(available?.secretRefs);
  if (form?.ai && form.ai.endpoint !== "") {
    endpoints.add(form.ai.endpoint);
  }
  if (form?.ai && form.ai.secretRef !== "") {
    references.add(form.ai.secretRef);
  }
  const dirty = zone !== timezone || JSON.stringify(form) !== JSON.stringify(shared?.settings);
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  async function run(action: () => Promise<void>, success: string) {
    setPending(true);
    setFailure("");
    setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not save. Retry.");
    } finally {
      setPending(false);
    }
  }
  function update<K extends keyof CommandSettings>(key: K, value: CommandSettings[K]) {
    if (form) {
      setForm({ ...form, [key]: value });
    }
    setNotice("");
  }
  function load(result: SettingsReply) {
    client.setQueryData(["settings", "shared"], result);
    setForm(result.settings);
    setRevision(result.revision);
    setTurnovers(result.settings.turnoverUtc.join(", "));
    // Own ship marks come from the shared settings.
    void client.invalidateQueries({ queryKey: ["watchdesk-commands"] });
    void client.invalidateQueries({ queryKey: ["watchdesk-context"] });
  }
  async function saveCommand() {
    load(await settingsRequest<SettingsReply>("update", { settings: form, revision }));
  }
  if (!form) {
    return <p role="status">Loading…</p>;
  }
  const commandNames = new Map(roster.data?.commands.map((command) => [command.id, command.name]));
  const selectedCommands = new Set(form.commandIds);
  const selectedShips = new Set(form.defaultShips);
  return (
    <div className="settings-content">
      <nav aria-label="Settings sections">
        {[
          ...(includePreferences ? ["preferences"] : []),
          "command",
          ...(admin ? ["ai", "users"] : []),
        ].map((value) => (
          <AppButton
            size="sm"
            type="button"
            key={value}
            aria-pressed={tab === value}
            onClick={() => {
              setTab(value);
              setNotice("");
              setFailure("");
            }}
          >
            {{ preferences: "Preferences", command: "Command", ai: "AI", users: "Users" }[value]}
          </AppButton>
        ))}
        {dirty && <span className="badge badge-warning settings-unsaved">Unsaved</span>}
      </nav>
      {failure && (
        <Notice tone="error" role="alert">
          {failure}
        </Notice>
      )}
      {notice && (
        <Notice tone="success" role="status">
          {notice}
        </Notice>
      )}
      {includePreferences && tab === "preferences" && (
        <>
          <AppearancePreferences />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await settingsRequest("save-preferences", { timezone: zone });
                await client.invalidateQueries({ queryKey: ["settings", "preferences"] });
              }, "Saved");
            }}
          >
            <label>
              Timezone
              <SelectInput
                className="select-sm"
                value={zone}
                onChange={(e) => {
                  setZone(e.target.value);
                  setNotice("");
                }}
              >
                {["UTC", ...moment.tz.names().filter((v) => v !== "UTC")].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </SelectInput>
            </label>
            <div className="settings-actions">
              <AppButton
                variant="primary"
                size="sm"
                type="submit"
                disabled={pending || zone === timezone}
              >
                Save
              </AppButton>
            </div>
          </form>
        </>
      )}
      {(tab === "preferences" || (!includePreferences && tab === "command")) && <DeskPreference />}
      {(tab === "preferences" || (!includePreferences && tab === "command")) &&
        roster.data?.assignmentEnabled === true && <DemoReset />}
      {tab === "command" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(saveCommand, "Saved");
          }}
        >
          <fieldset disabled={!admin || pending}>
            <label>
              Own ship
              <SelectInput
                className="select-sm"
                value={form.commandIds[0] ?? ""}
                onChange={(e) =>
                  update(
                    "commandIds",
                    e.target.value
                      ? [e.target.value, ...form.commandIds.filter((v) => v !== e.target.value)]
                      : form.commandIds
                  )
                }
              >
                {form.commandIds.length === 0 && <option value="">Not set</option>}
                {[...new Set([...form.commandIds, ...(available?.commands ?? [])])].map((v) => (
                  <option key={v} value={v}>
                    {commandNames.get(v) ?? v}
                  </option>
                ))}
              </SelectInput>
            </label>
            <label>
              Ship display name
              <TextInput
                className="input-sm"
                maxLength={120}
                value={form.shipName}
                onChange={(e) => update("shipName", e.target.value)}
              />
            </label>
            <label>
              Unit
              <TextInput
                className="input-sm"
                maxLength={120}
                value={form.unitName}
                onChange={(e) => update("unitName", e.target.value)}
              />
            </label>
            <label>
              Outgoing command
              <TextInput
                className="input-sm"
                maxLength={30}
                value={form.outgoingCommand}
                onChange={(e) => update("outgoingCommand", e.target.value.toUpperCase())}
              />
            </label>
            <label>
              Action authority
              <TextInput
                className="input-sm"
                maxLength={50}
                value={form.actionAuthority}
                onChange={(e) => update("actionAuthority", e.target.value.toUpperCase())}
              />
            </label>
            <div className="settings-command-list" role="group" aria-label="Calendar commands">
              <span>Calendar commands</span>
              <div className="settings-command-choices">
                {[...new Set([...(available?.commands ?? []), ...form.commandIds])].map((id) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={selectedCommands.has(id)}
                      onChange={(e) =>
                        update(
                          "commandIds",
                          e.target.checked
                            ? [...form.commandIds, id]
                            : form.commandIds.filter((v) => v !== id)
                        )
                      }
                    />
                    <span>
                      {commandNames.get(id) ?? "Name unavailable"} <small>{id}</small>
                    </span>
                  </label>
                ))}
                {!((available?.commands.length ?? 0) > 0) && form.commandIds.length === 0 && (
                  <small>No commands available.</small>
                )}
              </div>
            </div>
            <label>
              Operation / exercise
              <TextInput
                className="input-sm"
                maxLength={128}
                placeholder="Not set"
                value={form.operationName}
                onChange={(e) => update("operationName", e.target.value)}
              />
            </label>
            <label>
              Group / command
              <TextInput
                className="input-sm"
                maxLength={128}
                placeholder="Not set"
                value={form.groupCommand}
                onChange={(e) => update("groupCommand", e.target.value)}
              />
            </label>
            <label>
              UTC watch turnovers
              <TextInput
                className="input-sm"
                maxLength={192}
                aria-label="UTC watch turnovers"
                placeholder="Not set"
                value={turnovers}
                onChange={(e) => {
                  setTurnovers(e.target.value);
                  update("turnoverUtc", parseTurnovers(e.target.value));
                }}
              />
              <small>Zulu times separated by commas, e.g. 0000Z, 0400Z.</small>
            </label>
            <div className="settings-default-ships" role="group" aria-label="Default visible ships">
              <span>Default visible ships</span>
              <div className="context-ship-options">
                {[...(roster.data?.commands ?? []).map((c) => `unit:${c.id}`), UNASSIGNED].map(
                  (key) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={selectedShips.has(key)}
                        onChange={(e) =>
                          update(
                            "defaultShips",
                            (e.target.checked
                              ? [...form.defaultShips, key]
                              : form.defaultShips.filter((v) => v !== key)
                            ).sort()
                          )
                        }
                      />
                      {key === UNASSIGNED
                        ? commandName(key, [])
                        : (commandNames.get(key.slice(5)) ?? key.slice(5))}
                    </label>
                  )
                )}
              </div>
              <small>
                {form.defaultShips.length === 0 ? "Not set: every ship is shown. " : ""}
                Choose “Use app defaults” in Ships to apply this list.
              </small>
            </div>
          </fieldset>
          {options.isError && (
            <Notice tone="error" role="alert">
              Commands unavailable.
            </Notice>
          )}
          {admin && (
            <div className="settings-actions">
              <AppButton variant="primary" size="sm" type="submit" disabled={pending}>
                Save
              </AppButton>
              <AppButton
                size="sm"
                type="button"
                disabled={pending}
                onClick={() =>
                  void run(async () => {
                    load(await settingsRequest<SettingsReply>("get"));
                  }, "Reloaded")
                }
              >
                Reload
              </AppButton>
            </div>
          )}
        </form>
      )}
      {tab === "command" && admin && (
        <WatchSuggestions
          active={active}
          current={form.operationName}
          revision={revision}
          dirty={dirty}
          onSaved={load}
        />
      )}
      {tab === "ai" && admin && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(saveCommand, "Saved");
          }}
        >
          {options.isError && (
            <Notice tone="error" role="alert">
              Connection options unavailable. Current form values are shown.
            </Notice>
          )}
          <label>
            Connection
            <SelectInput
              className="select-sm"
              value={form.ai?.endpoint ?? ""}
              onChange={(e) =>
                update(
                  "ai",
                  e.target.value
                    ? {
                        endpoint: e.target.value,
                        model: form.ai?.model ?? "",
                        secretRef: form.ai?.secretRef ?? "",
                      }
                    : null
                )
              }
            >
              <option value="">Not configured</option>
              {[...endpoints].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </SelectInput>
          </label>
          {form.ai && (
            <>
              <label>
                Model
                <TextInput
                  className="input-sm"
                  required
                  maxLength={128}
                  value={form.ai.model}
                  onChange={(e) => {
                    if (form.ai) {
                      update("ai", { ...form.ai, model: e.target.value });
                    }
                  }}
                />
              </label>
              <label>
                Credential
                <SelectInput
                  className="select-sm"
                  value={form.ai.secretRef}
                  onChange={(e) => {
                    if (form.ai) {
                      update("ai", { ...form.ai, secretRef: e.target.value });
                    }
                  }}
                >
                  <option value="">None</option>
                  {[...references].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </SelectInput>
              </label>
            </>
          )}
          <div className="settings-actions">
            <AppButton variant="primary" size="sm" type="submit" disabled={pending}>
              Save
            </AppButton>
            <AppButton
              size="sm"
              type="button"
              disabled={
                pending || !form.ai || JSON.stringify(form) !== JSON.stringify(shared?.settings)
              }
              onClick={() =>
                void run(async () => {
                  await settingsRequest("test-ai");
                }, "Connected")
              }
            >
              Test connection
            </AppButton>
          </div>
        </form>
      )}
      {tab === "users" && admin && <UserSettings active={active} />}
    </div>
  );
}
function UserSettings({ active }: { active: boolean }) {
  const [after, setAfter] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const users = useQuery({
    queryKey: ["settings", "users", after],
    queryFn: () => settingsRequest<Users>("users", { after }),
    enabled: active,
    retry: false,
  });
  async function action(user: User, value: string) {
    setPending(true);
    setFailure("");
    try {
      await settingsRequest("update-user", {
        user: user.id,
        revision: user.revision,
        action: value,
      });
      await users.refetch();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not update user.");
    } finally {
      setPending(false);
    }
  }
  const { timezone } = useSettings();
  return (
    <section aria-label="Users">
      {(failure || users.isError) && (
        <Notice tone="error" role="alert">
          {failure || "Users unavailable."}
        </Notice>
      )}
      {users.isPending ? (
        <p role="status">Loading…</p>
      ) : (
        <>
          <div className="settings-user-list">
            {users.data?.users.map((user) => (
              <article key={user.id}>
                <div>
                  <strong>{user.username}</strong>
                  <small>{user.email}</small>
                  <small>
                    {user.lastLogin
                      ? moment.tz(user.lastLogin, timezone).format("DD MMM YYYY HH:mm z")
                      : ""}
                  </small>
                </div>
                <span className="badge badge-outline">
                  {user.role === "admin" ? "Admin" : "Viewer"}
                </span>
                <span className="badge badge-outline">{user.enabled ? "Active" : "Disabled"}</span>
                <AppButton
                  size="sm"
                  disabled={pending}
                  onClick={() => void action(user, user.enabled ? "disable" : "enable")}
                >
                  {user.enabled ? "Disable" : "Enable"}
                </AppButton>
                <AppButton size="sm" disabled={pending} onClick={() => void action(user, "revoke")}>
                  Revoke sessions
                </AppButton>
              </article>
            ))}
          </div>
          <div className="settings-actions">
            {after !== null && (
              <AppButton size="sm" onClick={() => setAfter(null)}>
                First page
              </AppButton>
            )}
            {users.data?.nextAfter !== null && users.data?.nextAfter !== undefined && (
              <AppButton size="sm" onClick={() => setAfter(users.data?.nextAfter ?? null)}>
                Next
              </AppButton>
            )}
          </div>
        </>
      )}
    </section>
  );
}
