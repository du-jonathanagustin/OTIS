import { test, expect, spyOn } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { useLocation } from "react-router-dom";
import { AppService } from "../gen/app/v1/app_pb";
import { renderWithProviders } from "../test-utils/render";
import { SettingsButton } from "./settings-button";
import { UserMenu } from "./UserMenu";

function CurrentRoute() {
  return <output aria-label="Current route">{useLocation().pathname}</output>;
}

function mount(role: string) {
  const transport = createRouterTransport((router) =>
    router.service(AppService, {
      getIdentity: () => ({ username: "watch", email: "watch@example.invalid", role }),
    })
  );
  return renderWithProviders(
    <TransportProvider transport={transport}>
      <UserMenu />
      <SettingsButton />
      <CurrentRoute />
    </TransportProvider>
  );
}

for (const role of ["viewer", "admin"]) {
  test(`${role} gear opens Account & settings as a page without a modal`, async () => {
    const view = mount(role);
    try {
      const gear = await view.findByRole("link", { name: "Account & settings" });
      expect(gear.getAttribute("href")).toBe("/account");
      fireEvent.click(gear);
      expect(view.getByLabelText("Current route").textContent).toBe("/account");
      expect(view.queryByRole("dialog")).toBeNull();
      const trigger = view.getByRole("button", { name: "Account menu for watch" });
      trigger.getBoundingClientRect = () => new DOMRect(40, 60, 80, 30);
      fireEvent.click(trigger);
      expect(view.getByRole("menu").style.top).toBe("98px");
      expect(view.getByText("watch@example.invalid")).toBeTruthy();
      expect(view.getByText(role === "admin" ? "Admin" : "Viewer")).toBeTruthy();
      expect(view.queryByRole("menuitem", { name: "Account & settings" })).toBeNull();
      expect(view.queryByRole("menuitem", { name: "Preferences" })).toBeNull();
      expect(view.getByRole("menuitem", { name: "Sign out" })).toBeTruthy();
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(view.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      fireEvent.click(trigger);
      fireEvent.blur(trigger, { relatedTarget: gear });
      expect(view.queryByRole("menu")).toBeNull();
    } finally {
      view.unmount();
    }
  });
}

test("sign-out failures keep the menu available and a low trigger opens upward", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
  const view = mount("viewer");
  try {
    const trigger = await view.findByRole("button", { name: "Account menu for watch" });
    trigger.getBoundingClientRect = () => new DOMRect(40, window.innerHeight - 32, 80, 30);
    fireEvent.click(trigger);
    const menu = view.getByRole("menu");
    expect(parseFloat(menu.style.top)).toBeLessThan(window.innerHeight - 32);
    fireEvent.click(view.getByRole("menuitem", { name: "Sign out" }));
    expect((await view.findByRole("alert")).textContent).toContain("Sign-out failed");
  } finally {
    view.unmount();
    fetch.mockRestore();
  }
});
