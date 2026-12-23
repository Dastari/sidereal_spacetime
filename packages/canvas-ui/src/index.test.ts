import { contextHudRects } from "./action-bar";
import { afterEach, describe, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { RenderBackendSnapshot } from "@sidereal/render/render-backend";
import { CanvasUI } from "./toolkit";
import { createGameUI, type GameUIActions, type GameUIState } from "./index";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeState(overrides: Partial<GameUIState> = {}): GameUIState {
  return {
    zones: ["Bridge", "Deck 1"],
    accountKind: "oidc",
    account: { name: "Dastari", note: "Saved.", transfer: false },
    vesselServices: [{ id: "ship-systems", label: "Ship systems" }],
    sharedEntry: {
      admitted: false,
      ready: true,
      canJoin: true,
      pending: false,
      contactCount: 0,
      message: "Ready to enter shared system.",
      reviewRequired: false,
    },
    characterAppearance: { outfit: "pilot" },
    combat: {
      enabled: false,
      active: false,
      weaponName: "Pulse Carbine",
      energy: 40,
      capacity: 100,
      shotCost: 10,
      lastHit: {
        shotSequence: 7n,
        damage: 12,
        kind: "object",
        label: "Crate",
        targetState: "damaged",
        targetHp: 38,
        targetMaxHp: 50,
      },
    },
    vitals: {
      health: 100,
      maxHealth: 100,
      state: "alive",
      downedUntilMicros: 0n,
      hitSequence: 2n,
      lastHitDamage: 0,
    },
    inventory: {
      revision: "11",
      items: [
        {
          id: "item-1",
          definitionId: "scanner",
          containerId: "pockets",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
        },
      ],
      containers: [
        {
          id: "pockets",
          parentItemId: "",
          kind: "grid",
          name: "Pockets",
          width: 4,
          height: 2,
          maxMassKg: 10,
          capacityLitres: 0,
          amountLitres: 0,
          liquidType: "",
          carried: true,
        },
      ],
      hotbar: [{ slot: 0, itemId: "item-1" }],
      carriedMassKg: 1.5,
      carryLimitKg: 32,
    },
    objectDetails: {
      placementId: "obj-1",
      name: "Airlock Console",
      category: "Controls",
      stats: [{ label: "Power", value: "Online" }],
      distance: 1.2,
      reachable: true,
      status: "Ready",
      actions: [{ id: "cycle", label: "Cycle airlock", enabled: true }],
    },
    status: "ready",
    error: "Docking clamp jammed",
    modelStatus: "Loaded",
    hasActor: true,
    connected: true,
    actorName: "Captain",
    shipName: "Wren",
    seated: false,
    interior: true,
    speed: 12.5,
    heading: 90,
    mass: 18500,
    thrust: 42000,
    x: 100,
    y: -40,
    revision: "5",
    receipts: 3,
    pending: false,
    vistaId: "default",
    reducedMotion: false,
    reducedFlash: false,
    destinations: [
      { id: "dest-1", name: "Ceres Station", kind: "station", x: 1000, y: 200 },
    ],
    ...overrides,
  };
}

function makeActions(overrides: Partial<GameUIActions> = {}): GameUIActions {
  return {
    view: vi.fn(),
    objectTip: () => ({
      name: "Helm",
      brief: true,
      rows: [
        { id: "helm", label: "Take the helm", key: "E", allowed: true },
      ],
    }),
    objectAction: vi.fn(),
    enter: vi.fn(),
    rename: vi.fn(),
    vista: vi.fn(),
    motion: vi.fn(),
    flash: vi.fn(),
    camera: vi.fn(),
    focusDestination: vi.fn(),
    crew: vi.fn(),
    dismiss: vi.fn(),
    retry: vi.fn(),
    combat: vi.fn(),
    cruise: vi.fn(),
    openService: vi.fn(),
    closeService: vi.fn(() => false),
    signOut: vi.fn(),
    sharedEntry: {
      join: vi.fn(),
      review: vi.fn(),
    },
    objectDetails: {
      action: vi.fn(),
      close: vi.fn(),
    },
    inventory: {
      claimKit: vi.fn(),
      moveItem: vi.fn(),
      equipItem: vi.fn(),
      assignHotbar: vi.fn(),
      activateHotbar: vi.fn(),
    },
    ...overrides,
  };
}

function createGameUIFixture(
  initialState: GameUIState = makeState(),
  initialActions: GameUIActions = makeActions(),
) {
  const canvasHandlers = new Map<string, Function>();
  const windowHandlers = new Map<string, Function>();
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: (name: string, fn: Function) => {
      if (name !== "pointermove") windowHandlers.set(name, fn);
    },
    removeEventListener() {},
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("document", {
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
      decoding = "";
      src = "";
    },
  );
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (target, key) => Reflect.get(target, key) ?? noop,
      set: (target, key, value) => Reflect.set(target, key, value),
    },
  );
  const engine = new NullEngine();
  vi.spyOn(engine, "createCanvas").mockReturnValue({
    width: 1280,
    height: 720,
    getContext: () => ctx,
    remove() {},
  } as never);
  const textureUpdateSpy = vi.spyOn(DynamicTexture.prototype, "update");
  const scene = new Scene(engine);
  const camera = new FreeCamera("ui-cam", new Vector3(0, 2, -8), scene);
  camera.setTarget(Vector3.Zero());

  const canvas = {
    clientWidth: 1280,
    clientHeight: 720,
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => true,
    releasePointerCapture() {},
    setAttribute() {},
    addEventListener: (name: string, fn: Function) =>
      canvasHandlers.set(name, fn),
    removeEventListener() {},
  } as unknown as HTMLCanvasElement;

  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);

  const game = createGameUI(canvas, scene, initialState, initialActions, [
    { id: "default", name: "Default" },
  ]);

  const renderFrame = (advanceMs = 40) => {
    now += advanceMs;
    scene.render();
  };

  const emitPointer = (name: string, x: number, y: number, button = 0) =>
    canvasHandlers.get(name)?.({
      clientX: x,
      clientY: y,
      button,
      shiftKey: false,
      pointerId: 1,
      pointerType: "mouse",
      preventDefault() {},
      stopImmediatePropagation() {},
    });

  const emitKey = (key: string, code: string, ctrlKey = false) =>
    windowHandlers.get("keydown")?.({
      key,
      code,
      repeat: false,
      shiftKey: false,
      ctrlKey,
      metaKey: false,
      altKey: false,
      target: canvas,
      preventDefault() {},
      stopImmediatePropagation() {},
    });

  return {
    game,
    textureUpdateSpy,
    renderFrame,
    emitPointer,
    emitKey,
    dispose() {
      game.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}

describe("medkit in use", () => {
  test("Escape or its button stops the use before it opens the menu", () => {
    const cancelMedkit = vi.fn();
    const inventory = (medkit?: object) =>
      ({
        items: [],
        containers: [],
        hotbar: [],
        revision: "1",
        carriedMassKg: 0,
        carryLimitKg: 1,
        medkit,
      }) as never;
    const using = {
      use: { itemId: "kit", startedAt: 1000, finishAt: 3000 },
    };
    const actions = () => makeActions({ cancelMedkit });
    const f = createGameUIFixture(
      makeState({ objectDetails: undefined, inventory: inventory(using) }),
      actions(),
    );
    f.renderFrame();
    f.emitKey("Escape", "Escape");
    expect(cancelMedkit).toHaveBeenCalledTimes(1);
    const { weapon } = contextHudRects(1280, 720, true);
    const at = [weapon.x + weapon.w - 40, weapon.y + 28] as const;
    f.emitPointer("pointerdown", ...at);
    f.emitPointer("pointerup", ...at);
    expect(cancelMedkit).toHaveBeenCalledTimes(2);
    f.game.update(
      makeState({ objectDetails: undefined, inventory: inventory() }),
      actions(),
    );
    f.renderFrame();
    f.emitKey("Escape", "Escape");
    expect(cancelMedkit).toHaveBeenCalledTimes(2);
    f.dispose();
  });
});

describe("createGameUI unchanged-state invalidation skip & callback freshness", () => {
  test("unchanged updates with fresh objects, arrays, and callbacks cause 0 repaints and 0 GPU texture uploads", () => {
    const f = createGameUIFixture();

    // Initial render paints once and uploads once.
    f.renderFrame();
    expect(f.game.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 0,
      textureUploads: 1,
    });
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(1);

    // Send 15 structurally identical updates with freshly allocated wrappers & callbacks.
    for (let i = 0; i < 15; i++) {
      f.game.update(makeState(), makeActions());
      f.renderFrame(40);
    }

    expect(f.game.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 15,
      textureUploads: 1,
    });
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(1);

    f.dispose();
  });

  test("clicking and pressing shortcuts after skipped unchanged updates invokes the LATEST callback closures (zero stale closures)", () => {
    const actionsV1 = makeActions();
    const actionsV2 = makeActions();
    const actionsV3 = makeActions();
    const actionsV4 = makeActions();
    // Keep objectDetails omitted so the right-hand sharedEntry panel is unobstructed.
    const hudState = () => makeState({ objectDetails: undefined });
    const f = createGameUIFixture(hudState(), actionsV1);

    // Paint once with actionsV1.
    f.renderFrame();
    expect(f.game.paintMetrics().repaints).toBe(1);
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(1);

    // Swap to actionsV2 with identical visible state -> 0 repaints, 0 uploads.
    f.game.update(hudState(), actionsV2);
    f.renderFrame(40);
    expect(f.game.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 1,
      textureUploads: 1,
    });
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(1);

    // Trigger hotbar shortcut Digit1 -> must invoke actionsV2, never actionsV1!
    f.emitKey("1", "Digit1");
    expect(actionsV1.inventory!.activateHotbar).not.toHaveBeenCalled();
    expect(actionsV2.inventory!.activateHotbar).toHaveBeenCalledExactlyOnceWith(
      0,
    );

    // Click the tooltip of the helm (bottom-right of 1280x720 canvas: x=1080..1264, y=657..696).
    f.emitPointer("pointerdown", 1150, 675);
    f.emitPointer("pointerup", 1150, 675);
    expect(actionsV1.objectAction).not.toHaveBeenCalled();
    expect(actionsV2.objectAction).toHaveBeenCalledTimes(1);

    // Let pointerup repaint settle, then swap to actionsV3 with identical visible state -> skipped!
    f.renderFrame(40);
    const repaintsBeforeV3 = f.game.paintMetrics().repaints;
    f.game.update(hudState(), actionsV3);
    f.renderFrame(40);
    expect(f.game.paintMetrics().repaints).toBe(repaintsBeforeV3);
    expect(f.game.paintMetrics().skippedUnchanged).toBe(2);

    // Click the tooltip again -> must invoke actionsV3, never V1 or V2!
    f.emitPointer("pointerdown", 1150, 675);
    f.emitPointer("pointerup", 1150, 675);
    expect(actionsV1.objectAction).not.toHaveBeenCalled();
    expect(actionsV2.objectAction).toHaveBeenCalledTimes(1);
    expect(actionsV3.objectAction).toHaveBeenCalledTimes(1);

    // Click the error-notice dismiss button (notice rect x=18, y=155, w=500, h=98; button at x=478..506, y=167..193).
    f.renderFrame(40);
    f.emitPointer("pointerdown", 492, 180);
    f.emitPointer("pointerup", 492, 180);
    expect(actionsV1.dismiss).not.toHaveBeenCalled();
    expect(actionsV2.dismiss).not.toHaveBeenCalled();
    expect(actionsV3.dismiss).toHaveBeenCalledTimes(1);

    // Open navigation panel (KeyN) -> paints sharedEntry panel, then swap actions to V4 with 0 repaints and click Join.
    f.emitKey("n", "KeyN");
    f.renderFrame(40);
    const repaintsBeforeV4 = f.game.paintMetrics().repaints;
    f.game.update(hudState(), actionsV4);
    f.renderFrame(40);
    expect(f.game.paintMetrics().repaints).toBe(repaintsBeforeV4);

    // Join is the last row of the shared entry panel, top right.
    f.emitPointer("pointerdown", 1100, 270);
    f.emitPointer("pointerup", 1100, 270);
    expect(actionsV3.sharedEntry!.join).not.toHaveBeenCalled();
    expect(actionsV4.sharedEntry!.join).toHaveBeenCalledTimes(1);

    f.dispose();
  });

  test("changing ANY visible field, bigint sequence, optional action presence, or external pull snapshot immediately triggers repaint", () => {
    let currentBackend: RenderBackendSnapshot = {
      requested: "auto",
      active: "webgl",
      reloadRequired: false,
    };
    let activeService:
      | {
          draw: ReturnType<typeof vi.fn>;
          scroll: () => boolean;
          close: () => boolean;
        }
      | undefined;

    const actions = makeActions({
      readRenderBackend: () => ({ ...currentBackend }),
      renderBackend: vi.fn(),
      applyRenderBackend: vi.fn(),
      readService: () => activeService as never,
    });

    const f = createGameUIFixture(makeState(), actions);
    f.renderFrame();
    let expectedRepaints = 1;
    expect(f.game.paintMetrics().repaints).toBe(expectedRepaints);

    const expectRepaintOn = (
      next: GameUIState,
      nextActions?: GameUIActions,
    ) => {
      f.game.update(next, nextActions);
      f.renderFrame(40);
      expectedRepaints++;
      expect(f.game.paintMetrics().repaints).toBe(expectedRepaints);
      expect(f.textureUpdateSpy).toHaveBeenCalledTimes(expectedRepaints);
    };

    // 1. HUD speed telemetry change
    expectRepaintOn(makeState({ speed: 15.2 }));
    // 2. Ship name / status change
    expectRepaintOn(makeState({ speed: 15.2, shipName: "Kestrel" }));
    // 3. Combat bigint shotSequence change
    expectRepaintOn(
      makeState({
        speed: 15.2,
        shipName: "Kestrel",
        combat: {
          ...makeState().combat!,
          lastHit: { ...makeState().combat!.lastHit!, shotSequence: 8n },
        },
      }),
    );
    // 4. Vitals health change
    expectRepaintOn(
      makeState({
        speed: 15.2,
        shipName: "Kestrel",
        combat: {
          ...makeState().combat!,
          lastHit: { ...makeState().combat!.lastHit!, shotSequence: 8n },
        },
        vitals: { ...makeState().vitals!, health: 75 },
      }),
    );
    // 5. Inventory item position change
    const withMovedItem = makeState({
      speed: 15.2,
      shipName: "Kestrel",
      combat: {
        ...makeState().combat!,
        lastHit: { ...makeState().combat!.lastHit!, shotSequence: 8n },
      },
      vitals: { ...makeState().vitals!, health: 75 },
    });
    withMovedItem.inventory!.items[0].x = 2;
    expectRepaintOn(withMovedItem);

    // 6. Optional action removed (changes button disabled state -> must repaint!)
    expectRepaintOn(
      structuredClone(withMovedItem),
      makeActions({
        readRenderBackend: () => ({ ...currentBackend }),
        renderBackend: vi.fn(),
        applyRenderBackend: vi.fn(),
        readService: () => activeService as never,
        openService: undefined,
      }),
    );

    // 7. External service panel opened (readService() changed even with identical uiState!)
    activeService = {
      draw: vi.fn(),
      scroll: () => false,
      close: () => false,
    };
    expectRepaintOn(structuredClone(withMovedItem));
    expect(activeService.draw).toHaveBeenCalledTimes(1);

    // 8. External service panel closed
    activeService = undefined;
    expectRepaintOn(structuredClone(withMovedItem));

    // 9. Open Menu (first Escape closes objectDetails, second Escape opens Menu) -> Graphics tab -> external readRenderBackend() change triggers repaint!
    f.emitKey("Escape", "Escape");
    f.renderFrame(40);
    f.emitKey("Escape", "Escape");
    f.renderFrame(40);
    expectedRepaints = f.game.paintMetrics().repaints;

    const button = vi.spyOn(CanvasUI.prototype, "button");
    f.game.invalidate();
    f.renderFrame(40);
    const tab = (button.mock.contexts[0] as CanvasUI).hits.find(
      (hit) => hit.id === "tab-Graphics",
    )!.rect;
    button.mockRestore();
    f.emitPointer("pointerdown", tab.x + 20, tab.y + 10);
    f.emitPointer("pointerup", tab.x + 20, tab.y + 10);
    f.renderFrame(40);
    // The page measures itself before its scrollbars settle, then stays still.
    for (let i = 0; i < 8; i++) f.renderFrame(40);
    expectedRepaints = f.game.paintMetrics().repaints;

    // Unchanged update on Graphics tab skips repaint!
    f.game.update(structuredClone(withMovedItem));
    f.renderFrame(40);
    expect(f.game.paintMetrics().repaints).toBe(expectedRepaints);

    // Changing readRenderBackend() while on Graphics tab immediately repaints!
    currentBackend = {
      ...currentBackend,
      requested: "webgpu",
      reloadRequired: true,
    };
    expectRepaintOn(structuredClone(withMovedItem));

    f.dispose();
  });

  test("pointer hover and click remain immediately responsive after a streak of skipped updates", () => {
    const actionsV1 = makeActions();
    const actionsV2 = makeActions();
    const f = createGameUIFixture(
      makeState({ objectDetails: undefined }),
      actionsV1,
    );
    f.renderFrame();
    expect(f.game.paintMetrics().repaints).toBe(1);

    // 10 unchanged updates with new actions -> 0 repaints.
    for (let i = 0; i < 10; i++) {
      f.game.update(makeState({ objectDetails: undefined }), actionsV2);
      f.renderFrame(40);
    }
    expect(f.game.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 10,
      textureUploads: 1,
    });

    // Hovering over the tooltip repaints immediately on the next frame.
    f.emitPointer("pointermove", 1150, 675);
    f.renderFrame(40);
    expect(f.game.paintMetrics().repaints).toBe(2);
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(2);

    // Clicking invokes actionsV2 (never actionsV1) and repaints immediately.
    f.emitPointer("pointerdown", 1150, 675);
    f.emitPointer("pointerup", 1150, 675);
    expect(actionsV1.objectAction).not.toHaveBeenCalled();
    expect(actionsV2.objectAction).toHaveBeenCalledTimes(1);
    f.renderFrame(40);
    expect(f.game.paintMetrics().repaints).toBe(3);

    f.dispose();
  });
});

