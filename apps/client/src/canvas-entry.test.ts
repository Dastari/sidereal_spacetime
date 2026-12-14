import { afterEach, expect, it, vi } from "vitest";
import type { EntryState, EntryActions } from "@sidereal/canvas-ui/entry";
import { startCanvasClient } from "./canvas-entry";

const harness = vi.hoisted(() => ({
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
    render: ({
      props,
    }: {
      props: { onPresentation: typeof harness.receive };
    }) => {
      harness.receive = props.onPresentation;
    },
    unmount: vi.fn(),
  }),
}));
vi.mock("./App", () => ({ default: () => null }));
vi.mock("./auth", () => ({ authOrigin: "https://identity.invalid" }));
vi.mock("@sidereal/render/character-preview", () => ({
  createCharacterPreview: () => harness.preview,
}));
vi.mock("@sidereal/canvas-ui/entry", () => ({
  createCanvasEntryUI: (
    _canvas: unknown,
    _read: unknown,
    actions: EntryActions,
    portrait: typeof harness.portrait,
  ) => {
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
});

async function setup() {
  harness.receive = undefined;
  vi.useFakeTimers();
  vi.stubGlobal("document", {
    createElement: () => ({ style: {}, remove: vi.fn() }),
  });
  vi.stubGlobal("localStorage", { getItem: () => "development" });
  vi.stubGlobal("location", {
    protocol: "http:",
    origin: "http://localhost",
    search: "",
  });
  const client = startCanvasClient({
    appendChild: vi.fn(),
  } as unknown as HTMLElement);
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
