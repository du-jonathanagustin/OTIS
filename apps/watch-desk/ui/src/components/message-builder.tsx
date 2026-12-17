import { hasText, textOr } from "./text-value";
import { useRef, useState } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { BuilderDraft, BuilderSave } from "../gen/contracts";
import type { MessageRecord } from "../gen/app/v1/models_pb";
import { contractRequest } from "./contract-request";
import { usePermission, useSession } from "./session";
import { useSettings } from "./settings-data";
import { genadmin as profile } from "./builder-format";
import { Modal } from "./modal";
import { AppButton, SelectInput, TextArea, TextInput } from "./ui";

const path = "GET /api/v1/message-drafts";

export function MessageBuilder({ message }: { message?: MessageRecord }) {
  const allowed = usePermission("draft:write");
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  if (!allowed || !session?.user) {
    return null;
  }
  return (
    <>
      <AppButton size="sm" variant="outline" onClick={() => setOpen(true)}>
        New message
      </AppButton>
      {open && (
        <PrivateBuilder key={session.user.id} message={message} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

interface Props {
  message?: MessageRecord;
  onClose: () => void;
}

// AuthGate remounts on session changes. No draft data enters the shared cache.
function PrivateBuilder(props: Props) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            gcTime: 0,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
          },
          mutations: { retry: false, gcTime: 0 },
        },
      })
  );
  return (
    <QueryClientProvider client={client}>
      <Editor {...props} />
    </QueryClientProvider>
  );
}