test("only EVA draws approach cues and only visible motion keeps the HUD repainting", () => {
  const eva = {
    label: "EVA",
    help: "",
    maglock: false,
    stranded: false,
    beacon: false,
  };
  const hatchGuidance = vi.fn(() => [
    { x: 360, y: 300, dx: 0, dy: 34, status: "Locked" },
  ]);
  const actions = makeActions({ hatchGuidance });
  const outside = makeState({ interior: false, eva });
  const f = createGameUIFixture(makeState({ interior: false }), actions);
  try {
    f.renderFrame();
    expect(hatchGuidance).not.toHaveBeenCalled();
    f.game.update(outside, actions);
    f.renderFrame();
    expect(hatchGuidance).toHaveBeenCalled();
    const repaints = () => f.game.paintMetrics().repaints;
    const active = repaints();
    f.renderFrame();
    expect(repaints()).toBe(active + 1);
    f.game.update({ ...outside, reducedMotion: true }, actions);
    f.renderFrame();
    const steady = repaints();
    f.renderFrame();
    expect(repaints()).toBe(steady);
    hatchGuidance.mockClear();
    for (const state of [
      { ...outside, seated: true },
      { ...outside, interior: true },
      makeState(),
    ]) {
      f.game.update(state, actions);
      f.renderFrame();
      expect(hatchGuidance).not.toHaveBeenCalled();
    }
    const aboard = repaints();
    f.renderFrame();
    expect(repaints()).toBe(aboard);
  } finally {
    f.dispose();
  }
});

