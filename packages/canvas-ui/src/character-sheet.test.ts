import { describe, it, expect, vi, afterEach } from "vitest";
const fixture = vi.hoisted(() => ({
  presentation: "loading",
  needsRender: true,
  nextRenderDelayMs: 34,
  renderResult: false,
  onCreate: undefined as
    ((opts: { onInvalidate?: () => void }) => void) | undefined,
  readyPromise: undefined as Promise<void> | undefined,
  create: vi.fn(),
  setAppearance: vi.fn(),
  setRotation: vi.fn(),
  render: vi.fn(),
  canvas: { width: 360, height: 540 },
  dispose: vi.fn(),
  lastOnInvalidate: undefined as (() => void) | undefined,
}));
vi.mock("../../render/src/character-preview", () => ({
  createCharacterPreview: (opts: { onInvalidate?: () => void } = {}) => {
    fixture.create();
    fixture.lastOnInvalidate = opts.onInvalidate;
    fixture.onCreate?.(opts);
    return {
      canvas: fixture.canvas,
      ready: fixture.readyPromise ?? Promise.resolve(),
      status: "ready",
      get presentationStatus() {
        return fixture.presentation;
      },
      setAppearance: fixture.setAppearance,
      render: (...args: unknown[]) => {
        fixture.render(...args);
        return fixture.renderResult;
      },
      resize: vi.fn(),
      setRotation: fixture.setRotation,
      rotate: vi.fn(),
      nextRenderDelayMs: () => fixture.nextRenderDelayMs,
      get needsRender() {
        return fixture.needsRender;
      },
      dispose: fixture.dispose,
    };
  },
}));
vi.mock("./hud-icons", () => ({ drawHudIcon: vi.fn() }));
vi.mock("./item-frame", () => ({
  drawItemFrame: vi.fn(),
  ITEM_RARITY_PALETTES: { common: {}, rare: {}, epic: {}, legendary: {} },
}));
import { createCharacterSheet, paperDoll } from "./character-sheet";
import type { CanvasUI } from "./toolkit";
import type { InventoryState } from "./inventory";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fixture.needsRender = true;
  fixture.nextRenderDelayMs = 34;
  fixture.renderResult = false;
  fixture.onCreate = undefined;
  fixture.readyPromise = undefined;
  fixture.lastOnInvalidate = undefined;
});
function harness(
  options: { reducedMotion?: boolean; change?: () => void } = {},
) {
  fixture.presentation = "loading";
  let reducedMotion = options.reducedMotion ?? false;
  let releasePreview: (() => void) | undefined;
  const images = vi.fn(),
    text = vi.fn(),
    drawImage = vi.fn(),
    invalidate = vi.fn();
  const actions = {
    get: (id: string) => ui.hits.find((h) => h.id === id)?.action,
    has: (id: string) => ui.hits.some((h) => h.id === id),
  };
  const dragHandlers = new Map<string, (dx: number, dy: number) => void>();
  vi.stubGlobal("document", {});
  vi.stubGlobal("Image", images);
  const noop = () => {};
  const ctx = new Proxy(
    {
      drawImage,
      createLinearGradient: () => ({ addColorStop: () => {} }),
    },
    {
      get: (target, key) =>
        key in target ? target[key as keyof typeof target] : noop,
    },
  );
  const ui = new Proxy(
    {
      ctx,
      panels: [],
      hits: [],
      active: undefined,
      text,
      invalidate,
      measureWidth: (_font: string, text: string) => text.length * 7,
      drag: (
        id: string,
        _label: string,
        _rect: unknown,
        onDrag: (dx: number, dy: number) => void,
      ) => {
        dragHandlers.set(id, onDrag);
      },
      button: (id: string, _label: string, _r: unknown, fn: () => void) => {
        ui.hits.push({
          label: "",
          id,
          rect: { x: 0, y: 0, w: 1, h: 1 },
          action: fn,
        });
      },
    },
    {
      get: (target, key) =>
        key in target ? target[key as keyof typeof target] : noop,
    },
  ) as unknown as CanvasUI;
  const cosmetics = {
    presets: ["engineer"],
    selected: () => "engineer",
    change: options.change,
    select: noop,
    reducedMotion: () => reducedMotion,
    appearance: () => ({
      bodyType: "female" as const,
      hairStyle: "braids" as const,
    }),
    onRegisterRelease: (fn: () => void) => {
      releasePreview = fn;
    },
  };
  let holding = false;
  const sheet = createCharacterSheet(ui, {
    holdingItem: () => holding,
    cosmetics,
    icon: noop,
    equipment: noop,
  });
  const state: InventoryState = {
    revision: "0",
    items: [],
    containers: [],
    hotbar: [],
    carriedMassKg: 0,
    carryLimitKg: 32,
  };
  return {
    sheet,
    images,
    text,
    drawImage,
    invalidate,
    actions,
    dragHandlers,
    hold: (value: boolean) => {
      holding = value;
    },
    setReducedMotion: (next: boolean) => {
      reducedMotion = next;
    },
    release: () => releasePreview?.(),
    draw: () => {
      ui.hits = [];
      return sheet.draw(
        state,
        { x: 0, y: 0, w: 460, h: 540 },
        "Actual actor",
        false,
        undefined,
        { connected: true, location: "Deck" },
      );
    },
  };
}
describe("actual character sheet portrait loading", () => {
  it("never requests a preset proof image and waits for a personalized shaded frame", async () => {
    const h = harness();
    h.draw();
    expect(h.images).not.toHaveBeenCalled();
    expect(h.drawImage).not.toHaveBeenCalled();
    expect(h.text.mock.calls.some((c) => c[0] === "Loading character…")).toBe(
      true,
    );
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledOnce());
    h.draw();
    expect(h.drawImage).not.toHaveBeenCalled();
    fixture.presentation = "ready";
    h.draw();
    expect(h.drawImage).toHaveBeenCalledWith(
      fixture.canvas,
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
    expect(fixture.setAppearance).toHaveBeenLastCalledWith(
      "engineer",
      expect.objectContaining({
        bodyType: "female",
        hairStyle: "braids",
        equippedComponents: {},
      }),
    );
    expect(fixture.setAppearance.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      fixture.render.mock.invocationCallOrder.at(-1)!,
    );
    expect(fixture.render.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      h.drawImage.mock.invocationCallOrder.at(-1)!,
    );
    h.sheet.dispose();
    expect(fixture.dispose).toHaveBeenCalledOnce();
  });
  it("uses a neutral failure state instead of substituting engineering gear", async () => {
    const h = harness();
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledOnce());
    fixture.presentation = "error";
    h.draw();
    expect(h.images).not.toHaveBeenCalled();
    expect(h.drawImage).not.toHaveBeenCalled();
    expect(
      h.text.mock.calls.some((c) => c[0] === "Character preview unavailable"),
    ).toBe(true);
    h.sheet.dispose();
  });
  it("disposes preview on close and cleanly recreates it with preserved rotation on reopen", async () => {
    const h = harness();
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(1));
    fixture.presentation = "ready";
    h.draw();
    h.dragHandlers.get("character-rotate")?.(20, 0);
    const rotatedAngle = fixture.setRotation.mock.calls.at(-1)?.[0];
    expect(rotatedAngle).toBeCloseTo(-0.3 + 20 * 0.015, 6);

    h.release();
    expect(fixture.dispose).toHaveBeenCalledTimes(1);
    // Repeated release while closed is an idempotent no-op.
    h.release();
    expect(fixture.dispose).toHaveBeenCalledTimes(1);

    // Reopening recreates a fresh preview and restores the preserved rotation.
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(2));
    expect(fixture.setRotation).toHaveBeenLastCalledWith(rotatedAngle);
    h.draw();
    expect(h.drawImage).toHaveBeenCalledTimes(2);
    h.sheet.dispose();
    expect(fixture.dispose).toHaveBeenCalledTimes(2);
  });
  it("ignores stale async load completion and callbacks when closed in-flight, and reopens cleanly", async () => {
    let resolveReady!: () => void;
    fixture.readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const h = harness();

    // Close immediately while the dynamic module promise is still in flight.
    h.draw();
    h.release();
    await Promise.resolve();
    await Promise.resolve();
    expect(fixture.create).not.toHaveBeenCalled();

    // Reopen, let preview construct, then close while preview.ready is still pending.
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(1));
    const staleInvalidate = fixture.lastOnInvalidate;
    h.invalidate.mockClear();

    h.release();
    expect(fixture.dispose).toHaveBeenCalledTimes(1);

    // Stale ready settlement and stale onInvalidate must not wake UI.
    resolveReady();
    await Promise.resolve();
    await Promise.resolve();
    staleInvalidate?.();
    expect(h.invalidate).not.toHaveBeenCalled();

    // Closing synchronously during createCharacterPreview disposes the newly created instance.
    fixture.onCreate = () => h.release();
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(2));
    expect(fixture.dispose).toHaveBeenCalledTimes(2);

    // Next normal reopen succeeds cleanly.
    fixture.onCreate = undefined;
    fixture.readyPromise = Promise.resolve();
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(3));
    h.sheet.dispose();
    expect(fixture.dispose).toHaveBeenCalledTimes(3);
  });
  it("gates idle redraws to a single 30 Hz timer and cancels it on close or reduced motion", async () => {
    vi.useFakeTimers();
    const h = harness();
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(1));

    fixture.presentation = "ready";
    fixture.needsRender = false;
    fixture.nextRenderDelayMs = 34;
    h.invalidate.mockClear();

    // Multiple draws while ready must NOT synchronously call ui.invalidate()
    // and must schedule at most one outstanding 30 Hz timer.
    h.draw();
    h.draw();
    h.draw();
    expect(h.invalidate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(33);
    expect(h.invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(h.invalidate).toHaveBeenCalledTimes(1);

    h.hold(true);
    const renders = fixture.render.mock.calls.length;
    for (let i = 0; i < 60; i++) h.draw();
    expect(fixture.render).toHaveBeenCalledTimes(renders);
    h.hold(false);
    // Schedule another idle timer, then close -> timer must be cancelled.
    h.invalidate.mockClear();
    h.draw();
    h.release();
    vi.advanceTimersByTime(100);
    expect(h.invalidate).not.toHaveBeenCalled();

    // Reopen with reduced motion enabled -> no idle timer scheduled once settled.
    h.setReducedMotion(true);
    h.draw();
    await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(2));
    h.invalidate.mockClear();
    h.draw();
    vi.advanceTimersByTime(200);
    expect(h.invalidate).not.toHaveBeenCalled();

    h.sheet.dispose();
  });
});

