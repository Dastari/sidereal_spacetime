import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { airlockCountdown, type GameUIState } from "@sidereal/canvas-ui";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { SceneState } from "@sidereal/render";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import { airlockReadout } from "./airlock-readout";
import { createAutopilot, createShipRoute } from "./autopilot";
import { createCrewWork } from "./crew-work";
import { airlockNotice, logicButtonAction, type ShipLogicRow } from "./eva";
import {
  bindMovementSyncFlush,
  createMovementSync,
  fastPathKey,
  fastPathKeysMatch,
  FULL_SYNC_BOUND_MS,
  MOVEMENT_FAST_TABLES,
  radiationNoticeKey,
  shipPromptKey,
  stationPromptKey,
  type MovementSyncContext,
} from "./movement-sync";
import { buildShipFuelState } from "./ship-refuel";
import { canisterRefuelRefusal } from "@sidereal/canvas-ui/ship-refuel";

function table<T extends Record<string, unknown>>(
  rows: T[],
  keyField?: keyof T,
) {
  const api: Record<string, unknown> = {
    iter: () => rows.values(),
  };
  if (keyField) {
    api[String(keyField)] = {
      find: (id: unknown) => rows.find((r) => r[keyField] === id) ?? null,
    };
  }
  return api;
}

const idObj = (hex: string) => ({ toHexString: () => hex });

function makeFakeTimers() {
  let nextId = 1;
  const tasks = new Map<number, { fn: () => void; ms: number }>();
  return {
    tasks,
    setTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      tasks.set(id, { fn, ms });
      return id;
    },
    clearTimer: (handle: unknown) => {
      tasks.delete(handle as number);
    },
    fireAll: () => {
      const pending = [...tasks.entries()];
      tasks.clear();
      for (const [, task] of pending) task.fn();
    },
  };
}

function makeFixture(overrides: Partial<MovementSyncContext> = {}) {
  const ships = [
    {
      id: "ship-1",
      owner: idObj("aa"),
      name: "Bastion",
      revision: 1n,
      x: 100,
      y: 200,
      vx: 10,
      vy: 0,
      heading: 0,
      omega: 0,
      tick: 10n,
    },
  ];
  const characters = [
    {
      id: "char-1",
      owner: idObj("aa"),
      name: "Pilot",
      shipId: "ship-1",
      localX: 1,
      localY: 2,
      connected: true,
      sprinting: false,
    },
  ];
  const crew = [
    {
      characterId: "char-2",
      name: "Mate",
      shipId: "ship-1",
      deckId: "deck-1",
      visitId: "v-1",
      locationRevision: 1n,
      connected: true,
      dead: false,
      operatorPoseState: "idle",
      operatorSnapshot: undefined,
      localX: 3,
      localY: 4,
      elevation: 0,
      seated: false,
      sprinting: false,
    },
  ];
  const drones = [
    {
      id: "drone-1",
      droneType: "watch",
      level: 1,
      deck: 1,
      ducked: false,
      intent: "patrol",
      intentUntil: 0,
      health: 100,
      maxHealth: 100,
      guard: 0,
      maxGuard: 0,
      shotSequence: 0,
      raysJson: "[]",
      hitSequence: 0,
      paint: "std",
      signal: "",
      notice: "",
      x: 10,
      y: 12,
      facing: 0,
    },
  ];
  const propellant = [
    { id: "p-1", shipId: "ship-1", remainingL: 180, capacityL: 200 },
  ];
  const tanks = [
    {
      id: "t-1",
      shipId: "ship-1",
      mountId: "mount:tank-1",
      remainingL: 180,
      capacityL: 200,
    },
  ];
  const afterburner = [
    {
      shipId: "ship-1",
      active: false,
      locked: false,
      heat: 0.2,
      fuel: 0.8,
    },
  ];
  const actuators = [{ shipId: "ship-1", id: "thr-1", throttle: 0.5 }];
  const shields = [
    { shipId: "ship-1", capacityHp: 100, chargeHp: 80, powered: true },
  ];
  const salvageContainers: Record<string, unknown>[] = [];
  const salvageDrones: Record<string, unknown>[] = [];
  const fieldAsteroids: Record<string, unknown>[] = [];

  const db = {
    ownShips: table(ships, "id"),
    ownCharacters: table(characters, "id"),
    ownActiveCharacter: table([]),
    currentInteriorCrew: table(crew, "characterId"),
    visibleCrewPresentation: table(
      [
        {
          characterId: "char-2",
          shipId: "ship-1",
          deckId: "deck-1",
          appearanceJson: "{}",
          equipmentJson: "{}",
          dead: false,
          seated: false,
          aimActive: false,
          aimAngle: 0,
          shotSequence: 0n,
          shotX: 0,
          shotY: 0,
          shotStruck: false,
        },
      ],
      "characterId",
    ),
    visibleDrones: table(drones, "id"),
    ownShipPropellant: table(propellant, "shipId"),
    ownShipTanks: table(tanks, "id"),
    ownShipComponentDamage: table([]),
    ownInventoryItems: table([]),
    ownInventoryContainers: table([]),
    ownRearmStation: table([]),
    ownCharacterWallet: table([]),
    ownAfterburner: table(afterburner),
    ownAuthoredFlightActuators: table(actuators),
    ownShipShields: table(shields),
    ownShipRadiation: table([]),
    visibleShipDockingLinks: table([]),
    ownShipDockingLinks: table([]),
    visibleEvaTetherLinks: table([]),
    ownEvaTetherLinks: table([]),
    visibleEvaBodies: table([]),
    visibleMiningBeams: table([]),
    ownTractorBeamLinks: table([]),
    visibleTractorBeamLinks: table([]),
    visibleShipSalvageDrones: table(salvageDrones, "salvageId"),
    visibleSalvageContainers: table(salvageContainers, "id"),
    ownEvaBody: table([]),
    ownStationVisit: table([]),
    ownStationBerth: table([], "shipId"),
    visibleStations: table([], "stationId"),
    visibleOwnStations: table([]),
    visibleTransitGates: table([]),
    visibleShipMotion: table([], "shipId"),
    nearbyFieldAsteroids: table(fieldAsteroids, "id"),
    ownRockAhead: table([]),
    ownLockPanel: table([]),
    ownShipAtmosphere: table([]),
    ownNativeAirlocks: table([]),
    visibleStationDoors: table([]),
    visibleStationLifts: table([]),
    visibleStationGates: table([]),
    ownStationRole: table([]),
    visibleStationSections: table([]),
    visibleStationBatteries: table([]),
    visibleStationMachines: table([]),
    visibleStationCranes: table([]),
    ownConstructionInstances: table([]),
    ownPassengerVisit: table([]),
    currentPassengerInterior: table([]),
  };

  const connection = {
    isActive: true,
    db,
  } as unknown as MovementSyncContext["connection"];
  const updateView = vi.fn();
  const updateGui = vi.fn();
  const worldSound = vi.fn() as unknown as MovementSyncContext["worldSound"];
  const baseTipsHere = vi.fn(() => undefined);
  const initialFuel = buildShipFuelState(db as never, {
    shipId: "ship-1",
    owned: true,
  });

  const live: MovementSyncContext["live"] = {
    current: {
      actor: characters[0] as unknown as MovementSyncContext["actor"],
      ship: ships[0],
      evaShipPose: {
        id: "ship-1",
        x: 100,
        y: 200,
        vx: 10,
        vy: 0,
        heading: 0,
        omega: 0,
      },
      shipHeading: 0,
      observer: {
        id: "ship-1",
        shipId: "ship-1",
        systemId: "sys-1",
        pose: "helm",
        x: 100,
        y: 200,
        vx: 10,
        vy: 0,
        heading: 0,
      } as unknown as MovementSyncContext["live"]["current"]["observer"],
      uiState: {
        hasActor: true,
        connected: true,
        status: "ready",
        speed: 10,
        heading: 0,
        x: 100,
        y: 200,
        inventory: {
          items: [],
          containers: [],
          hotbar: [],
          shipFuel: initialFuel,
        },
        shipHud: {
          shields: shields as never,
          propellant: propellant[0] as never,
          afterburner: afterburner[0] as never,
        },
      } as unknown as GameUIState,
      tipsHere: baseTipsHere,
    },
  };
  const sceneState = {
    current: {
      x: 100,
      y: 200,
      vx: 10,
      vy: 0,
      heading: 0,
      omega: 0,
      localX: 1,
      localY: 2,
      sprinting: false,
      flightActuators: [],
      shipSystems: { shields: shields as never },
      crewmates: [],
      drones: [],
    } as unknown as SceneState,
  };

  const ctx: MovementSyncContext = {
    eligible: true,
    connection,
    actor: characters[0] as unknown as MovementSyncContext["actor"],
    ownedShipId: "ship-1",
    ship: ships[0],
    staticConstruction: false,
    deliverInterior: true,
    seated: true,
    sitting: false,
    crouched: false,
    combatEnabled: false,
    selectedObject: undefined,
    routeScope: "char-1:ship-1:sys-1",
    shipOrder: undefined,
    envelope: undefined,
    transit: undefined,
    stationRows: [],
    sharedSystemId: "sys-1",
    stationHere: undefined,
    stationVisit: undefined,
    stationRoom: undefined,
    stationWayLit: undefined,
    onStationWays: false,
    servicePanel: "",
    suitedForAirlock: false,
    hatches: undefined,
    stationPromptKey: stationPromptKey(undefined, undefined),
    constructionVisit: {
      characterId: "char-1",
      instanceId: "ship-1",
      deckId: "deck-1",
    },
    constructionDocumentJson: undefined,
    logicModel: null,
    logicShipId: "ship-1",
    logicRows: [],
    helmStation: undefined,
    helmHere: false,
    authoredFlightAdmitted: true,
    hasFires: false,
    hasTroubles: false,
    hasAbilityCues: false,
    hasBerthWay: false,
    boardingKey: "",
    lastInside: undefined,
    seenInside: new Map(),
    job: undefined,
    systemPlaces: { bodies: [], fields: [] },
    knownSpaceHazards: [],
    radiationNoticeKey: radiationNoticeKey(undefined),
    shipPromptKey: shipPromptKey(undefined, undefined, undefined, undefined),
    lastingWork: false,
    deckHere: "deck-1",
    prefabSeatSource: undefined,
    stances: new Map(),
    works: new Map(),
    loads: new Map(),
    kneeling: new Set(),
    medkitUsers: new Map(),
    autopilot: createAutopilot(() => 0),
    routeOf: createShipRoute(),
    handsBusy: createCrewWork(() => {}),
    worldSound,
    worldSoundOptions: {
      field: false,
      shield: 0.8,
    } as unknown as MovementSyncContext["worldSoundOptions"],
    live,
    stationSpot: { current: undefined },
    spotNow: { current: { here: undefined, ahead: undefined } },
    sceneState,
    updateView,
    updateGui,
    baseTipsHere,
    isGuiBlocked: () => false,
    ...overrides,
  };

  return {
    ctx,
    db,
    ships,
    characters,
    crew,
    drones,
    propellant,
    tanks,
    afterburner,
    actuators,
    shields,
    salvageContainers,
    salvageDrones,
    fieldAsteroids,
    live,
    sceneState,
    updateView,
    updateGui,
    worldSound,
    baseTipsHere,
  };
}