test("inventory and character sheet permit walking but retain action capture and keyboard focus", () => {
  const f = createGameUIFixture();
  try {
    f.renderFrame();
    for (const code of ["KeyI", "KeyU"]) {
      f.emitKey(code.slice(-1), code);
      f.renderFrame();
      expect(f.game.blocked()).toBe(true);
      expect(f.game.movementBlocked()).toBe(false);
    }
    f.emitKey("F6", "F6");
    f.renderFrame();
    expect(f.game.movementBlocked()).toBe(true);
  } finally {
    f.dispose();
  }
});

test("right-click actions only invoke a still-available action on the same object", () => {
  const actions = makeActions();
  const state = makeState({ objectMenuAt: { x: 450, y: 200 }, pending: false });
  const f = createGameUIFixture(state, actions);
  const click = () => {
    f.emitPointer("pointerdown", 500, 218);
    f.emitPointer("pointerup", 500, 218);
  };
  try {
    f.renderFrame();
    f.game.update({ ...state, pending: true }, actions);
    click();
    expect(actions.objectDetails!.action).not.toHaveBeenCalled();
    f.game.update(state, actions);
    f.renderFrame(40);
    click();
    expect(actions.objectDetails!.action).toHaveBeenCalledWith("cycle");
  } finally {
    f.dispose();
  }
});
test("helm number keys select installed weapon groups without activating inventory slots", () => {
  const selectShipWeapon = vi.fn();
  const actions = makeActions({ selectShipWeapon });
  const shipHud: NonNullable<GameUIState["shipHud"]> = {
    flight: "Powered",
    cruiseAvailable: true,
    cruiseActive: false,
    weapons: { selected: "guns", guns: { count: 1 }, missiles: { count: 1 } },
  };
  const state = makeState({
    interior: false,
    seated: true,
    objectDetails: undefined,
    shipHud,
  });
  const f = createGameUIFixture(state, actions);
  try {
    f.renderFrame();
    f.emitKey("1", "Digit1");
    f.emitKey("2", "Digit2");
    expect(selectShipWeapon.mock.calls).toEqual([["guns"], ["missiles"]]);
    expect(actions.inventory!.activateHotbar).not.toHaveBeenCalled();
    f.game.update(
      {
        ...state,
        shipHud: {
          ...shipHud,
          weapons: { ...shipHud.weapons!, missiles: { count: 0 } },
        },
      },
      actions,
    );
    f.renderFrame(40);
    f.emitKey("2", "Digit2");
    f.emitKey("i", "KeyI");
    f.renderFrame(40);
    f.emitKey("1", "Digit1");
    f.emitKey("i", "KeyI");
    f.game.update({ ...state, seated: false }, actions);
    f.renderFrame(40);
    f.emitKey("1", "Digit1");
    expect(selectShipWeapon).toHaveBeenCalledTimes(2);
  } finally {
    f.dispose();
  }
});
test("live helm aim changes repaint immediately without redrawing for every turret sample", () => {
  let aim: ReturnType<NonNullable<GameUIActions["readHelmAim"]>> = "Tracking";
  const state = makeState({
    interior: false,
    seated: true,
    objectDetails: undefined,
    shipHud: {
      flight: "Powered",
      cruiseAvailable: true,
      cruiseActive: false,
      weapons: { selected: "guns", guns: { count: 1 }, missiles: { count: 0 } },
    },
  });
  const f = createGameUIFixture(state, makeActions({ readHelmAim: () => aim }));
  try {
    f.renderFrame();
    f.renderFrame();
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(1);
    aim = "In arc";
    f.renderFrame(10);
    f.renderFrame(10);
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(2);
    aim = "Out of arc";
    f.renderFrame(10);
    expect(f.textureUpdateSpy).toHaveBeenCalledTimes(3);
  } finally {
    f.dispose();
  }
});