it("keeps the sheet usable and can retry when the first GPU frame throws", async () => {
  const h = harness();
  h.draw();
  expect(h.actions.has("character-turn-left")).toBe(false);
  await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledOnce());
  fixture.render.mockImplementationOnce(() => {
    throw new Error("context lost");
  });
  h.draw();
  expect(h.actions.has("character-page-1")).toBe(true);
  expect(h.dragHandlers.has("character-rotate")).toBe(false);
  expect(fixture.dispose).toHaveBeenCalledOnce();
  h.actions.get("character-retry")!();
  await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(2));
  fixture.presentation = "ready";
  h.draw();
  expect(h.dragHandlers.has("character-rotate")).toBe(true);
  expect(h.drawImage).toHaveBeenCalledOnce();
  h.sheet.dispose();
});
it("times out a stalled portrait without retaining a timer for a closed sheet", async () => {
  vi.useFakeTimers();
  const h = harness();
  h.draw();
  await vi.waitFor(() => expect(fixture.create).toHaveBeenCalledOnce());
  vi.advanceTimersByTime(30000);
  expect(fixture.dispose).toHaveBeenCalledOnce();
  h.draw();
  expect(h.actions.has("character-retry")).toBe(true);
  h.actions.get("character-retry")!();
  h.draw();
  h.sheet.dispose();
  h.invalidate.mockClear();
  vi.advanceTimersByTime(30000);
  expect(h.invalidate).not.toHaveBeenCalled();
});

