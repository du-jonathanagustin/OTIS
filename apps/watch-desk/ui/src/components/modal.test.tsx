import { expect, spyOn, test } from "bun:test";
import { render } from "@testing-library/react";
import { Modal } from "./modal";
import { SessionVisibility } from "./session-visibility";

test("portalled dialogs close when the session is hidden and reopen only when visible", () => {
  const show = spyOn(HTMLDialogElement.prototype, "showModal");
  const close = spyOn(HTMLDialogElement.prototype, "close");
  const modal = (visible: boolean) => (
    <SessionVisibility.Provider value={visible}>
      <Modal title="Test" onClose={() => {}}>
        Example
      </Modal>
    </SessionVisibility.Provider>
  );
  const view = render(modal(true));
  try {
    const dialog = view.getByRole("dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    view.rerender(modal(false));
    expect(dialog.open).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
    view.rerender(modal(true));
    expect(dialog.open).toBe(true);
    expect(show).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    show.mockRestore();
    close.mockRestore();
  }
});
