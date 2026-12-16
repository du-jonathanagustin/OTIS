import { test, expect, spyOn } from "bun:test";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppService } from "../gen/app/v1/app_pb";
import { renderWithProviders, testSession } from "../test-utils/render";
import { UserMenu } from "./UserMenu";
import { AccountProfileProvider } from "./AccountProfileProvider";
import { useSession } from "./session";
import { beginSessionAccess, sessionFetch } from "./session-access";

function mount() {
  const transport = createRouterTransport((router) =>
    router.service(AppService, {
      getIdentity: () => ({ username: "sample", role: "admin", email: "sample@example.invalid" }),
    })
  );
  return renderWithProviders(
    <TransportProvider transport={transport}>
      <UserMenu />
    </TransportProvider>
  );
}
test("account menu identifies the user, avoids clipping and restores keyboard focus", async () => {
  const view = mount();
  try {
    const trigger = await view.findByRole("button", { name: "Account menu" });
    const edge = window.innerHeight;
    trigger.getBoundingClientRect = () => new DOMRect(90, edge - 40, 20, 20);
    fireEvent.click(trigger);
    const menu = view.getByRole("menu");
    expect(view.getByText("Admin")).toBeTruthy();
    expect(view.getByText("sample@example.invalid")).toBeTruthy();
    Object.defineProperty(menu, "offsetHeight", { value: 80, configurable: true });
    fireEvent(window, new Event("resize"));
    expect(menu.style.top).toBe(String(edge - 128) + "px");
    const action = view.getByRole("menuitem", { name: "Sign out" });
    fireEvent.keyDown(action, { key: "Escape" });
    expect(view.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.blur(trigger, { relatedTarget: document.body });
    expect(view.queryByRole("menu")).toBeNull();
  } finally {
    view.unmount();
  }
});

test("menu and profile keep failed sign-outs visible to the user", async () => {
  const calls: RequestInit[] = [];
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url).endsWith("/auth/logout")) {
      calls.push(init ?? {});
      return new Response(null, { status: 503 });
    }
    return Response.json(testSession);
  });
  const redirect = spyOn(window.location, "replace").mockImplementation(() => {});
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = mount();
  let logout: undefined | (() => Promise<void>);
  function Profile() {
    logout = useSession().logout;
    return <p>Profile ready</p>;
  }
  const profile = render(
    <QueryClientProvider client={cache}>
      <AccountProfileProvider>
        <Profile />
      </AccountProfileProvider>
    </QueryClientProvider>
  );
  try {
    await profile.findByText("Profile ready");
    await expect(logout!()).rejects.toThrow("Sign-out failed. Please retry.");
    fireEvent.click(await view.findByRole("button", { name: "Account menu" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(view.getByRole("alert").textContent).toContain("Sign-out failed"));
    expect(calls).toEqual(Array(2).fill({ method: "POST", credentials: "same-origin" }));
    expect(redirect).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    profile.unmount();
    cache.clear();
    redirect.mockRestore();
    fetch.mockRestore();
  }
});

test("releasing an old session cannot remove the replacement session gate", async () => {
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}));
  const prior = beginSessionAccess();
  const current = beginSessionAccess();
  try {
    current.deny();
    prior.release();
    await expect(sessionFetch("/example")).rejects.toThrow("Session unavailable");
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    current.release();
    fetch.mockRestore();
  }
});
