import { afterEach, expect, it, vi } from "vitest";
import {
  InMemoryWebStorage,
  UserManager,
  WebStorageStateStore,
} from "oidc-client-ts";
import {
  finishSignInPopup,
  gamePopupNavigator,
  signInToGame,
} from "./auth-popup";

const origin = "https://game.example";
const redirect = origin + "/auth/callback";

function browser() {
  const popup = {
    sessionStorage: new InMemoryWebStorage(),
    location: { replace: vi.fn() },
    closed: false,
    close: vi.fn(),
  };
  const host = Object.assign(new EventTarget(), {
    innerWidth: 390,
    innerHeight: 844,
    screenX: 0,
    screenY: 0,
    open: vi.fn((): typeof popup | null => popup),
    opener: { postMessage: vi.fn() },
    close: vi.fn(),
  });
  vi.stubGlobal("window", host);
  vi.stubGlobal("location", new URL("/?review=ship", origin));
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("sessionStorage", popup.sessionStorage);
  const store = () =>
    new WebStorageStateStore({ store: new InMemoryWebStorage() });
  const manager = new UserManager(
    {
      authority: "https://provider.example",
      metadata: {
        authorization_endpoint: "https://provider.example/auth",
        token_endpoint: "https://provider.example/token",
      },
      client_id: "game",
      redirect_uri: redirect,
      popup_redirect_uri: redirect,
      automaticSilentRenew: false,
      stateStore: store(),
      userStore: store(),
    },
    undefined,
    gamePopupNavigator,
  );
  return { host, popup, manager };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("opens a new window synchronously and redirects only if blocked", async () => {
  const { host, manager } = browser();
  host.open.mockReturnValue(null);
  const fallback = vi.spyOn(manager, "signinRedirect").mockResolvedValue();
  const pending = signInToGame(manager, new AbortController().signal);
  expect(host.open).toHaveBeenCalledWith(
    "about:blank",
    "_blank",
    expect.stringContaining("width=390"),
  );
  await pending;
  expect(fallback).toHaveBeenCalledExactlyOnceWith({
    state: { returnQuery: "?review=ship" },
    nonce: expect.any(String),
  });
});

it.each([false, true])(
  "checks the popup, origin, path, state and OIDC nonce (mismatch %s)",
  async (mismatch) => {
    const { host, popup, manager } = browser();
    const loaded = vi.fn();
    manager.events.addUserLoaded(loaded);
    const pending = signInToGame(manager, new AbortController().signal);
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    const request = new URL(popup.location.replace.mock.calls[0][0])
      .searchParams;
    expect(request.get("code_challenge_method")).toBe("S256");
    expect(request.get("code_challenge")).toBeTruthy();
    const state = request.get("state")!,
      nonce = request.get("nonce");
    expect(nonce).toBeTruthy();
    expect(state).not.toBe(nonce);
    const exchange = vi.fn(async (_url: string, options: RequestInit) => {
      expect(String(options.body)).toContain("code_verifier=");
      const claims = btoa(
        JSON.stringify({ sub: "fixture", nonce: mismatch ? "other" : nonce }),
      );
      return Response.json({
        id_token: "e30." + claims + ".test",
        access_token: "fixture",
        token_type: "Bearer",
        expires_in: 600,
      });
    });
    vi.stubGlobal("fetch", exchange);
    const url = redirect + "?code=fixture&state=" + state;
    vi.stubGlobal("location", new URL(url));
    expect(finishSignInPopup()).toBe(true);
    expect(history.replaceState).toHaveBeenCalledWith({}, "", "/");
    expect(host.opener.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ url }),
      origin,
    );
    const [data] = host.opener.postMessage.mock.calls[0];
    const send = (patch: object) =>
      host.dispatchEvent(
        Object.assign(
          new Event("message"),
          { data, origin, source: popup },
          patch,
        ),
      );
    send({ origin: origin + ".invalid" });
    send({ source: {} });
    for (const bad of [
      url + "x",
      url + "&state=x",
      url.replace("/auth", "/else"),
      url.replace(origin, "https://else.example"),
      "invalid",
    ]) {
      send({ data: { ...data, url: bad } });
    }
    expect(popup.close).not.toHaveBeenCalled();
    send({});
    if (mismatch) {
      await expect(pending).rejects.toThrow(/nonce/);
      expect(loaded).not.toHaveBeenCalled();
    } else {
      await expect(pending).resolves.toBe("started");
      expect(loaded).toHaveBeenCalledOnce();
      await manager.removeUser();
    }
    send({});
    expect(exchange).toHaveBeenCalledOnce();
    expect(popup.close).toHaveBeenCalledOnce();
    expect(finishSignInPopup()).toBe(false);
  },
);

it.each([400, 2400])(
  "handles a popup reporting closed after %i ms",
  async (elapsed) => {
    const { manager, popup } = browser();
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    const redirect = vi.spyOn(manager, "signinRedirect").mockResolvedValue();
    const pending = signInToGame(manager, new AbortController().signal);
    await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
    now.mockReturnValue(elapsed);
    popup.closed = true;
    await expect(pending).resolves.toBe(
      elapsed < 2000 ? "redirected" : "cancelled",
    );
    expect(redirect).toHaveBeenCalledTimes(elapsed < 2000 ? 1 : 0);
  },
);

it("leaves a readable instruction if the detached callback cannot close", () => {
  const { host, popup } = browser();
  popup.sessionStorage.setItem("sidereal.signin.popup", "test");
  vi.stubGlobal("location", new URL(redirect + "?state=test&code=one-use"));
  Object.assign(host, { opener: null, closed: false });
  const message = vi.fn();
  expect(finishSignInPopup(message)).toBe(true);
  expect(host.close).toHaveBeenCalledOnce();
  expect(history.replaceState).toHaveBeenCalledWith({}, "", "/");
  expect(message).toHaveBeenCalledWith(
    "Close this window and sign in again in the game tab.",
  );
});
