import { afterEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  ui: undefined as
    | {
        draw: () => void;
        shortcut: (code: string) => boolean;
        escape: () => void;
        invalidate: ReturnType<typeof vi.fn>;
      }
    | undefined,
  createPreview: vi.fn(),
  disposePreview: vi.fn(),
  setRotation: vi.fn(),
  renderPreview: vi.fn(() => false),
}));

vi.mock("./toolkit", () => {
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: () => ({ width: 20 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (target, key) =>
        key in target ? target[key as keyof typeof target] : noop,
    },
  );
  class MockCanvasUI {
    ctx = ctx;
    width = 1280;
    height = 720;
    scale = 1;
    opacity = 0.94;
    hits: unknown[] = [];
    panels: unknown[] = [];
    focus = "";
    hover = "";
    keyboard = false;
    modal = false;
    active = undefined;
    draw = () => {};
    shortcut = () => false;
    scroll = () => {};
    escape = () => {};
    frameRevision = () => "";
    pointerAction = () => false;
    invalidate = vi.fn();
    measureWidth = (_font: string, text: string) => text.length * 7;
    panel = noop;
    text = noop;
    paragraph = noop;
    bar = noop;
    drag = noop;
    slider = noop;
    toggle = noop;
    input = noop;
    scrollRegion = (_r: unknown, fn: () => void) => fn();
    windowFrame = noop;
    setWorldCursor = noop;
    blocked = () => false;
    pointerBlocked = () => false;
    pointerPosition = () => undefined;
    dispose = vi.fn();
    button(id: string, label: string, rect: unknown, action?: () => void) {
      this.hits.push({ id, label, rect, action });
    }
    constructor() {
      const proxy = new Proxy(this, {
        get: (target, key) =>
          key in target ? target[key as keyof typeof target] : noop,
      });
      host.ui = proxy;
      return proxy;
    }
  }
  return {
    CanvasUI: MockCanvasUI,
    palette: {
      text: "#fff",
      muted: "#aaa",
      line: "#333",
      blue: "#4af",
      gold: "#fa4",
      red: "#f44",
      green: "#4f4",
      well: "#111",
    },
    isEditableTarget: () => false,
  };
});

vi.mock("../../render/src/character-preview", () => ({
  createCharacterPreview: () => {
    host.createPreview();
    return {
      canvas: {},
      ready: Promise.resolve(),
      status: "ready",
      presentationStatus: "ready",
      setAppearance: vi.fn(),
      render: host.renderPreview,
      resize: vi.fn(),
      setRotation: host.setRotation,
      rotate: vi.fn(),
      nextRenderDelayMs: () => 34,
      needsRender: false,
      dispose: host.disposePreview,
    };
  },
}));

vi.mock("./hud-icons", () => ({ drawHudIcon: vi.fn() }));
vi.mock("./item-frame", () => ({
  drawItemFrame: vi.fn(),
  ITEM_RARITY_PALETTES: {
    common: { label: "Common" },
    uncommon: { label: "Uncommon" },
    rare: { label: "Rare" },
    epic: { label: "Epic" },
    legendary: { label: "Legendary" },
  },
}));

import { createGameUI, type GameUIState } from "./index";
import type { Scene } from "@babylonjs/core/scene";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  host.ui = undefined;
});

describe("createGameUI character preview release wiring", () => {
  it("releases character preview when character window closes, recreates on reopen, and releases on dispose", async () => {
    vi.stubGlobal("document", {});
    vi.stubGlobal("Image", class {});
    const canvas = { setAttribute: vi.fn() } as unknown as HTMLCanvasElement;
    const state: GameUIState = {
      status: "ready",
      error: "",
      modelStatus: "ready",
      hasActor: true,
      connected: true,
      actorName: "Captain",
      shipName: "Wayfarer",
      seated: false,
      nearStation: false,
      interior: true,
      receipts: 0,
      pending: false,
      vistaId: "default",
      reducedMotion: false,
      reducedFlash: false,
      destinations: [],
      inventory: {
        revision: "1",
        items: [],
        containers: [],
        hotbar: [],
        carriedMassKg: 0,
        carryLimitKg: 32,
      },
    };
    const noop = () => {};
    const gameUi = createGameUI(
      canvas,
      {} as Scene,
      state,
      {
        inventory: {
          claimKit: noop,
          moveItem: noop,
          equipItem: noop,
          assignHotbar: noop,
          activateHotbar: noop,
        },
        view: noop,
        station: noop,
        enter: noop,
        rename: noop,
        vista: noop,
        motion: noop,
        flash: noop,
        camera: noop,
        focusDestination: noop,
        crew: noop,
        dismiss: noop,
        retry: noop,
      },
      [{ id: "default", name: "Default" }],
    );

    const ui = host.ui!;
    // Closed initially: drawing does not create preview.
    ui.draw();
    await Promise.resolve();
    expect(host.createPreview).not.toHaveBeenCalled();

    // Open Character Sheet via shortcut KeyU and draw -> preview created.
    expect(ui.shortcut("KeyU")).toBe(true);
    ui.draw();
    await vi.waitFor(() => expect(host.createPreview).toHaveBeenCalledTimes(1));
    ui.draw();
    expect(host.renderPreview).toHaveBeenCalled();

    // Close Character Sheet via shortcut KeyU and draw -> preview disposed!
    expect(ui.shortcut("KeyU")).toBe(true);
    ui.draw();
    expect(host.disposePreview).toHaveBeenCalledTimes(1);

    // Reopen Character Sheet via shortcut KeyU and draw -> fresh preview created!
    expect(ui.shortcut("KeyU")).toBe(true);
    ui.draw();
    await vi.waitFor(() => expect(host.createPreview).toHaveBeenCalledTimes(2));

    // Disposing the game UI host also releases the active preview cleanly.
    gameUi.dispose();
    expect(host.disposePreview).toHaveBeenCalledTimes(2);
  });
});