it("shows paint only for editable portraits and reuses the worn rig while rotating", async () => {
  const readOnly = harness();
  readOnly.draw();
  expect(readOnly.actions.has("character-page-2")).toBe(false);
  readOnly.sheet.dispose();
  const change = vi.fn();
  const h = harness({ change });
  h.draw();
  await vi.waitFor(() => expect(fixture.create).toHaveBeenCalled());
  fixture.presentation = "ready";
  h.actions.get("character-page-2")!();
  h.draw();
  h.actions.get("character-paint-trim")!();
  h.draw();
  h.actions.get("character-paint-swatch-0")!();
  expect(change).toHaveBeenCalledWith({ trim: "#edf5ff" });
  expect(h.actions.has("equip-slot-back")).toBe(false);
  h.actions.get("character-turn-left")!();
  expect(fixture.setRotation).toHaveBeenCalled();
  h.sheet.dispose();
});

it("folds the equipment slots into two columns only where one leaves them small", () => {
  const tall = paperDoll({ w: 588, h: 560 });
  expect(tall).toMatchObject({ columns: 1, slot: 86 });
  const short = paperDoll({ w: 618, h: 264 });
  expect(short.columns).toBe(2);
  expect(short.slot).toBeGreaterThan(60);
  // The portrait keeps a readable width between them.
  expect(618 - short.side * 2).toBeGreaterThan(200);
  expect(paperDoll({ w: 352, h: 420 }).columns).toBe(1);
});