test("helm reload and station purchase respect focus, the displayed quote and seat changes", () => {
  const rearmShip = vi.fn();
  const actions = makeActions({ rearmShip });
  const offer = {
    shipId: "wren",
    bank: "missiles" as const,
    left: 0,
    spares: 3,
    price: 400,
    stationId: "depot",
    stationName: "Berth depot",
    credits: 500n,
    unlimited: false,
    canTest: true,
  };
  const shipHud: NonNullable<GameUIState["shipHud"]> = {
    flight: "Powered",
    cruiseAvailable: true,
    cruiseActive: false,
    weapons: {
      selected: "missiles",
      guns: { count: 2 },
      missiles: { count: 1 },
    },
    rearm: offer,
  };
  const state = makeState({
    interior: false,
    seated: true,
    objectDetails: undefined,
    shipHud,
  });
  const f = createGameUIFixture(state, actions);
  const buttons = vi.spyOn(CanvasUI.prototype, "button");
  const click = (prefix: string, event?: string) => {
    const ui = buttons.mock.contexts[0] as CanvasUI;
    const r = ui.hits.find((hit) => hit.id.startsWith(prefix))!.rect;
    for (const type of event ? [event] : ["pointerdown", "pointerup"])
      f.emitPointer(type, r.x + r.w / 2, r.y + r.h / 2);
  };
  try {
    f.renderFrame();
    f.emitKey("r", "KeyR", true);
    expect(rearmShip).not.toHaveBeenCalled();
    f.emitKey("r", "KeyR");
    expect(rearmShip).toHaveBeenCalledExactlyOnceWith({
      source: "cargo",
      shipId: "wren",
      bank: "missiles",
      stationId: "",
      expectedPrice: 0,
    });
    expect(
      buttons.mock.calls.some(([id]) => id.startsWith("ship-refill:")),
    ).toBe(false);
    f.emitKey("Escape", "Escape");
    f.renderFrame();
    click("tab-Vessel");
    f.renderFrame();
    f.emitKey("r", "KeyR");
    expect(rearmShip).toHaveBeenCalledTimes(1);
    click("ship-refill:", "pointerdown");
    expect(f.game.pointerBlocked()).toBe(true);
    f.game.update({
      ...state,
      shipHud: { ...shipHud, rearm: { ...offer, price: 450 } },
    });
    f.renderFrame();
    click("ship-refill:", "pointerup");
    expect(rearmShip).toHaveBeenCalledTimes(1);
    click("ship-refill:");
    expect(rearmShip).toHaveBeenLastCalledWith({
      source: "station",
      shipId: "wren",
      bank: "missiles",
      stationId: "depot",
      expectedPrice: 450,
    });
    click("ship-ammo-test:");
    expect(rearmShip).toHaveBeenLastCalledWith({
      source: "test",
      shipId: "wren",
      enabled: true,
    });
    f.emitKey("Escape", "Escape");
    f.renderFrame();
    f.emitKey("i", "KeyI");
    f.renderFrame();
    f.emitKey("r", "KeyR");
    f.emitKey("i", "KeyI");
    f.renderFrame();
    f.game.update({ ...state, seated: false });
    f.emitKey("r", "KeyR");
    expect(rearmShip).toHaveBeenCalledTimes(3);
  } finally {
    f.dispose();
  }
});