function download(text: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.download = "genadmin.txt";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Editor({ message, onClose }: Props) {
  const { shared } = useSettings();
  const { session } = useSession();
  const [initial] = useState<BuilderDraft>(() => ({
    id: "",
    revision: 0,
    profile: profile.id,
    fields: profile.initial(
      textOr(shared?.settings.outgoingCommand, shared?.settings.unitName ?? ""),
      session?.user?.displayName ?? "",
      message
    ),
  }));
  const [draft, setDraft] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [review, setReview] = useState(false);
  const [status, setStatus] = useState("");
  const client = useQueryClient();
  const shelf = useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => contractRequest(path, undefined, { signal }),
  });
  const save = useMutation({
    mutationFn: (change: BuilderSave) => contractRequest("POST /api/v1/message-drafts", change),
    onSuccess: (result, change) => {
      client.setQueryData([path], result);
      setDraft(change.remove === true ? initial : result.items[0]);
      setDirty(false);
      setStatus(change.remove === true ? "Draft deleted." : "Private draft saved.");
    },
  });
  const editor = useRef<HTMLFieldSetElement>(null);
  const fields = draft.fields;
  const required = profile.required(fields);
  const errors = profile.validate(fields);
  const preview = profile.preview(fields);
  const errorCount = Object.keys(errors).length;
  const canLeave = () => !save.isPending && (!dirty || window.confirm("Discard unsaved changes?"));
  const reset = () => {
    save.reset();
    setStatus("");
    setReview(false);
  };
  return (
    <Modal
      className="message-builder"
      title="Message builder"
      onClose={() => {
        if (canLeave()) {
          onClose();
        }
      }}
    >
      <fieldset
        ref={editor}
        className="grid gap-4 min-w-0"
        disabled={save.isPending}
        aria-busy={save.isPending}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            Message type and profile
            <SelectInput className="w-full" defaultValue={draft.profile}>
              <option value={profile.id}>{profile.label}</option>
            </SelectInput>
          </label>
          <label>
            Private drafts
            <SelectInput
              className="w-full"
              value={draft.id}
              disabled={!shelf.data}
              onChange={(e) => {
                if (!canLeave()) {
                  return;
                }
                setDraft(shelf.data?.items.find((item) => item.id === e.target.value) ?? initial);
                setDirty(false);
                reset();
              }}
            >
              <option value="">New draft</option>
              {shelf.data?.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.fields.subject || "Untitled"} · {item.id.slice(0, 6)}
                </option>
              ))}
            </SelectInput>
          </label>
        </div>
        <p className="text-sm">
          Local drafting profile. Verify against your approved format before use. Export only.
        </p>
        {shelf.isError && (
          <p role="alert">
            Could not load private drafts.{" "}
            <AppButton size="sm" onClick={() => void shelf.refetch()}>
              Retry
            </AppButton>
          </p>
        )}
        <div className={review ? "" : "builder-columns"}>
          {!review && (
            <div className="builder-fields grid gap-4">
              {profile.groups.map(([title, keys]) => (
                <fieldset key={title} className="grid gap-2 min-w-0">
                  <legend className="font-semibold mb-1">{title}</legend>
                  {keys.map((key) => {
                    const meta = profile.fields[key];
                    const id = "draft-" + key;
                    const props = {
                      id,
                      name: key,
                      autoComplete: "off",
                      className: "w-full",
                      value: fields[key],
                      "aria-invalid": !!hasText(errors[key]),
                      "aria-describedby": id + "-help",
                      "aria-required": required.has(key),
                      onChange: (event: { target: { value: string } }) => {
                        setDraft({ ...draft, fields: { ...fields, [key]: event.target.value } });
                        setDirty(true);
                        reset();
                      },
                    };
                    return (
                      <div key={key} className="grid gap-1">
                        <div className="flex flex-wrap justify-between gap-2 text-sm">
                          <label htmlFor={id}>{meta.label}</label>
                          <span>
                            {!draft.id &&
                              fields[key] &&
                              fields[key] === initial.fields[key] &&
                              "Prefilled · "}
                            {required.has(key) ? "Required" : "Optional"}
                          </span>
                        </div>
                        {key === "acknowledgement" ? (
                          <SelectInput {...props}>
                            <option value="">Choose a response</option>
                            <option>YES</option>
                            <option>NO</option>
                          </SelectInput>
                        ) : key === "remarks" ? (
                          <TextArea {...props} rows={3} placeholder={meta.example} />
                        ) : (
                          <TextInput {...props} placeholder={meta.example} />
                        )}
                        <small
                          id={id + "-help"}
                          className={hasText(errors[key]) ? "text-error" : ""}
                        >
                          {errors[key] ?? ""}
                        </small>
                      </div>
                    );
                  })}
                </fieldset>
              ))}
            </div>
          )}
          <section
            className="builder-preview"
            aria-label={review ? "Final review" : "Live preview"}
          >
            <h3 className="font-semibold">{review ? "Final review" : "Live preview"}</h3>
            <pre className="my-2 p-3 bg-base-200 text-sm whitespace-pre-wrap break-all">
              {preview}
            </pre>
            {!review && (
              <p role="status" className="text-sm">
                {errorCount > 0
                  ? "Resolve the marked fields before final review."
                  : "Ready for final review."}
              </p>
            )}
            {!review && errorCount > 0 && (
              <AppButton
                size="sm"
                onClick={() => {
                  editor.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
                }}
              >
                Go to first error ({errorCount})
              </AppButton>
            )}
          </section>
        </div>
        <div className="builder-actions flex flex-wrap gap-2">
          {review ? (
            <>
              <AppButton size="sm" onClick={reset}>
                Edit
              </AppButton>
              <AppButton
                size="sm"
                onClick={() => {
                  void (async () => {
                    try {
                      await navigator.clipboard.writeText(preview);
                      setStatus("Copied.");
                    } catch {
                      setStatus("Copy unavailable. Select the text or download it.");
                    }
                  })();
                }}
              >
                Copy text
              </AppButton>
              <AppButton size="sm" variant="primary" onClick={() => download(preview)}>
                Download text
              </AppButton>
            </>
          ) : (
            <>
              <AppButton
                size="sm"
                disabled={!shelf.data}
                onClick={() => {
                  setStatus("");
                  save.mutate({ draft });
                }}
              >
                {save.isPending ? "Saving changes…" : "Save private draft"}
              </AppButton>
              {draft.id && (
                <AppButton
                  size="sm"
                  onClick={() => {
                    if (window.confirm("Delete this private draft and any unsaved edits?")) {
                      setStatus("");
                      save.mutate({ draft, remove: true });
                    }
                  }}
                >
                  Delete draft
                </AppButton>
              )}
              <AppButton
                size="sm"
                variant="primary"
                disabled={errorCount > 0}
                onClick={() => {
                  setStatus("");
                  setReview(true);
                }}
              >
                Final review
              </AppButton>
            </>
          )}
        </div>
        {status && <p role="status">{status}</p>}
        {save.error && <p role="alert">{save.error.message}</p>}
      </fieldset>
    </Modal>
  );
}
