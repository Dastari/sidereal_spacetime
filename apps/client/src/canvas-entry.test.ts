import { afterEach, expect, it, vi } from "vitest";
import type { EntryState, EntryActions } from "@sidereal/canvas-ui/entry";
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
  previewDraft: undefined as EntryActions["previewDraft"],
  draft: { hair: "#123456" },
  receive: undefined as undefined | ((p: { state: EntryState }) => void),
  portrait: undefined as
    undefined | (() => { failed: boolean; view?: unknown }),
  preview: {
    ready: Promise.resolve(),
    presentationStatus: "loading",
    setAppearance: vi.fn(),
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
vi.mock("./App", () => ({ default: () => null }));
vi.mock("./auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth")>()),
  authOrigin: "https://sidereal.dastari.net",
  authManager: () => harness.manager,
}));
vi.mock("@sidereal/render/character-preview", () => ({
  createCharacterPreview: () => harness.preview,
}));
vi.mock("@sidereal/canvas-ui/entry", () => ({
  createCanvasEntryUI: (
    _canvas: unknown,
    read: () => EntryState,
    actions: EntryActions,
    portrait: typeof harness.portrait,
  ) => {
    harness.read = read;
    harness.actions = actions;
    harness.portrait = portrait;
    harness.previewDraft = actions.previewDraft;
    return {
      invalidate: vi.fn(),
      dispose: vi.fn(),
      getDraft: () => harness.draft,
    };
  },
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  harness.manager.getUser.mockReset();
  harness.manager.signinRedirectCallback.mockReset();
  harness.preview.presentationStatus = "loading";
});

function mount(origin: string, path = "/") {
  harness.receive = undefined;
  harness.auth = undefined;
  harness.accountName = undefined;
  vi.useFakeTimers();
  vi.stubGlobal("document", {
    createElement: () => ({ style: {}, remove: vi.fn() }),
  });
  vi.stubGlobal("localStorage", { getItem: vi.fn(() => "development") });
  vi.stubGlobal("location", new URL(path, origin));
  vi.stubGlobal("history", { replaceState: vi.fn() });
  return startCanvasClient({
    appendChild: vi.fn(),
  } as unknown as HTMLElement);
}

async function setup() {
  const client = mount("http://localhost");
  await vi.waitFor(() => expect(harness.receive).toBeTypeOf("function"));
  return client;
}

it("shows the latest draft without gear, then replaces the preview with the server loadout", async () => {
  const client = await setup();
  try {
    harness.receive!({
      state: { kind: "character", pending: false, error: "" },
    });
    harness.draft.hair = "#9347ff";
    harness.previewDraft!();
    await vi.waitFor(() =>
      expect(harness.preview.setAppearance).toHaveBeenCalledWith(
        "engineer",
        expect.objectContaining({
          hair: "#9347ff",
          civilianBase: true,
          weapon: "none",
          equippedComponents: {},
          backpack: false,
        }),
      ),
    );
    harness.draft.hair = "#ffd111";
    harness.previewDraft!();
    expect(harness.preview.setAppearance).toHaveBeenLastCalledWith(
      "engineer",
      expect.objectContaining({ hair: "#ffd111" }),
    );
    harness.receive!({
      state: {
        kind: "character",
        pending: false,
        error: "",
        character: {
          id: "server",
          name: "Vale",
          shipName: "Wren",
          equipment: [],
          appearance: { backpack: true },
        },
      },
    });
    expect(harness.preview.dispose).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(harness.preview.setAppearance).toHaveBeenLastCalledWith(
        "engineer",
        { backpack: true },
      ),
    );
  } finally {
    client.dispose();
  }
});

it("uses the most recent gear during renderer import and restarts the deadline for a later swap", async () => {
  const client = await setup();
  try {
    const change = (backpack: boolean) =>
      harness.receive!({
        state: {
          kind: "character",
          pending: false,
          error: "",
          character: {
            id: "actor",
            name: "Mara",
            shipName: "Wren",
            equipment: [],
            appearance: { backpack },
          },
        },
      });
    change(false);
    change(true);
    await vi.waitFor(() =>
      expect(harness.preview.setAppearance).toHaveBeenCalledWith("engineer", {
        backpack: true,
      }),
    );
    expect(harness.portrait!().failed).toBe(false);
    // The first render reaches ready and goes idle without another UI read.
    harness.preview.presentationStatus = "ready";
    vi.advanceTimersByTime(31000);
    expect(harness.preview.dispose).not.toHaveBeenCalled();
    harness.preview.setAppearance.mockImplementationOnce(() => {
      harness.preview.presentationStatus = "loading";
    });
    change(false);
    vi.advanceTimersByTime(29000);
    change(false);
    vi.advanceTimersByTime(1000);
    expect(harness.portrait!()).toEqual({ failed: true, view: undefined });
    expect(harness.preview.dispose).toHaveBeenCalledOnce();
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
      expect(localStorage.getItem).not.toHaveBeenCalled();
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
    expect(harness.manager.signinRedirect).toHaveBeenCalledExactlyOnceWith({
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

it("accepts only the current creation or returning-character action during a screen change", async () => {
  const client = await setup();
  const create = vi.fn(),
    enter = vi.fn();
  const show = (state: EntryState) => {
    const presentation = { state, create, enter };
    harness.receive!(presentation);
  };
  const act = () => {
    harness.actions!.create("Casey", {});
    harness.actions!.enter();
  };
  try {
    show({ kind: "character", pending: false, error: "" });
    act();
    expect(create).toHaveBeenCalledExactlyOnceWith("Casey", {});
    expect(enter).not.toHaveBeenCalled();
    show({ kind: "character", pending: true, error: "" });
    act();
    show({
      kind: "character",
      pending: false,
      error: "",
      character: {
        id: "casey",
        name: "Casey",
        shipName: "Wren",
        equipment: [],
        appearance: {},
      },
    });
    act();
    show({ kind: "world" });
    act();
    expect(create).toHaveBeenCalledOnce();
    expect(enter).toHaveBeenCalledOnce();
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