test("firing group keys select populated groups and L locks the highlighted contact", () => {
  const selectGroup = vi.fn(),
    warhead = vi.fn(),
    lock = vi.fn();
  const state = makeState({
    interior: false,
    seated: true,
    objectDetails: undefined,
    shipHud: {
      flight: "Powered",
      cruiseAvailable: true,
      cruiseActive: false,
      weapons: {
        selected: "missiles",
        guns: { count: 0 },
        missiles: { count: 1 },
      },
      rearm: {
        shipId: "marauder",
        bank: "missiles",
        left: 1,
        spares: 8,
        price: 0,
        stationId: "",
        stationName: "",
        credits: 0n,
        unlimited: false,
        canTest: false,
      },
      fire: {
        number: 6,
        groups: Array.from({ length: 6 }, (_, i) => ({
          number: i + 1,
          guns: 0,
          missiles: i === 5 ? 1 : 0,
        })),
        active: { count: 1 },
        missile: { variant: "seeker" },
      },
    },
  });
  const f = createGameUIFixture(
    state,
    makeActions({
      selectGroup,
      lock,
      warhead,
      readOverlay: () => ({
        origin: { x: 0.5, y: 0.5 },
        pointer: { x: 0.45, y: 0.7 },
        distance: 8,
        range: 400,
        effective: 360,
        arc: 30,
        inside: true,
        damage: 1,
        inner: [],
        outer: [],
        edges: [],
        contacts: [
          { x: 0.7, y: 0.3, id: "far", name: "Scout", distance: 12 },
          { x: 0.45, y: 0.68, id: "hit", name: "Wren", distance: 50 },
        ],
      }),
    }),
  );
  try {
    f.renderFrame();
    f.emitKey("3", "Digit3");
    f.emitKey("6", "Digit6");
    f.emitKey("l", "KeyL");
    expect(selectGroup).toHaveBeenCalledExactlyOnceWith(6);
    // A click on the active sixth slot sends the identical toggle as Digit6.
    f.emitPointer("pointerdown", 728, 673);
    f.emitPointer("pointerup", 728, 673);
    expect(selectGroup.mock.calls).toEqual([[6], [6]]);
    // Payload changes do not release an acquired guidance lock.
    for (const x of [482, 640, 798]) {
      f.emitPointer("pointerdown", x, 596);
      f.emitPointer("pointerup", x, 596);
      f.renderFrame();
    }
    expect(warhead.mock.calls).toEqual([["he"], ["emp"], ["cluster"]]);
    expect(lock).toHaveBeenCalledExactlyOnceWith("hit");
  } finally {
    f.dispose();
  }
});

