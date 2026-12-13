import { afterEach, expect, it, vi } from "vitest";
import type { EntryState } from "@sidereal/canvas-ui/entry";
import { startCanvasClient } from "./canvas-entry";

const harness = vi.hoisted(() => ({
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
    _actions: unknown,
    portrait: typeof harness.portrait,
  ) => {
    harness.portrait = portrait;
    return { invalidate: vi.fn(), dispose: vi.fn() };
  },
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("uses the most recent gear during renderer import and restarts the deadline for a later swap", async () => {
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
  try {
    await vi.waitFor(() => expect(harness.receive).toBeTypeOf("function"));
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
