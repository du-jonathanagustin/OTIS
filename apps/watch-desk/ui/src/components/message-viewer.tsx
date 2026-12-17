import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { TbX } from "react-icons/tb";
import { AppButton } from "./ui";

export function MessageViewer({
  record,
  loading,
  list,
  onClose,
  children,
}: {
  record: string;
  loading: boolean;
  list: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // A narrow reader sits below the results. Move with an explicit selection
    // without taking focus from search on refresh or a direct URL.
    if (loading) {
      return;
    }
    const button = close.current;
    const active = document.activeElement;
    if (
      button &&
      active &&
      active.matches('.record-entry[aria-pressed="true"]') &&
      list.current &&
      list.current.contains(active) &&
      window.matchMedia("(max-width: 700px)").matches
    ) {
      button.focus({ preventScroll: true });
      button.closest(".message-viewer")?.scrollIntoView({ block: "start" });
    }
  }, [list, record, loading]);

  return (
    <div className="message-viewer">
      <AppButton
        ref={close}
        variant="ghost"
        size="xs"
        className="message-viewer-close"
        aria-label="Close message"
        title="Close message"
        onClick={() => {
          const card = list.current?.querySelector<HTMLButtonElement>(
            '.record-entry[aria-pressed="true"]'
          );
          (card ?? list.current)?.focus();
          onClose();
        }}
      >
        <TbX aria-hidden="true" focusable="false" />
      </AppButton>
      {children}
    </div>
  );
}