test("F toggles diplomacy, blocks helm input and releases focus on Escape or loss of state", () => {
  const state = makeState({
    interior: false,
    seated: true,
    factions: {
      rows: [
        {
          id: "f",
          name: "Federation",
          theirs: 0,
          yours: 1,
          theirWar: false,
          yourWar: false,
        },
      ],
    },
  });
  const f = createGameUIFixture(state);
  try {
    f.renderFrame();
    f.emitKey("f", "KeyF", true);
    f.renderFrame();
    expect(f.game.movementBlocked()).toBe(false);
    f.emitKey("f", "KeyF");
    f.renderFrame();
    expect(f.game.movementBlocked()).toBe(true);
    expect(f.game.pointerBlocked()).toBe(true);
    f.emitKey("Escape", "Escape");
    f.renderFrame();
    expect(f.game.movementBlocked()).toBe(false);
    f.emitKey("f", "KeyF");
    f.renderFrame();
    expect(f.game.blocked()).toBe(true);
    f.game.update({ ...state, factions: undefined });
    f.renderFrame();
    expect(f.game.blocked()).toBe(false);
  } finally {
    f.dispose();
  }
});

test("K and the Level button open Skills, which holds input until it closes", () => {
  const progress = {
    characterId: "me",
    experience: 0,
    skills: {},
    owned: [],
    dayBonusLeft: 1000,
  };
  const state = makeState({ interior: true, progress });
  const f = createGameUIFixture(state);
  const press = (key: string, code: string) => {
    f.emitKey(key, code);
    f.renderFrame();
  };
  try {
    f.renderFrame();
    press("k", "KeyK");
    expect(f.game.movementBlocked()).toBe(true);
    press("f", "KeyF");
    expect(f.game.blocked()).toBe(true);
    press("Escape", "Escape");
    expect(f.game.movementBlocked()).toBe(false);
    press("k", "KeyK");
    press("k", "KeyK");
    expect(f.game.blocked()).toBe(false);
    // Losing the character closes it, and an older server never opens it.
    press("k", "KeyK");
    f.game.update({ ...state, progress: undefined });
    f.renderFrame();
    expect(f.game.blocked()).toBe(false);
    press("k", "KeyK");
    expect(f.game.blocked()).toBe(false);
  } finally {
    f.dispose();
  }
});

