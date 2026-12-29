import { afterEach, expect, it, vi } from "vitest";
import type {
  CharacterEntry,
  EntryActions,
  EntryCast,
  EntryStage,
  EntryState,
} from "@sidereal/canvas-ui/entry";
// Loaded with the stage; here already, so no test waits for the item catalogues.
import "./character-roster";
import { startCanvasClient } from "./canvas-entry";

const harness = vi.hoisted(() => ({
  actions: undefined as EntryActions | undefined,
  read: undefined as undefined | (() => EntryState),
  auth: undefined as
    | {
        kind: string;
        token: string;
        refreshToken?: (currentToken?: string) => Promise<string | undefined>;
        onAuthExpired?: (reason: string) => void;
      }
    | undefined,
  accountName: undefined as string | undefined,
  manager: {
    getUser: vi.fn(),
    signinSilent: vi.fn(),
    signinPopup: vi.fn(),
    signinRedirect: vi.fn(),
    signinRedirectCallback: vi.fn(),
    events: {
      addUserLoaded: vi.fn(),
      addUserUnloaded: vi.fn(),
      addAccessTokenExpired: vi.fn(),
      addSilentRenewError: vi.fn(),
      removeUserLoaded: vi.fn(),
      removeUserUnloaded: vi.fn(),
      removeAccessTokenExpired: vi.fn(),
      removeSilentRenewError: vi.fn(),
    },
  },
  /** Unsaved edits by character, as the interface would report them. */
  drafts: {} as Record<string, object>,
  receive: undefined as
    | undefined
    | ((p: { state: EntryState; outage?: "reconnecting" | "stopped" }) => void),
  lost: undefined as
    | undefined
    | {
        read: () => { update?: boolean; stopped?: boolean };
        dispose: ReturnType<typeof vi.fn>;
      },
  newer: false,
  release: undefined as
    | undefined
    | {
        busy: () => boolean;
        show: (later: () => void, interrupted?: boolean) => unknown;
        stop: ReturnType<typeof vi.fn>;
        recoverLoad: ReturnType<typeof vi.fn>;
        outage: ReturnType<typeof vi.fn>;
      },
  notice: undefined as
    undefined | import("@sidereal/canvas-ui/kit").BannerProps,
  view: undefined as undefined | (() => EntryStage | undefined),
  create: undefined as undefined | (() => void),
  stage: {
    status: "loading",
    characters: {} as Record<string, string>,
    canvas: { style: {}, remove: vi.fn() },
    setCharacters: vi.fn(),
    depart: vi.fn(() => 0),
    cancelDeparture: vi.fn(),
    characterStatus: (id: string): string =>
      harness.stage.characters[id] ?? "loading",
    portrait: vi.fn(),
    retry: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    setBusy: vi.fn(),
    dispose: vi.fn(),
  },
}));
vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: (
      element: {
        props: {
          onPresentation: typeof harness.receive;
          auth?: typeof harness.auth;
          accountName?: string;
        };
      } | null,
    ) => {
      harness.receive = element?.props.onPresentation;
      harness.auth = element?.props.auth;
      harness.accountName = element?.props.accountName;
    },
    unmount: vi.fn(),
  }),
}));
vi.mock("./new-release", () => ({
  watchForRelease: (options: {
    busy: () => boolean;
    show: (later: () => void) => unknown;
  }) => {
    const stop = vi.fn(),
      outage = vi.fn();
    harness.release = { ...options, stop, outage, recoverLoad: vi.fn() };
    return {
      outage,
      dispose: stop,
      recoverLoad: harness.release.recoverLoad,
      enteredWorld: vi.fn(),
      get newer() {
        return harness.newer;
      },
    };
  },
}));
vi.mock("@sidereal/canvas-ui/notice", () => ({
  mountNotice: (notice: typeof harness.notice) => {
    harness.notice = notice;
    return { dispose: vi.fn() };
  },
}));
vi.mock("@sidereal/canvas-ui/connection-lost", () => ({
  mountConnectionLost: (options: {
    read: () => { update?: boolean; stopped?: boolean };
  }) => (harness.lost = { ...options, dispose: vi.fn() }),
}));
vi.mock("./App", () => ({ default: () => null }));
vi.mock("./auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth")>()),
  authOrigin: "https://sidereal.dastari.net",
  authManager: () => harness.manager,
}));
vi.mock("@sidereal/render/character-stage", () => ({
  createCharacterStage: () => {
    harness.create?.();
    return harness.stage;
  },
}));
vi.mock("@sidereal/canvas-ui/entry", () => ({
  createCanvasEntryUI: (
    _canvas: unknown,
    read: () => EntryState,
    actions: EntryActions,
    view: typeof harness.view,
  ) => {
    harness.read = read;
    harness.actions = actions;
    harness.view = view;
    return {
      layout: {},
      invalidate: vi.fn(),
      dispose: vi.fn(),
      cast: (): EntryCast[] => {
        const state = read();
        return state.kind === "character"
          ? state.characters.map((character) => ({
              id: character.id,
              look: harness.drafts[character.id] ?? character.look,
              character,
            }))
          : [];
      },
    };
  },
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  harness.manager.getUser.mockReset();
  harness.manager.signinRedirectCallback.mockReset();
  harness.stage.status = "loading";
  harness.stage.characters = {};
  harness.drafts = {};
  harness.create = undefined;
});

function mount(origin: string, path = "/") {
  harness.receive = undefined;
  harness.auth = undefined;
  harness.accountName = undefined;
  vi.useFakeTimers();
  vi.stubGlobal("document", {
    createElement: () => ({ style: {}, remove: vi.fn(), focus: vi.fn() }),
  });
  vi.stubGlobal("localStorage", { getItem: vi.fn(() => "development") });
  vi.stubGlobal(
    "location",
    Object.assign(new URL(path, origin), { reload: () => {} }),
  );
  vi.stubGlobal("history", { replaceState: vi.fn() });
  return startCanvasClient({
    appendChild: vi.fn(),
    insertBefore: vi.fn(),
  } as unknown as HTMLElement);
}

async function setup() {
  const client = mount("http://localhost");
  // The first one loads every module of the client.
  await vi.waitFor(
    () => expect(harness.receive).toBeTypeOf("function"),
    10_000,
  );
  return client;
}

const person = (id: string, extra: Partial<CharacterEntry> = {}) => ({
  id,
  name: "Name " + id,
  shipName: "Wren",
  look: { hair: "#123456" },
  appearance: { backpack: true },
  ...extra,
});
const choosing = (
  characters: CharacterEntry[],
  extra: Partial<EntryState & { kind: "character" }> = {},
): { state: EntryState } => ({
  state: {
    kind: "character",
    characters,
    activeId: characters[0]?.id,
    limit: 4,
    error: "",
    ...extra,
  },
});
const loading: { state: EntryState } = {
  state: {
    kind: "loading",
    error: "",
  },
};

it("keeps one stage for every character and passes edits and server looks to it", async () => {
  const created = (harness.create = vi.fn());
  const client = await setup();
  try {
    const a = person("a"),
      b = person("b");
    harness.receive!(choosing([a, b]));
    await vi.waitFor(() =>
      expect(harness.stage.setCharacters).toHaveBeenLastCalledWith([
        { id: "a", preset: "engineer", appearance: { backpack: true } },
        { id: "b", preset: "engineer", appearance: { backpack: true } },
      ]),
    );
    expect(harness.stage.start).toHaveBeenCalledOnce();
    harness.drafts.a = { hair: "#9347ff" };
    harness.actions!.stageChanged!();
    await vi.waitFor(() =>
      expect(harness.stage.setCharacters).toHaveBeenLastCalledWith([
        expect.objectContaining({
          appearance: expect.objectContaining({
            hair: "#9347ff",
            civilianBase: true,
            weapon: "none",
            backpack: false,
          }),
        }),
        expect.anything(),
      ]),
    );
    harness.receive!(choosing([a, b], { activeId: "b" }));
    harness.receive!(loading);
    expect(created).toHaveBeenCalledOnce();
    expect(harness.stage.dispose).not.toHaveBeenCalled();
    expect(harness.stage.canvas.style).toMatchObject({ visibility: "hidden" });
    harness.receive!(choosing([a, b]));
    expect(harness.stage.canvas.style).toMatchObject({ visibility: "" });
    expect(harness.stage.start).toHaveBeenCalledTimes(2);
    harness.receive!({ state: { kind: "world" } });
    expect(harness.stage.dispose).toHaveBeenCalledOnce();
    expect(harness.view!()).toBeUndefined();
    harness.receive!({
      state: { kind: "loading", error: "", destination: "TEAL" },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(created).toHaveBeenCalledOnce();
    harness.receive!({ state: { kind: "world" } });
  } finally {
    client.dispose();
  }
});

it("does not create a stage that arrives after the world opened", async () => {
  harness.create = () => {
    throw new Error("WebGL is not available");
  };
  const client = await setup();
  try {
    harness.receive!(choosing([person("a")]));
    await vi.waitFor(() => expect(harness.view!()?.status).toBe("error"));
    const created = (harness.create = vi.fn());
    harness.actions!.retryPreview();
    harness.receive!({ state: { kind: "world" } });
    await vi.dynamicImportSettled();
    expect(created).not.toHaveBeenCalled();
    expect(harness.view!()).toBeUndefined();
  } finally {
    client.dispose();
  }
});

it("reports a character that never loads and rebuilds the stage on retry", async () => {
  const created = (harness.create = vi.fn());
  const client = await setup();
  try {
    harness.stage.status = "ready";
    harness.stage.characters = { a: "ready" };
    harness.receive!(choosing([person("a"), person("b")]));
    await vi.waitFor(() => expect(created).toHaveBeenCalledOnce());
    expect(harness.view!()!.characterStatus("b")).toBe("loading");
    vi.advanceTimersByTime(31_000);
    expect(harness.view!()!.status).toBe("ready");
    expect(harness.view!()!.characterStatus("a")).toBe("ready");
    expect(harness.view!()!.characterStatus("b")).toBe("error");
    harness.actions!.retryPreview();
    expect(harness.stage.dispose).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(created).toHaveBeenCalledTimes(2));
    expect(harness.view!()!.characterStatus("b")).toBe("loading");
    // Loading in time never reports a failure, even without another paint.
    harness.stage.characters.b = "ready";
    vi.advanceTimersByTime(60_000);
    expect(harness.view!()!.characterStatus("b")).toBe("ready");
  } finally {
    client.dispose();
  }
});

it("retries only the character that failed", async () => {
  const client = await setup();
  try {
    harness.stage.status = "ready";
    harness.stage.characters = { a: "ready", b: "error" };
    harness.receive!(choosing([person("a"), person("b")]));
    await vi.waitFor(() => expect(harness.stage.start).toHaveBeenCalledOnce());
    harness.actions!.retryPreview();
    expect(harness.stage.retry).toHaveBeenCalledExactlyOnceWith("b");
    expect(harness.stage.dispose).not.toHaveBeenCalled();
  } finally {
    client.dispose();
  }
});

it("falls back without a stage when 3D cannot start", async () => {
  harness.create = () => {
    throw new Error("WebGL is not available");
  };
  const client = await setup();
  try {
    harness.receive!(choosing([person("a")]));
    await vi.waitFor(() => expect(harness.view!()?.status).toBe("error"));
    expect(harness.read!().kind).toBe("character");
    harness.create = undefined;
    harness.actions!.retryPreview();
    await vi.waitFor(() => expect(harness.stage.start).toHaveBeenCalledOnce());
  } finally {
    client.dispose();
  }
});

const publicOrigin = "https://sidereal.dastari.net";
const player = {
  expired: false,
  id_token: "test-id-token",
  profile: { sub: "player", name: "Casey" },
};

it.each([
  publicOrigin,
  "http://sidereal.dastari.net",
  "https://localhost",
  "http://localhost.example.org",
])(
  "keeps development identities out of %s even when the lab token exists",
  async (origin) => {
    const client = mount(origin);
    try {
      await vi.waitFor(() =>
        expect(harness.read!()).toMatchObject({
          kind: "sign-in",
          ready: true,
          development: false,
        }),
      );
      expect(localStorage.getItem).not.toHaveBeenCalledWith(
        "sidereal.lab.token",
      );
      harness.actions!.development();
      expect(harness.read!().kind).toBe("sign-in");
      expect(harness.receive).toBeUndefined();
    } finally {
      client.dispose();
    }
  },
);

it("opens the public identity provider once with the local return query", async () => {
  const client = mount(publicOrigin, "/?review=ship");
  try {
    await vi.waitFor(() =>
      expect(harness.read!()).toMatchObject({ ready: true }),
    );
    harness.actions!.signIn();
    harness.actions!.signIn();
    expect(harness.manager.signinPopup).toHaveBeenCalledExactlyOnceWith({
      nonce: expect.any(String),
      popupSignal: expect.any(AbortSignal),
      state: { returnQuery: "?review=ship" },
    });
    expect(harness.receive).toBeUndefined();
  } finally {
    client.dispose();
  }
});

it.each(["/", "/auth/callback?code=example&state=fake"])(
  "starts the public game with the restored account at %s and clears it on expiry",
  async (path) => {
    harness.manager.getUser.mockResolvedValue(player);
    harness.manager.signinRedirectCallback.mockResolvedValueOnce(player);
    const client = mount(publicOrigin, path);
    try {
      await vi.waitFor(() => expect(harness.receive).toBeTypeOf("function"));
      expect(harness.auth).toMatchObject({
        kind: "oidc",
        token: player.id_token,
      });
      expect(harness.auth?.refreshToken).toBeTypeOf("function");
      expect(harness.auth?.onAuthExpired).toBeTypeOf("function");
      expect(harness.accountName).toBe("Casey");
      expect(harness.manager.getUser).toHaveBeenCalledTimes(
        path === "/" ? 1 : 0,
      );
      if (path !== "/")
        expect(history.replaceState).toHaveBeenCalledWith({}, "", "/");
      harness.manager.events.addAccessTokenExpired.mock.calls[0][0]();
      expect(harness.receive).toBeUndefined();
      expect(harness.read!()).toMatchObject({
        kind: "sign-in",
        development: false,
      });
      harness.actions!.development();
      expect(harness.read!().kind).toBe("sign-in");
    } finally {
      client.dispose();
    }
  },
);

it("offers a new release only while nothing else is going on", async () => {
  const client = await setup();
  const release = harness.release!;
  harness.receive!(loading);
  expect(release.busy()).toBe(true);
  expect(release.recoverLoad).not.toHaveBeenCalled();
  const failed = {
    state: { kind: "loading", error: "The game did not arrive." },
  } as const;
  harness.receive!(failed);
  harness.receive!(failed);
  expect(release.recoverLoad).toHaveBeenCalledOnce();
  const stillStopped = release.recoverLoad.mock.calls[0]![0];
  expect(stillStopped()).toBe(true);
  harness.receive!(choosing([person("a")]));
  expect(stillStopped()).toBe(false);
  expect(release.busy()).toBe(false);
  harness.receive!(choosing([person("a")], { busy: "save" }));
  expect(release.busy()).toBe(true);
  let flying = true;
  harness.receive!({ state: { kind: "world" }, busy: () => flying } as never);
  expect(release.busy()).toBe(true);
  flying = false;
  expect(release.busy()).toBe(false);

  const later = vi.fn(),
    reload = vi.spyOn(location, "reload" as never);
  release.show(later);
  expect(reload).not.toHaveBeenCalled();
  harness.notice!.actions![0].action();
  expect(reload).toHaveBeenCalledOnce();
  expect(harness.notice!.dismiss).toBe(later);
  client.dispose();
  expect(release.stop).toHaveBeenCalledOnce();
});
it("says over the world that the connection is gone, and takes the keys", async () => {
  const canvases: { inert?: boolean; style: { visibility?: string } }[] = [];
  const client = mount("http://localhost");
  document.createElement = (() => {
    const canvas = { style: {}, remove: vi.fn(), inert: undefined };
    canvases.push(canvas);
    return canvas;
  }) as never;
  client.dispose();
  const again = startCanvasClient({
    appendChild: vi.fn(),
    insertBefore: vi.fn(),
  } as unknown as HTMLElement);
  const [game, entry] = canvases;
  harness.receive = harness.lost = undefined;
  await vi.waitFor(() => expect(harness.receive).toBeTypeOf("function"));
  const release = harness.release!;
  const world = { kind: "world" } as const;
  // On the way in the loading screen has the word.
  harness.receive!({ ...loading, outage: "reconnecting" });
  expect(harness.lost).toBeUndefined();
  expect(entry.style.visibility).toBe("");
  harness.receive!({ state: world });
  expect(game.inert).toBe(false);
  // Gone at once, not with the next frame that it paints.
  expect(entry.style.visibility).toBe("hidden");
  harness.receive!({ state: world, outage: "reconnecting" });
  expect(game.inert).toBe(true);
  expect(release.outage).toHaveBeenLastCalledWith(true);
  const lost = harness.lost!;
  expect(lost.read()).toEqual({ update: false, stopped: false });
  harness.newer = true;
  harness.receive!({ state: world, outage: "stopped" });
  expect(harness.lost).toBe(lost);
  expect(lost.read()).toEqual({ update: true, stopped: true });
  harness.receive!({ state: world });
  expect(lost.dispose).toHaveBeenCalledOnce();
  expect(game.inert).toBe(false);
  expect(release.outage).toHaveBeenLastCalledWith(false);
  release.show(() => {}, true);
  expect(harness.notice!.title).toBe("The game was updated");
  harness.newer = false;
  again.dispose();
});

it("accepts only the actions of the current screen", async () => {
  const client = await setup();
  const calls = {
    select: vi.fn(async () => true),
    create: vi.fn(async () => true),
    customize: vi.fn(async () => true),
    enter: vi.fn(),
    cancel: vi.fn(),
  };
  const show = (next: { state: EntryState }) =>
    harness.receive!({ ...next, ...calls });
  const act = async () => {
    const { actions } = harness;
    actions!.enter();
    actions!.cancel!();
    return [
      await actions!.select("a"),
      await actions!.create(
        "Casey",
        {},
        {
          story: "dock",
          faction: "frontier",
          perk: "strong-back",
          offer: "test",
        },
      ),
      await actions!.customize({}),
    ];
  };
  try {
    show(choosing([]));
    expect(await act()).toEqual([true, true, false]);
    expect(calls.enter).not.toHaveBeenCalled();
    show(choosing([person("a")]));
    expect(await act()).toEqual([true, true, true]);
    expect(calls.enter).toHaveBeenCalledOnce();
    show(choosing([person("a")], { busy: "select" }));
    expect(await act()).toEqual([true, false, false]);
    show(choosing([person("a")], { busy: "create" }));
    expect(await act()).toEqual([false, false, false]);
    expect(calls.cancel).not.toHaveBeenCalled();
    show(loading);
    expect(await act()).toEqual([false, false, false]);
    expect(calls.cancel).toHaveBeenCalledOnce();
    show({ state: { kind: "world" } });
    expect(await act()).toEqual([false, false, false]);
    expect(calls.enter).toHaveBeenCalledOnce();
    expect(calls.create).toHaveBeenCalledTimes(2);
  } finally {
    client.dispose();
  }
});

it("returns to sign-in when reconnect auth expiry notifies onAuthExpired", async () => {
  harness.manager.getUser.mockResolvedValue(player);
  const client = mount(publicOrigin, "/");
  try {
    await vi.waitFor(() => expect(harness.receive).toBeTypeOf("function"));
    harness.auth!.onAuthExpired!("Account identity changed. Sign in again.");
    expect(harness.receive).toBeUndefined();
    expect(harness.read!()).toMatchObject({
      kind: "sign-in",
      error: "Account identity changed. Sign in again.",
      development: false,
    });
  } finally {
    client.dispose();
  }
});

it("starts loading on the press and holds the world until one full departure", async () => {
  const client = await setup();
  try {
    const enter = vi.fn(),
      arrive = vi.fn();
    harness.receive!({ ...choosing([person("a")]), ...{ enter } });
    await vi.waitFor(() => expect(harness.view?.()).toBeDefined());
    harness.stage.depart.mockReturnValueOnce(1750);
    harness.actions!.enter();
    harness.actions!.enter();
    expect(enter).toHaveBeenCalledExactlyOnceWith(true);
    const departed = vi.fn();
    harness.receive!({ ...loading, ...{ departed } });
    vi.advanceTimersByTime(1749);
    expect(harness.read!()).toMatchObject({ kind: "character", busy: "enter" });
    expect(departed).not.toHaveBeenCalled();
    expect(harness.stage.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(departed).toHaveBeenCalledOnce();
    expect(harness.stage.stop).toHaveBeenCalled();
    expect(harness.stage.canvas.style).toMatchObject({ visibility: "hidden" });
    expect(harness.read!()).toMatchObject({ kind: "loading" });
    const world = { state: { kind: "world" as const }, arrive };
    harness.receive!(world);
    harness.receive!(world);
    expect(arrive).toHaveBeenCalledOnce();
  } finally {
    client.dispose();
  }
});

it("cancels the beam when the authoritative character changes during charge", async () => {
  const client = await setup();
  try {
    const enter = vi.fn(),
      people = [person("a"), person("b")];
    harness.receive!({ ...choosing(people), ...{ enter } });
    await vi.waitFor(() => expect(harness.view?.()).toBeDefined());
    harness.stage.depart.mockReturnValueOnce(1750);
    harness.actions!.enter();
    const departed = vi.fn(),
      cancel = vi.fn();
    harness.receive!({
      ...choosing(people, { activeId: "b" }),
      ...{ enter, departed, cancel },
    });
    vi.advanceTimersByTime(2000);
    expect(enter).toHaveBeenCalledOnce();
    expect(departed).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(harness.stage.cancelDeparture).toHaveBeenCalledWith(true);
    expect(harness.read!()).toMatchObject({ activeId: "b" });
  } finally {
    client.dispose();
  }
});

it.each(["cancel", "failure", "disconnect"])(
  "reverses an interrupted departure on %s",
  async (reason) => {
    const client = await setup();
    try {
      const enter = vi.fn(),
        cancel = vi.fn(),
        departed = vi.fn();
      const choice = { ...choosing([person("a")]), enter, cancel, departed };
      harness.receive!(choice);
      await vi.waitFor(() => expect(harness.view?.()).toBeDefined());
      harness.stage.depart.mockReturnValueOnce(1750);
      harness.actions!.enter();
      vi.advanceTimersByTime(950);
      const error = reason === "failure" ? "Load interrupted" : "";
      harness.receive!({
        ...choice,
        state: {
          kind: "loading",
          error,
          reconnecting: reason === "disconnect",
        },
      });
      if (reason === "cancel") harness.actions!.cancel!();
      expect(cancel).toHaveBeenCalledOnce();
      if (error) expect(cancel).toHaveBeenCalledWith(error);
      expect(harness.stage.cancelDeparture).toHaveBeenCalledWith(true);
      harness.receive!({ ...choice, ...choosing([person("a")], { error }) });
      vi.advanceTimersByTime(2000);
      expect(departed).not.toHaveBeenCalled();
      expect(harness.read!()).toMatchObject({
        kind: "character",
        activeId: "a",
        error,
      });
      harness.stage.depart.mockReturnValueOnce(1750);
      harness.actions!.enter();
      expect(harness.read!()).toMatchObject({ busy: "enter", error: "" });
      expect(enter).toHaveBeenCalledTimes(2);
    } finally {
      client.dispose();
    }
  },
);

it.each(["failure", "expired"])(
  "uses the same tab on the next press after popup %s",
  async (reason) => {
    const client = mount(publicOrigin, "/?review=ship");
    try {
      await vi.waitFor(() =>
        expect(harness.read!()).toMatchObject({ ready: true }),
      );
      if (reason === "failure")
        harness.manager.signinPopup.mockRejectedValueOnce(
          new Error("Interrupted"),
        );
      else
        harness.manager.signinPopup.mockImplementationOnce(async () => {
          harness.manager.events.addUserLoaded.mock.calls[0][0]({
            ...player,
            expired: true,
          });
        });
      harness.actions!.signIn();
      await vi.waitFor(() =>
        expect(harness.read!()).toMatchObject({
          pending: false,
          error: expect.stringContaining("continue in this tab"),
        }),
      );
      harness.actions!.signIn();
      expect(harness.manager.signinPopup).toHaveBeenCalledOnce();
      expect(harness.manager.signinRedirect).toHaveBeenCalledExactlyOnceWith({
        state: { returnQuery: "?review=ship" },
        nonce: expect.any(String),
      });
    } finally {
      client.dispose();
    }
  },
);