describe("createMovementSync", () => {
  it("delivers pure ownShips motion straight to scene, audio and helm without App rerender", () => {
    const f = makeFixture();
    const sync = createMovementSync();
    sync.capture(f.ctx);

    f.ships[0] = {
      ...f.ships[0]!,
      x: 150,
      y: 260,
      vx: 30,
      vy: 40,
      heading: Math.PI / 2,
      omega: 0.25,
      tick: 11n,
    };

    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(f.updateView).toHaveBeenCalledTimes(1);
    expect(f.updateGui).toHaveBeenCalledTimes(1);
    expect(f.worldSound).toHaveBeenCalledTimes(1);

    expect(f.sceneState.current.x).toBe(150);
    expect(f.sceneState.current.y).toBe(260);
    expect(f.sceneState.current.vx).toBe(30);
    expect(f.sceneState.current.vy).toBe(40);
    expect(f.sceneState.current.omega).toBe(0.25);

    expect(f.live.current.uiState.x).toBe(150);
    expect(f.live.current.uiState.y).toBe(260);
    expect(f.live.current.uiState.speed).toBeCloseTo(50);
    expect(f.live.current.uiState.heading).toBeCloseTo(90);
    expect(f.live.current.tipsHere).not.toBe(f.baseTipsHere);
  });

  it("enforces the 250 ms hard bound: one timer from the first swallowed change, cancelled by any full run", () => {
    const timers = makeFakeTimers();
    const onBoundDue = vi.fn();
    const f = makeFixture();
    const sync = createMovementSync(onBoundDue, {
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });
    sync.capture(f.ctx);

    // First swallowed tick arms one 250 ms timer.
    f.ships[0] = { ...f.ships[0]!, x: 110, tick: 11n };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(timers.tasks.size).toBe(1);
    expect([...timers.tasks.values()][0]!.ms).toBe(FULL_SYNC_BOUND_MS);

    // Subsequent swallowed ticks do NOT create extra timers or reset the first one.
    const firstHandle = [...timers.tasks.keys()][0]!;
    f.ships[0] = { ...f.ships[0]!, x: 120, tick: 12n };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(timers.tasks.size).toBe(1);
    expect([...timers.tasks.keys()][0]).toBe(firstHandle);

    // Firing the bound timer invokes onBoundDue once and disarms until next capture.
    timers.fireAll();
    expect(onBoundDue).toHaveBeenCalledTimes(1);
    f.ships[0] = { ...f.ships[0]!, x: 130, tick: 13n };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(false);

    // Re-arm, swallow a tick: disarm() does NOT clear the bound; only capture() or dispose() does.
    sync.capture(f.ctx);
    f.ships[0] = { ...f.ships[0]!, x: 140, tick: 14n };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(timers.tasks.size).toBe(1);
    sync.disarm();
    expect(timers.tasks.size).toBe(1);
    sync.capture(f.ctx);
    expect(timers.tasks.size).toBe(0);

    f.ships[0] = { ...f.ships[0]!, x: 150, tick: 15n };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(timers.tasks.size).toBe(1);
    sync.capture(f.ctx);
    expect(timers.tasks.size).toBe(0);

    f.ships[0] = { ...f.ships[0]!, x: 160, tick: 16n };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(timers.tasks.size).toBe(1);
    sync.dispose();
    expect(timers.tasks.size).toBe(0);
    expect(onBoundDue).toHaveBeenCalledTimes(1);
  });

  it("delivers swallowed derived values to the screen once the 250 ms bound fires", () => {
    const timers = makeFakeTimers();
    const f = makeFixture();
    let fullAppRuns = 0;

    // Simulates the full App recompute triggered by onBoundDue.
    const runFullApp = () => {
      fullAppRuns++;
      const nextFuel = buildShipFuelState(f.db as never, {
        shipId: "ship-1",
        owned: true,
      });
      const inField = f.fieldAsteroids.length > 0;
      f.live.current.uiState = {
        ...f.live.current.uiState,
        inventory: {
          ...f.live.current.uiState.inventory!,
          shipFuel: nextFuel,
        },
      };
      f.ctx.worldSoundOptions = {
        ...(f.ctx.worldSoundOptions as Record<string, unknown>),
        field: inField,
      } as MovementSyncContext["worldSoundOptions"];
      f.updateGui(f.live.current.uiState);
      f.worldSound(f.sceneState.current, f.ctx.worldSoundOptions!);
      sync.capture(f.ctx);
    };

    const sync = createMovementSync(runFullApp, {
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });
    sync.capture(f.ctx);

    // Fuel burns and ship enters an asteroid field on fast-path tables.
    f.propellant[0] = { ...f.propellant[0]!, remainingL: 140 };
    f.tanks[0] = { ...f.tanks[0]!, remainingL: 140 };
    f.ships[0] = { ...f.ships[0]!, x: 5000, y: 5000, tick: 11n };
    f.fieldAsteroids.push({ id: "rock-1", x: 5020, y: 5000 });

    expect(
      sync.tryHandle(
        new Set(["ownShips", "ownShipPropellant", "nearbyFieldAsteroids"]),
      ),
    ).toBe(true);
    // Helm fuel & ship pose updated immediately; inventory.shipFuel and field audio await bound.
    expect(f.live.current.uiState.shipHud?.propellant?.remainingL).toBe(140);
    expect(f.live.current.uiState.inventory?.shipFuel?.remainingL).toBe(180);
    expect(timers.tasks.size).toBe(1);

    // At 250 ms the bound fires and delivers both derived values to screen & sound.
    timers.fireAll();
    expect(fullAppRuns).toBe(1);
    expect(f.live.current.uiState.inventory?.shipFuel?.remainingL).toBe(140);
    expect(
      canisterRefuelRefusal(f.live.current.uiState.inventory!.shipFuel!, 50),
    ).toBeUndefined();
    expect((f.ctx.worldSoundOptions as { field?: boolean }).field).toBe(true);
  });

  it("handles continuous propellant, afterburner heat, actuators and shields, but falls back on state edges", () => {
    const f = makeFixture();
    const sync = createMovementSync();
    sync.capture(f.ctx);

    f.propellant[0] = { ...f.propellant[0]!, remainingL: 150 };
    f.afterburner[0] = { ...f.afterburner[0]!, heat: 0.4 };
    f.actuators[0] = { ...f.actuators[0]!, throttle: 0.9 };
    f.shields[0] = { ...f.shields[0]!, chargeHp: 90 };

    expect(
      sync.tryHandle(
        new Set([
          "ownShipPropellant",
          "ownAfterburner",
          "ownAuthoredFlightActuators",
          "ownShipShields",
        ]),
      ),
    ).toBe(true);
    expect(f.live.current.uiState.shipHud?.propellant?.remainingL).toBe(150);
    expect(f.live.current.uiState.shipHud?.afterburner?.heat).toBe(0.4);
    expect(f.sceneState.current.flightActuators?.[0]?.throttle).toBe(0.9);
    expect(f.live.current.uiState.shipHud?.shields?.[0]?.chargeHp).toBe(90);

    expect(f.sceneState.current.shieldUp).toBe(true);

    // The radiation wind must follow the shield even without the ship systems overlay.
    f.sceneState.current.shipSystems = undefined;
    for (const [powered, chargeHp, up] of [
      [true, 0, false],
      [true, 20, true],
      [false, 20, false],
    ] as const) {
      f.shields[0] = { ...f.shields[0]!, powered, chargeHp };
      expect(sync.tryHandle(new Set(["ownShipShields"]))).toBe(true);
      expect(f.sceneState.current.shieldUp).toBe(up);
    }

    // Crossing fuel to 0 must fall back so low-fuel/no-fuel warnings run immediately.
    f.propellant[0] = { ...f.propellant[0]!, remainingL: 0 };
    expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);

    // Afterburner active toggle must fall back immediately.
    f.propellant[0] = { ...f.propellant[0]!, remainingL: 150 };
    f.afterburner[0] = { ...f.afterburner[0]!, active: true };
    expect(sync.tryHandle(new Set(["ownAfterburner"]))).toBe(false);
  });

  it("delivers on-foot character walk, crew movement and drone patrols directly, but falls back on prompts, alerts and structural changes", () => {
    const f = makeFixture({ seated: false });
    const sync = createMovementSync();
    sync.capture(f.ctx);

    f.characters[0] = {
      ...f.characters[0]!,
      localX: 2.5,
      localY: 3.5,
      sprinting: true,
    };
    f.crew[0] = { ...f.crew[0]!, localX: 4, localY: 5 };

    expect(
      sync.tryHandle(new Set(["ownCharacters", "currentInteriorCrew"])),
    ).toBe(true);
    expect(f.sceneState.current.localX).toBe(2.5);
    expect(f.sceneState.current.localY).toBe(3.5);
    expect(f.sceneState.current.sprinting).toBe(true);
    expect(f.sceneState.current.crewmates?.[0]?.localX).toBe(4);
    expect(f.updateView).toHaveBeenCalledTimes(1);

    // Walking into helm reach changes shipPromptKey -> falls back immediately for E prompt!
    f.ctx.helmHere = true;
    f.ctx.helmStation = {
      localX: 3.0,
      localY: 3.5,
    } as unknown as MovementSyncContext["helmStation"];
    f.characters[0] = { ...f.characters[0]!, localX: 2.9, localY: 3.5 };
    expect(sync.tryHandle(new Set(["ownCharacters"]))).toBe(false);

    // Drone alert/notice on station must fall back immediately.
    const fStation = makeFixture({
      seated: false,
      stationHere: {
        stationId: "keystone",
        name: "Keystone",
        factionId: "federation",
        planId: "keystone",
        planRevision: 1,
        x: 0,
        y: 0,
        heading: 0,
      } as unknown as MovementSyncContext["stationHere"],
      stationVisit: {
        characterId: "char-1",
        stationId: "keystone",
        deck: 2,
        z: 0,
        returnShipId: "ship-1",
        linkId: "",
      } as unknown as MovementSyncContext["stationVisit"],
    });
    const stSync = createMovementSync();
    stSync.capture(fStation.ctx);

    // Quiet drone patrol movement stays on fast path.
    fStation.drones[0] = { ...fStation.drones[0]!, x: 15, y: 18 };
    expect(stSync.tryHandle(new Set(["visibleDrones"]))).toBe(true);
    expect(fStation.sceneState.current.drones?.[0]?.x).toBe(15);

    // Alerting drone entering sight must fall back immediately.
    fStation.drones.push({
      ...fStation.drones[0]!,
      id: "drone-2",
      notice: "Stop",
      signal: "warn",
    });
    expect(stSync.tryHandle(new Set(["visibleDrones"]))).toBe(false);
  });

  // Reviewer's 9 proofs from PR #3098 review as a table.
  describe("PR #3098 review proof table (findings #1–#9)", () => {
    const appPath = path.resolve(import.meta.dirname, "App.tsx");
    const appSrc = readFileSync(appPath, "utf8");

    const cases: Array<{
      id: string;
      finding: string;
      verify: () => void;
    }> = [
      {
        id: "#1",
        finding:
          "useLayoutEffect includes shipStores/warnings/servicePanel/paused deps and ownShipPower is not on fast path",
        verify: () => {
          expect(MOVEMENT_FAST_TABLES.has("ownShipPower")).toBe(false);
          const idx = appSrc.indexOf("movementSync.capture(");
          expect(idx).toBeGreaterThan(0);
          const depBlock = appSrc.slice(idx, idx + 4500);
          for (const dep of [
            "paused",
            "inPractice",
            "shipStores",
            "batteryNews",
            "visorNote",
            "servicePanel",
            "takenMap",
            "ideas",
            "objectMenuAt",
            "shownDeck",
            "visibleUntil",
          ]) {
            expect(depBlock).toMatch(new RegExp(`\\b${dep}\\b`));
          }
        },
      },
      {
        id: "#2",
        finding:
          "Manual docking approach (hasBerthWay) runs full App immediately",
        verify: () => {
          const f = makeFixture({ hasBerthWay: true });
          const sync = createMovementSync();
          sync.capture(f.ctx);
          f.ships[0] = { ...f.ships[0]!, x: 495, y: 495, tick: 11n };
          expect(sync.tryHandle(new Set(["ownShips"]))).toBe(false);
        },
      },
      {
        id: "#3",
        finding:
          "ownShipTanks falls back immediately and ownShipPropellant arms the 250 ms bound",
        verify: () => {
          expect(MOVEMENT_FAST_TABLES.has("ownShipTanks")).toBe(false);
          const timers = makeFakeTimers();
          const f = makeFixture();
          const sync = createMovementSync(() => {}, {
            setTimer: timers.setTimer,
            clearTimer: timers.clearTimer,
          });
          sync.capture(f.ctx);
          f.propellant[0] = { ...f.propellant[0]!, remainingL: 140 };
          expect(
            sync.tryHandle(new Set(["ownShipPropellant", "ownShipTanks"])),
          ).toBe(false);
          expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(true);
          expect(timers.tasks.size).toBe(1);
        },
      },
      {
        id: "#4",
        finding:
          "Disarms on paused, reconnect/status, connection change, commit without capture, and ignores candidate connections",
        verify: () => {
          expect(appSrc).toContain(
            "if (!created || created !== connection.current) {",
          );
          expect(appSrc).toContain(
            "if (!movementSyncCaptured.current) movementSync.disarm();",
          );
          expect(appSrc).toContain(
            "if (paused) {\n        movementSyncCaptured.current = true;\n        movementSync.suspend();\n        return;\n      }",
          );
          expect(appSrc).toContain(
            'if (s !== "ready") {\n          movementSync.disarm();',
          );
          expect(appSrc).toContain("movementSync.dispose();");
        },
      },
      {
        id: "#5",
        finding:
          "ownShipPower (including shortJson changes during brownout) always falls back to full App",
        verify: () => {
          const f = makeFixture();
          const sync = createMovementSync();
          sync.capture(f.ctx);
          expect(sync.tryHandle(new Set(["ownShipPower"]))).toBe(false);
        },
      },
      {
        id: "#6",
        finding:
          "Active salvage drones or pulled salvage containers fall back to full App when ship moves",
        verify: () => {
          const fDrone = makeFixture();
          fDrone.salvageDrones.push({ salvageId: "sal-1", shipId: "ship-1" });
          const syncDrone = createMovementSync();
          syncDrone.capture(fDrone.ctx);
          fDrone.ships[0] = { ...fDrone.ships[0]!, x: 600, tick: 15n };
          expect(syncDrone.tryHandle(new Set(["ownShips"]))).toBe(false);

          const fPull = makeFixture();
          fPull.salvageContainers.push({ id: "sal-2", pulledBy: "ship-1" });
          const syncPull = createMovementSync();
          syncPull.capture(fPull.ctx);
          fPull.ships[0] = { ...fPull.ships[0]!, x: 600, tick: 16n };
          expect(syncPull.tryHandle(new Set(["ownShips"]))).toBe(false);
        },
      },
      {
        id: "#7",
        finding:
          "Asteroid field entry (ownShips + nearbyFieldAsteroids) arms 250 ms bound so worldSoundOptions.field updates",
        verify: () => {
          const timers = makeFakeTimers();
          const onBound = vi.fn();
          const f = makeFixture();
          const sync = createMovementSync(onBound, {
            setTimer: timers.setTimer,
            clearTimer: timers.clearTimer,
          });
          sync.capture(f.ctx);
          f.ships[0] = { ...f.ships[0]!, x: 5000, tick: 16n };
          f.fieldAsteroids.push({ id: "rock-1", x: 5020, y: 200 });
          expect(
            sync.tryHandle(new Set(["ownShips", "nearbyFieldAsteroids"])),
          ).toBe(true);
          expect(timers.tasks.size).toBe(1);
          timers.fireAll();
          expect(onBound).toHaveBeenCalledTimes(1);
        },
      },
      {
        id: "#8",
        finding:
          "ownShips falls back when inspecting station:... outside object or while on a station",
        verify: () => {
          const fInspect = makeFixture({ selectedObject: "station:berth:b1" });
          const syncInspect = createMovementSync();
          syncInspect.capture(fInspect.ctx);
          fInspect.ships[0] = { ...fInspect.ships[0]!, x: 900, tick: 17n };
          expect(syncInspect.tryHandle(new Set(["ownShips"]))).toBe(false);

          const fSt = makeFixture({
            seated: false,
            stationHere: {
              stationId: "st-1",
              name: "Keystone",
              factionId: "fed",
              planId: "keystone",
              planRevision: 1,
              x: 0,
              y: 0,
              heading: 0,
            } as unknown as MovementSyncContext["stationHere"],
            stationVisit: {
              characterId: "char-1",
              stationId: "st-1",
              deck: 0,
              z: 0,
              returnShipId: "ship-1",
              linkId: "",
            } as unknown as MovementSyncContext["stationVisit"],
          });
          const syncSt = createMovementSync();
          syncSt.capture(fSt.ctx);
          fSt.ships[0] = { ...fSt.ships[0]!, x: 2500, tick: 20n };
          expect(syncSt.tryHandle(new Set(["ownShips"]))).toBe(false);
        },
      },
      {
        id: "#9",
        finding:
          "No partial mutations before a later bail-out in multi-table batches, and no tipsHere wrapper chain across ship changes",
        verify: () => {
          const f = makeFixture({ seated: false, hasFires: true });
          const handsSpy = vi.spyOn(f.ctx.handsBusy, "read");
          const sync = createMovementSync();
          sync.capture(f.ctx);
          f.ships[0] = { ...f.ships[0]!, x: 999, tick: 11n };
          f.characters[0] = { ...f.characters[0]!, localX: 9, localY: 9 };
          expect(sync.tryHandle(new Set(["ownShips", "ownCharacters"]))).toBe(
            false,
          );
          expect(f.live.current.ship?.x).toBe(100);
          expect(f.live.current.actor?.localX).toBe(1);
          expect(f.sceneState.current.x).toBe(100);
          expect(f.updateView).not.toHaveBeenCalled();
          expect(f.updateGui).not.toHaveBeenCalled();
          expect(f.worldSound).not.toHaveBeenCalled();
          expect(handsSpy).not.toHaveBeenCalled();

          // 20 ship changes x 10 fast ticks: tipsHere calls baseTipsHere once (no chain).
          const fChain = makeFixture();
          const chainSync = createMovementSync();
          for (let i = 0; i < 20; i++) {
            fChain.ships[0] = { ...fChain.ships[0]!, id: `ship-${i}` };
            fChain.characters[0] = {
              ...fChain.characters[0]!,
              shipId: `ship-${i}`,
            };
            fChain.ctx.ownedShipId = `ship-${i}`;
            fChain.ctx.actor = fChain.characters[0] as never;
            fChain.live.current.actor = fChain.characters[0] as never;
            fChain.ctx.ship = fChain.ships[0];
            fChain.live.current.ship = fChain.ships[0];
            let calls = 0;
            fChain.ctx.baseTipsHere = () => (++calls, undefined);
            chainSync.capture(fChain.ctx);
            for (let t = 0; t < 10; t++) {
              fChain.ships[0] = {
                ...fChain.ships[0]!,
                x: t * 10,
                tick: BigInt(t + 1),
              };
              expect(chainSync.tryHandle(new Set(["ownShips"]))).toBe(true);
            }
            fChain.live.current.tipsHere();
            expect(calls).toBe(1);
          }
          chainSync.dispose();
        },
      },
    ];

    it.each(cases)("$id: $finding", ({ verify }) => {
      verify();
    });
  });

  // Reviewer's round-2 proofs (R2-1, R2-2, R2-3) and input entrance flush.
  describe("PR #3098 round-2 proofs (R2-1, R2-2, R2-3) and input flush", () => {
    it("R2-1: disarm() on untracked commits or pause never cancels the 250 ms bound; visibilitychange to visible flushes immediately", () => {
      const timers = makeFakeTimers();
      const onBoundDue = vi.fn();
      const onFlush = vi.fn();
      const f = makeFixture();
      const sync = createMovementSync(onBoundDue, {
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
        onFlush: () => {
          onFlush();
          sync.capture(f.ctx);
        },
      });
      sync.capture(f.ctx);

      // Swallow a non-full fuel drop -> 250 ms bound armed.
      f.propellant[0] = { ...f.propellant[0]!, remainingL: 140 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(true);
      expect(timers.tasks.size).toBe(1);

      // Untracked React commit or pause calls disarm(): bound timer MUST survive.
      sync.disarm();
      expect(timers.tasks.size).toBe(1);
      // Fast path is disarmed until next capture, while bound still fires on schedule.
      f.propellant[0] = { ...f.propellant[0]!, remainingL: 130 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
      timers.fireAll();
      expect(onBoundDue).toHaveBeenCalledTimes(1);

      // Tab returns to visible while a swallowed change is waiting -> flushes at once.
      sync.capture(f.ctx);
      f.propellant[0] = { ...f.propellant[0]!, remainingL: 120 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(true);
      expect(timers.tasks.size).toBe(1);

      const docListeners = new Map<string, Set<EventListener>>();
      const fakeDoc = {
        hidden: true,
        activeElement: null,
        addEventListener: (type: string, fn: EventListener) => {
          if (!docListeners.has(type)) docListeners.set(type, new Set());
          docListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: EventListener) => {
          docListeners.get(type)?.delete(fn);
        },
      };
      const fakeWin = {
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const unbind = bindMovementSyncFlush(sync, {
        win: fakeWin as unknown as Window,
        doc: fakeDoc as unknown as Document,
      });
      // Still hidden -> does not flush.
      for (const fn of docListeners.get("visibilitychange") ?? [])
        fn({} as Event);
      expect(onFlush).not.toHaveBeenCalled();
      expect(timers.tasks.size).toBe(1);

      // Visible -> pulls the waiting bound forward immediately and clears timer via capture.
      fakeDoc.hidden = false;
      for (const fn of docListeners.get("visibilitychange") ?? [])
        fn({} as Event);
      expect(onFlush).toHaveBeenCalledTimes(1);
      expect(timers.tasks.size).toBe(0);
      unbind();
    });

    it("R2-2: throwing inside fast path is caught, logged once, keeps bound armed and falls back to full update", () => {
      const timers = makeFakeTimers();
      const onBoundDue = vi.fn();
      const onError = vi.fn();
      const f = makeFixture({
        updateGui: () => {
          throw new Error("boom");
        },
      });
      const sync = createMovementSync(onBoundDue, {
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
        onError,
      });
      sync.capture(f.ctx);

      f.propellant[0] = { ...f.propellant[0]!, remainingL: 120 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
      // Even though updateGui threw, it did not escape, logged once, armed the bound and disarmed.
      expect(onError).toHaveBeenCalledTimes(1);
      expect(timers.tasks.size).toBe(1);
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
      timers.fireAll();
      expect(onBoundDue).toHaveBeenCalledTimes(1);

      // Re-capturing and hitting another fast-path exception falls back without spamming logs.
      sync.capture(f.ctx);
      f.propellant[0] = { ...f.propellant[0]!, remainingL: 110 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it("R2-3: stationPromptKey covers ways.near, ways.call() and ways.door(), and full->non-full tank is not swallowed", () => {
      const farWays = {
        near: [],
        call: () => ({
          id: "lift",
          label: "Call lift",
          distanceM: 5.0,
          reachM: 2.5,
        }),
        door: () => undefined,
        lift: undefined,
        staff: undefined,
        hangarLock: undefined,
        notice: undefined,
        scene: {
          lifts: [{ liftId: "lift-1" }],
          doors: [{ wayId: "door-1" }],
        },
      } as unknown as Parameters<typeof stationPromptKey>[0];
      const nearWays = {
        ...farWays,
        near: [
          { sort: "link", id: "lift-1" },
          { sort: "door", id: "door-1" },
        ],
        call: () => ({
          id: "lift",
          label: "Open lift",
          distanceM: 1.2,
          reachM: 2.5,
        }),
        door: () => ({
          id: "door",
          label: "Crank open",
          distanceM: 1.0,
          reachM: 2.0,
        }),
      } as unknown as Parameters<typeof stationPromptKey>[0];
      const flippedDoorWays = {
        ...nearWays,
        door: () => ({
          id: "door",
          label: "Crank shut",
          distanceM: 1.0,
          reachM: 2.0,
        }),
      } as unknown as Parameters<typeof stationPromptKey>[0];

      const kFar = stationPromptKey(farWays, undefined);
      const kNear = stationPromptKey(nearWays, undefined);
      const kFlipped = stationPromptKey(flippedDoorWays, undefined);
      expect(kNear).not.toBe(kFar);
      expect(kFlipped).not.toBe(kNear);

      // Pure distance jitter while remaining in reach with identical offers keeps key stable.
      const jitterWays = {
        ...nearWays,
        call: () => ({
          id: "lift",
          label: "Open lift",
          distanceM: 1.1,
          reachM: 2.5,
        }),
        door: () => ({
          id: "door",
          label: "Crank open",
          distanceM: 0.9,
          reachM: 2.0,
        }),
      } as unknown as Parameters<typeof stationPromptKey>[0];
      expect(stationPromptKey(jitterWays, undefined)).toBe(kNear);

      // Full -> non-full tank transition must NOT be swallowed when a refuel hint can be shown.
      const f = makeFixture();
      f.propellant[0] = {
        ...f.propellant[0]!,
        remainingL: 200,
        capacityL: 200,
      };
      f.tanks[0] = { ...f.tanks[0]!, remainingL: 200, capacityL: 200 };
      f.live.current.uiState = {
        ...f.live.current.uiState,
        shipHud: {
          ...f.live.current.uiState.shipHud!,
          propellant: { ...f.propellant[0]! },
        },
        inventory: {
          ...f.live.current.uiState.inventory!,
          shipFuel: buildShipFuelState(f.db as never, {
            shipId: "ship-1",
            owned: true,
          }),
        },
      };
      const sync = createMovementSync();
      sync.capture(f.ctx);
      f.propellant[0] = {
        ...f.propellant[0]!,
        remainingL: 199,
        capacityL: 200,
      };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
    });

    it("flushes waiting swallowed changes at the entrance of key, click and context inputs (ignoring key repeat)", () => {
      const timers = makeFakeTimers();
      const order: string[] = [];
      const f = makeFixture();
      const sync = createMovementSync(() => order.push("timer"), {
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
        onFlush: () => {
          order.push("flush");
          sync.capture(f.ctx);
        },
      });
      sync.capture(f.ctx);

      const winCapture = new Map<string, EventListener[]>();
      const winBubble = new Map<string, EventListener[]>();
      const fakeWin = {
        addEventListener: (
          type: string,
          fn: EventListener,
          capture?: boolean,
        ) => {
          const map = capture ? winCapture : winBubble;
          if (!map.has(type)) map.set(type, []);
          map.get(type)!.push(fn);
        },
        removeEventListener: (
          type: string,
          fn: EventListener,
          capture?: boolean,
        ) => {
          const map = capture ? winCapture : winBubble;
          const list = map.get(type);
          if (!list) return;
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        },
      };
      const fakeDoc = {
        hidden: false,
        activeElement: null,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const dispatch = (type: string, event: Record<string, unknown> = {}) => {
        for (const fn of winCapture.get(type) ?? [])
          fn(event as unknown as Event);
        for (const fn of winBubble.get(type) ?? [])
          fn(event as unknown as Event);
      };

      const unbind = bindMovementSyncFlush(sync, {
        win: fakeWin as unknown as Window,
        doc: fakeDoc as unknown as Document,
      });
      // Register game input handlers AFTER bindMovementSyncFlush, as App.tsx does.
      fakeWin.addEventListener("keydown", () => order.push("handle-key"));
      fakeWin.addEventListener("pointerdown", () => order.push("handle-click"));
      fakeWin.addEventListener("contextmenu", () =>
        order.push("handle-context"),
      );

      // Key repeat while holding movement key does NOT flush.
      f.ships[0] = { ...f.ships[0]!, x: 110, tick: 11n };
      expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
      dispatch("keydown", { key: "w", repeat: true });
      expect(order).toEqual(["handle-key"]);
      expect(timers.tasks.size).toBe(1);

      // Pressing E / hotkey (repeat: false) flushes BEFORE the handler runs.
      order.length = 0;
      dispatch("keydown", { key: "e", repeat: false });
      expect(order).toEqual(["flush", "handle-key"]);
      expect(timers.tasks.size).toBe(0);

      // Click flushes BEFORE click handler runs.
      order.length = 0;
      f.ships[0] = { ...f.ships[0]!, x: 120, tick: 12n };
      expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
      dispatch("pointerdown");
      expect(order).toEqual(["flush", "handle-click"]);

      // Context menu flushes BEFORE context handler runs.
      order.length = 0;
      f.ships[0] = { ...f.ships[0]!, x: 130, tick: 13n };
      expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
      dispatch("contextmenu");
      expect(order).toEqual(["flush", "handle-context"]);

      // With nothing waiting, input does NOT flush redundantly.
      order.length = 0;
      dispatch("pointerdown");
      expect(order).toEqual(["handle-click"]);
      unbind();
    });
  });

  // Reviewer's round-3 proofs (R3-1, R3-2, R3-3) and unseated propellant deletion.
  describe("PR #3098 round-3 proofs (R3-1..R3-3) and monotonic counter design", () => {
    it("R3-1: stale-render capture(oldToken) never clears a newer swallowed change and immediately requests a full update", () => {
      let clock = 1000;
      const timers = makeFakeTimers();
      const onBoundDue = vi.fn();
      const f = makeFixture();
      const sync = createMovementSync(onBoundDue, {
        now: () => clock,
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
      });
      const t0 = sync.beginRender();
      sync.endRender();
      sync.capture(f.ctx, t0);

      // Render #2 begins reading 180 L (token = 0).
      const staleToken = sync.beginRender();
      sync.endRender();

      // Before Render #2 commits, a newer propellant drop (140 L) is swallowed (changed = 1).
      clock = 1050;
      f.propellant[0] = { ...f.propellant[0]!, remainingL: 140 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(true);
      expect(timers.tasks.size).toBe(1);

      // Stale Render #2 commits with oldToken (0 < 1): MUST keep bound timer armed,
      // stay pending, disarm fast path, and trigger onBoundDue immediately.
      clock = 1120;
      sync.capture(f.ctx, staleToken);
      expect(timers.tasks.size).toBe(1);
      expect(onBoundDue).toHaveBeenCalledTimes(1);
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);

      // Follow-up fresh render starts (token = 1) and commits -> NOW timer clears.
      const freshToken = sync.beginRender();
      sync.endRender();
      expect(freshToken).toBe(1);
      sync.capture(f.ctx, freshToken);
      expect(timers.tasks.size).toBe(0);
      expect(sync.flush()).toBe(false);
    });

    it("R3-2: entering paused/practice via suspend() clears pending state so inputs do not flushSync or re-arm timers", () => {
      const timers = makeFakeTimers();
      const onBoundDue = vi.fn();
      const onFlush = vi.fn();
      const f = makeFixture();
      const sync = createMovementSync(onBoundDue, {
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
        onFlush,
      });
      sync.capture(f.ctx);

      f.propellant[0] = { ...f.propellant[0]!, remainingL: 140 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(true);
      expect(timers.tasks.size).toBe(1);

      // Enter paused or builder.practice(): counts as taken in, fast path off.
      sync.suspend();
      expect(timers.tasks.size).toBe(0);
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
      // Subsequent clicks/keys while paused/practicing do NOT flushSync or re-arm timers.
      expect(sync.flush()).toBe(false);
      expect(onFlush).not.toHaveBeenCalled();
      expect(timers.tasks.size).toBe(0);
    });

    it("R3-3: input flush runs before GameUI, skips text fields & movement keys, flushes gamepad poll before guards, and avoids flushSync inside render/effect", async () => {
      const appPath = path.resolve(import.meta.dirname, "App.tsx");
      const appSrc = readFileSync(appPath, "utf8");
      // bindMovementSyncFlush MUST be registered BEFORE createGameUI and listenForPlayer.
      const flushIdx = appSrc.indexOf("bindMovementSyncFlush(movementSync");
      const guiIdx = appSrc.indexOf("createGameUI(");
      const listenIdx = appSrc.indexOf("useEffect(listenForPlayer");
      expect(flushIdx).toBeGreaterThan(0);
      expect(flushIdx).toBeLessThan(guiIdx);
      expect(flushIdx).toBeLessThan(listenIdx);

      // Skips editable targets and movement keys (WASD / Shift / Arrows), flushes E.
      const flushed: string[] = [];
      const captureListeners: EventListener[] = [];
      const fakeWin = {
        addEventListener: (
          type: string,
          fn: EventListener,
          capture?: boolean,
        ) => {
          if (type === "keydown" && capture) captureListeners.push(fn);
        },
        removeEventListener: () => {},
      };
      const fakeDoc = {
        hidden: false,
        activeElement: null as unknown,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      bindMovementSyncFlush(
        {
          flush: () => {
            flushed.push("flush");
            return true;
          },
        },
        {
          win: fakeWin as unknown as Window,
          doc: fakeDoc as unknown as Document,
        },
      );
      // GameUI capture listener added AFTER bindMovementSyncFlush.
      fakeWin.addEventListener("keydown", () => flushed.push("GameUI"), true);
      const fireKey = (event: Record<string, unknown>) => {
        for (const fn of captureListeners) fn(event as unknown as Event);
      };
      // Typing in a text field does NOT flush.
      fireKey({
        repeat: false,
        key: "e",
        code: "KeyE",
        target: { tagName: "INPUT" },
      });
      expect(flushed).toEqual(["GameUI"]);

      // Non-repeat WASD / Shift movement taps do NOT flush.
      flushed.length = 0;
      fireKey({ repeat: false, key: "w", code: "KeyW", target: {} });
      fireKey({ repeat: false, key: "a", code: "KeyA", target: {} });
      fireKey({ repeat: false, key: "Shift", code: "ShiftLeft", target: {} });
      expect(flushed).toEqual(["GameUI", "GameUI", "GameUI"]);

      // Pressing E outside text fields flushes BEFORE GameUI sees the key.
      flushed.length = 0;
      fireKey({ repeat: false, key: "e", code: "KeyE", target: {} });
      expect(flushed).toEqual(["flush", "GameUI"]);

      // App wires controller poll-start flush via createGameUI's beforePadButton hook.
      expect(appSrc).toContain("beforePadButton: () => movementSync.flush(),");

      // flush() inside render or effect NEVER calls flushSync; schedules microtask instead.
      const timers = makeFakeTimers();
      const onBoundDue = vi.fn();
      const onFlush = vi.fn();
      const f = makeFixture();
      const sync = createMovementSync(onBoundDue, {
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
        onFlush,
      });
      sync.capture(f.ctx);
      f.propellant[0] = { ...f.propellant[0]!, remainingL: 140 };
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(true);

      sync.enterEffect();
      expect(sync.flush()).toBe(true);
      expect(onFlush).not.toHaveBeenCalled();
      expect(onBoundDue).not.toHaveBeenCalled();
      sync.leaveEffect();
      await Promise.resolve();
      expect(onBoundDue).toHaveBeenCalledTimes(1);
      expect(onFlush).not.toHaveBeenCalled();
    });

    it("unseated ownShipPropellant row deletion falls back to full App immediately", () => {
      const f = makeFixture({ seated: false });
      f.live.current.uiState = {
        ...f.live.current.uiState,
        shipHud: undefined,
      };
      const sync = createMovementSync();
      sync.capture(f.ctx);

      // Delete the ownShipPropellant row while unseated -> MUST NOT be swallowed.
      f.propellant.length = 0;
      expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
    });
  });

  describe("shared fastPathKey and airlock cycle safety (#3098 release-89 blocker)", () => {
    it("encodes bigint, undefined, NaN/Infinity, Map, Set and Identity deterministically and never throws", () => {
      expect(fastPathKey(42n)).toBe("n:42");
      expect(fastPathKey(42n)).not.toBe(fastPathKey(42));
      expect(fastPathKey(42n)).not.toBe(fastPathKey("42"));
      expect(fastPathKey(undefined)).not.toBe(fastPathKey(null));
      expect(fastPathKey(Infinity)).not.toBe(fastPathKey(null));
      expect(fastPathKey(Infinity)).not.toBe(fastPathKey(undefined));
      expect(fastPathKey(NaN)).not.toBe(fastPathKey(null));

      // Map & Set are canonical regardless of insertion order
      expect(
        fastPathKey(
          new Map<unknown, unknown>([
            ["b", 2n],
            ["a", 1n],
          ]),
        ),
      ).toBe(
        fastPathKey(
          new Map<unknown, unknown>([
            ["a", 1n],
            ["b", 2n],
          ]),
        ),
      );
      expect(fastPathKey(new Set<unknown>([3n, "x", undefined]))).toBe(
        fastPathKey(new Set<unknown>([undefined, 3n, "x"])),
      );

      // Identity objects serialize by hex string
      expect(fastPathKey(idObj("abcdef"))).toBe(fastPathKey(idObj("abcdef")));
      expect(fastPathKey(idObj("abcdef"))).not.toBe(
        fastPathKey(idObj("123456")),
      );

      // radiationNoticeKey distinguishes Infinity vs undefined vs finite failsInS
      const radInf = radiationNoticeKey({
        kind: "hazard",
        title: "Radiation of Bosona",
        stage: "holds",
        failsInS: Infinity,
        startsAtMs: 1000,
      });
      const radUndef = radiationNoticeKey({
        kind: "hazard",
        title: "Radiation of Bosona",
        stage: "holds",
        failsInS: undefined,
        startsAtMs: 1000,
      });
      expect(radInf).not.toBeNull();
      expect(radUndef).not.toBeNull();
      expect(radInf).not.toBe(radUndef);

      // Cycles, functions, symbols and throwing getters return null (never throw)
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      expect(fastPathKey(cyclic)).toBeNull();
      expect(fastPathKey(() => {})).toBeNull();
      expect(fastPathKey(Symbol("s"))).toBeNull();
      const throwing = {};
      Object.defineProperty(throwing, "bad", {
        enumerable: true,
        get() {
          throw new Error("getter exploded");
        },
      });
      expect(fastPathKey(throwing)).toBeNull();
      // Null keys NEVER match each other, forcing a full App run.
      expect(fastPathKeysMatch(null, null)).toBe(false);
    });

    it("handles a real airlock cycle in both directions with bigint endsMicros through both key makers and the fast path", () => {
      const catalog = defaultPrefabComponentCatalog();
      const wren = prefabById("fed.s.wren")!;
      const logic = shipLogicModel(wren, catalog)!;
      const [inX, inY] = logic.panels.find(
        (p) => p.deviceId === "btn-lock-in",
      )!.front;
      const [hallX, hallY] = logic.panels.find(
        (p) => p.deviceId === "btn-hall",
      )!.front;

      for (const direction of [
        {
          state: "depressurising" as const,
          phase: "Depressurising",
          endsMicros: 1_700_000_003_000_000n,
        },
        {
          state: "pressurising" as const,
          phase: "Pressurising",
          endsMicros: 1_700_000_006_000_000n,
        },
      ]) {
        const controller = {
          key: "ship-1/lock",
          shipId: "ship-1",
          deviceId: "lock",
          kind: "airlock-controller",
          state: direction.state,
          light: "amber",
          open: false,
          endsMicros: direction.endsMicros,
          pressedMicros: 0n,
        } satisfies ShipLogicRow & { key: string };
        const atmosphere = [
          {
            shipId: "ship-1",
            compartmentId: "hold",
            pressureKpa: 42.5,
            breathable: false,
            updatedMicros: 10n,
          },
        ];
        const f = makeFixture({
          seated: false,
          logicModel: logic,
          logicShipId: "ship-1",
          logicRows: [controller],
        });
        f.characters[0] = {
          ...f.characters[0]!,
          localX: inX,
          localY: inY,
        };
        f.ctx.actor = f
          .characters[0] as unknown as MovementSyncContext["actor"];
        f.live.current.actor = f.ctx.actor;
        f.db.ownShipAtmosphere = table(atmosphere);

        const aboardPoint = [inX, inY] as const;
        const readout = airlockReadout({
          visit: f.ctx.constructionVisit,
          actor: f.characters[0],
          body: undefined,
          action: logicButtonAction({
            shipId: "ship-1",
            logic,
            aboard: aboardPoint,
            rows: [controller],
          }),
          logic,
          rows: [controller],
          atmosphere,
          native: [],
        });
        expect(readout?.phase).toBe(direction.phase);
        expect(readout?.cycle?.endsMicros).toBe(direction.endsMicros);

        // Both shipPromptKey and stationPromptKey accept bigint values safely.
        const initialShipKey = shipPromptKey(
          airlockNotice([controller], "ship-1", logic, aboardPoint),
          logicButtonAction({
            shipId: "ship-1",
            logic,
            aboard: aboardPoint,
            rows: [controller],
          }),
          readout,
          "eva",
        );
        expect(initialShipKey).not.toBeNull();
        expect(
          stationPromptKey(
            {
              near: [{ sort: "door", id: "airlock-1" }],
              call: () => undefined,
              door: () => ({
                id: "door",
                verb: "door",
                label: "Open door",
                distanceM: 0.8,
                reachM: 2.0,
                run: {
                  kind: "place",
                  objectId: "airlock-1",
                  action: "cycle",
                  revision: direction.endsMicros,
                },
              }),
              scene: {
                lifts: [],
                doors: [{ wayId: "airlock-1" }],
              },
            } as unknown as Parameters<typeof stationPromptKey>[0],
            {
              stationId: "station-1",
              hatchId: "airlock-1",
              label: "Go out into space",
              refusal:
                direction.state === "depressurising"
                  ? "The air goes out"
                  : "The air comes back",
            },
          ),
        ).not.toBeNull();

        f.ctx.shipPromptKey = initialShipKey;
        f.live.current.uiState = {
          ...f.live.current.uiState,
          airlock: readout,
        };
        const onError = vi.fn();
        const sync = createMovementSync(undefined, { onError });
        sync.capture(f.ctx);

        // Small step inside the chamber during the cycle succeeds on the fast path
        // and leaves uiState.airlock untouched so HUD countdown ticks smoothly.
        f.characters[0] = {
          ...f.characters[0]!,
          localX: inX + 0.05,
          localY: inY,
        };
        expect(sync.tryHandle(new Set(["ownCharacters"]))).toBe(true);
        expect(onError).not.toHaveBeenCalled();
        expect(f.live.current.uiState.airlock?.cycle?.endsMicros).toBe(
          direction.endsMicros,
        );
        expect(
          airlockCountdown(
            f.live.current.uiState.airlock?.cycle,
            Number(direction.endsMicros) - 2_500_000,
          ),
        ).toBe("2.5 s");
        expect(
          airlockCountdown(
            f.live.current.uiState.airlock?.cycle,
            Number(direction.endsMicros) - 2_400_000,
          ),
        ).toBe("2.4 s");

        // Stepping out of the chamber changes shipPromptKey and runs full App immediately.
        f.characters[0] = {
          ...f.characters[0]!,
          localX: hallX,
          localY: hallY,
        };
        expect(sync.tryHandle(new Set(["ownCharacters"]))).toBe(false);
        expect(onError).not.toHaveBeenCalled();

        // Changing endsMicros (e.g. sealing 0n -> active deadline) changes shipPromptKey.
        const sealingKey = shipPromptKey(
          undefined,
          undefined,
          { ...readout!, cycle: { ...readout!.cycle!, endsMicros: 0n } },
          "eva",
        );
        expect(sealingKey).not.toBeNull();
        expect(sealingKey).not.toBe(initialShipKey);
      }
    });

    it("falls back to full App without throwing when a key getter throws", () => {
      const brokenAirlock = {};
      Object.defineProperty(brokenAirlock, "phase", {
        enumerable: true,
        get() {
          throw new Error("bad airlock getter");
        },
      });
      expect(
        shipPromptKey(
          undefined,
          undefined,
          brokenAirlock as unknown as Parameters<typeof shipPromptKey>[2],
          "eva",
        ),
      ).toBeNull();

      const brokenWays = {
        near: [{ sort: "link" as const, id: "lift-1" }],
        call: () => {
          throw new Error("bad call getter");
        },
        door: () => undefined,
        scene: { lifts: [], doors: [] },
      } as unknown as Parameters<typeof stationPromptKey>[0];
      expect(stationPromptKey(brokenWays, undefined)).toBeNull();

      // When a captured key is null (key could not be made), fast path falls back to full App.
      const f = makeFixture({ seated: false, shipPromptKey: null });
      const onError = vi.fn();
      const sync = createMovementSync(undefined, { onError });
      sync.capture(f.ctx);
      f.characters[0] = { ...f.characters[0]!, localX: 1.5 };
      expect(sync.tryHandle(new Set(["ownCharacters"]))).toBe(false);
      expect(onError).not.toHaveBeenCalled();
    });

    it("checks empty fast-path tables via count() without creating iterators", () => {
      const f = makeFixture({ seated: true });
      const emptyIter = vi.fn(() => [].values());
      const emptyCount = vi.fn(() => 0n);
      const db = f.ctx.connection!.db as unknown as Record<string, unknown>;
      for (const name of [
        "ownEvaTetherLinks",
        "visibleEvaTetherLinks",
        "visibleEvaBodies",
        "visibleMiningBeams",
        "ownTractorBeamLinks",
        "visibleTractorBeamLinks",
        "ownPassengerVisit",
      ]) {
        db[name] = { count: emptyCount, iter: emptyIter };
      }
      const sync = createMovementSync();
      sync.capture(f.ctx);
      f.ships[0] = { ...f.ships[0]!, x: 105, tick: 11n };
      expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
      expect(emptyCount).toHaveBeenCalled();
      expect(emptyIter).not.toHaveBeenCalled();
    });
  });
});