test("F4 owns focus, blocks gameplay and closes on Escape, toggle or disconnect", () => {
  const state = makeState({
    networkTelemetry: () => ({
      id: 1,
      source: "ship",
      slotMs: 50,
      gaps: 0,
      stalls: 0,
      regressions: 0,
      pending: 0,
      accepted: 0,
      rejected: 0,
    }),
  });
  const f = createGameUIFixture(state);
  try {
    f.renderFrame();
    for (const key of ["Escape", "F4", "disconnect"]) {
      f.emitKey("F4", "F4");
      f.renderFrame(40);
      expect(f.game.pointerBlocked()).toBe(true);
      expect(f.game.movementBlocked()).toBe(true);
      f.emitKey("i", "KeyI");
      if (key === "disconnect") f.game.update({ ...state, connected: false });
      else f.emitKey(key, key);
      f.renderFrame(40);
      expect(f.game.blocked()).toBe(false);
    }
  } finally {
    f.dispose();
  }
});

test("equipment service windows keep walking separate from action capture and explicit keyboard focus", () => {
  const service = { draw: vi.fn(), scroll: () => false, allowWalking: true };
  const f = createGameUIFixture(
    makeState(),
    makeActions({ readService: () => service }),
  );
  try {
    f.renderFrame();
    expect(f.game.blocked()).toBe(true);
    expect(f.game.movementBlocked()).toBe(false);
    f.emitKey("F6", "F6");
    expect(f.game.movementBlocked()).toBe(true);
    f.emitKey("F6", "F6");
    service.allowWalking = false;
    expect(f.game.movementBlocked()).toBe(true);
  } finally {
    f.dispose();
  }
});

test("a selected contact is framed where the camera draws it and repaints as it moves", () => {
  let frame = { x: 0.5, y: 0.5, size: 0.1 };
  const targetFrames = vi.fn(() => [frame]);
  const f = createGameUIFixture(
    makeState({
      interior: false,
      objectDetails: {
        placementId: "space:ship:sentinel",
        name: "Sentinel",
        category: "Defense station",
        stats: [],
        actions: [],
        relativePosition: { x: 0, y: 97 },
        position: { x: 100, y: 57 },
        vitals: { shield: 40, hull: 80 },
      },
    }),
    makeActions({
      markerBasis: () => ({ alpha: 0, scale: 1, heading: 0 }),
      targetFrames,
    }),
  );
  try {
    f.renderFrame();
    expect(targetFrames).toHaveBeenCalledWith([
      { key: "space:ship:sentinel", x: 100, y: 57 },
    ]);
    // Opening the details window repaints once more.
    f.renderFrame(40);
    const painted = f.textureUpdateSpy.mock.calls.length;
    f.renderFrame(40);
    expect(f.textureUpdateSpy.mock.calls.length).toBe(painted);
    frame = { ...frame, x: 0.6 };
    f.renderFrame(40);
    expect(f.textureUpdateSpy.mock.calls.length).toBe(painted + 1);
  } finally {
    f.dispose();
  }
});
