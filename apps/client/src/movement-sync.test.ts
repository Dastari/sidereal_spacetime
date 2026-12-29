import { describe, expect, it, vi } from "vitest";
import {
  createMovementSync,
  type LiveMotionState,
  type MovementSyncContext,
} from "./movement-sync";
import { createAutopilot, createShipRoute } from "./autopilot";
import { createCrewWork } from "./crew-work";
import type { GameUIState } from "@sidereal/canvas-ui";
import type { SceneState } from "@sidereal/render";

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
      locationRevision: "1",
      localX: 3,
      localY: 4,
      standingElevationM: 0,
      connected: true,
      sprinting: false,
      dead: false,
      operatorPoseState: "",
      operatorSnapshot: undefined,
    },
  ];
  const drones = [
    {
      id: "drone-1",
      droneType: "watch",
      level: 1,
      deck: 0,
      x: 5,
      y: 6,
      yaw: 0,
      aim: 0,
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
      paint: "fed",
      signal: "",
      notice: "",
    },
  ];
  const propellant = [{ shipId: "ship-1", remainingL: 120, capacityL: 200 }];
  const afterburner = [
    {
      shipId: "ship-1",
      requested: false,
      active: false,
      locked: false,
      heat: 0.2,
    },
  ];
  const actuators = [
    {
      id: "act-1",
      shipId: "ship-1",
      placedObjectId: "eng-1",
      x: 0,
      y: -5,
      nozzleX: 0,
      nozzleY: -6,
      height: 0,
      exhaustX: 0,
      exhaustY: -1,
      throttle: 0.5,
    },
  ];
  const shields = [
    {
      key: "ship-1:0",
      shipId: "ship-1",
      sector: 0,
      chargeHp: 80,
      capacityHp: 100,
      rechargePerS: 5,
      powered: true,
      rechargeAtMicros: 0n,
      updatedMicros: 100n,
    },
  ];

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
    ownAfterburner: table(afterburner),
    ownAuthoredFlightActuators: table(actuators),
    ownShipShields: table(shields),
    ownShipPower: table(
      [
        {
          shipId: "ship-1",
          instanceRevision: 1n,
          corePowered: true,
          brownout: false,
          generationW: 1000,
          demandW: 400,
          energyJ: 5000,
        },
      ],
      "shipId",
    ),
    ownShipTanks: table([]),
    ownShipRadiation: table([]),
    visibleShipDockingLinks: table([]),
    ownShipDockingLinks: table([]),
    visibleEvaTetherLinks: table([]),
    ownEvaTetherLinks: table([]),
    visibleEvaBodies: table([]),
    visibleMiningBeams: table([]),
    ownTractorBeamLinks: table([]),
    visibleTractorBeamLinks: table([]),
    ownEvaBody: table([]),
    ownStationVisit: table([]),
    ownStationBerth: table([], "shipId"),
    visibleStations: table([], "stationId"),
    visibleOwnStations: table([]),
    visibleTransitGates: table([]),
    visibleShipMotion: table([], "shipId"),
    nearbyFieldAsteroids: table([]),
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
    ownScreenFeeds: table([]),
    visibleScreenPeople: table([]),
    visibleScreenLooks: table([]),
    ownStationMaps: table([], "stationId"),
    visibleSalvageContainers: table([], "id"),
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
        factions: {
          rows: [],
          sentinel: { factionId: "fed", x: 100, y: 1200, distanceM: 1000 },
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
  const liveMotion: { current: LiveMotionState } = { current: {} };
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
    shipRadiusM: 20,
    stationRows: [],
    sharedSystemId: "sys-1",
    stationHere: undefined,
    stationVisit: undefined,
    stationNow: undefined,
    stationRoom: undefined,
    placeLook: "plain",
    windowColours: true,
    stationWayLit: undefined,
    onStationWays: false,
    lawStage: "",
    servicePanel: "",
    suitedForAirlock: false,
    hatches: undefined,
    constructionVisit: {
      characterId: "char-1",
      instanceId: "ship-1",
      deckId: "deck-1",
    },
    constructionDocumentJson: undefined,
    constructionInstanceRevision: 1n,
    shipPower: {
      shipId: "ship-1",
      instanceRevision: 1n,
      corePowered: true,
      brownout: false,
      generationW: 1000,
      demandW: 400,
      energyJ: 5000,
    } as unknown as MovementSyncContext["shipPower"],
    helmStores: undefined,
    allStores: undefined,
    roomLights: "normal",
    logicModel: null,
    logicShipId: "ship-1",
    logicRows: [],
    helmStation: undefined,
    helmHere: false,
    authoredFlightAdmitted: true,
    hasFires: false,
    hasTroubles: false,
    hasAbilityCues: false,
    questTarget: { kind: "helm" },
    questWayRef: { current: {} },
    hasBerthWay: false,
    chartedFields: [],
    platform: undefined,
    boardingKey: "",
    lastInside: undefined,
    seenInside: new Map(),
    job: undefined,
    systemPlaces: { bodies: [], fields: [] },
    spaceZones: undefined,
    knownSpaceHazards: [],
    radiationNoticeKey: "",
    airlockNoticeKey: "",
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
      shield: 0.8,
    } as unknown as MovementSyncContext["worldSoundOptions"],
    live,
    liveMotion,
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
    ships,
    characters,
    crew,
    drones,
    propellant,
    afterburner,
    actuators,
    shields,
    live,
    sceneState,
    updateView,
    updateGui,
    worldSound,
    baseTipsHere,
  };
}

describe("createMovementSync", () => {
  it("delivers pure ownShips motion straight to scene, audio and HUD without App rerender", () => {
    const sync = createMovementSync();
    const f = makeFixture();
    sync.capture(f.ctx);

    f.ships[0] = {
      ...f.ships[0]!,
      x: 130,
      y: 240,
      vx: 30,
      vy: 40,
      heading: Math.PI / 2,
      omega: 0.1,
      tick: 11n,
    };

    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(true);
    expect(f.updateView).toHaveBeenCalledTimes(1);
    expect(f.updateGui).toHaveBeenCalledTimes(1);
    expect(f.worldSound).toHaveBeenCalledTimes(1);
    expect(f.sceneState.current.x).toBe(130);
    expect(f.sceneState.current.y).toBe(240);
    expect(f.sceneState.current.vx).toBe(30);
    expect(f.sceneState.current.vy).toBe(40);
    expect(f.sceneState.current.flightStamp?.tick).toBe(11n);
    expect(f.live.current.uiState.speed).toBeCloseTo(50);
    expect(f.live.current.uiState.heading).toBeCloseTo(90);
    expect(f.live.current.uiState.factions?.sentinel?.distanceM).toBeCloseTo(
      Math.hypot(30, 960),
    );
    expect(f.live.current.tipsHere).not.toBe(f.baseTipsHere);
  });

  it("falls back to App when a ship row changes structurally or non-movement tables arrive", () => {
    const sync = createMovementSync();
    const f = makeFixture();
    sync.capture(f.ctx);

    // Non-movement alarm/vitals table must always run App immediately.
    expect(sync.tryHandle(new Set(["ownShips", "ownIncomingMissiles"]))).toBe(
      false,
    );
    expect(sync.tryHandle(new Set(["ownCharacterVitals"]))).toBe(false);

    // Renaming a ship is a structural change -> must run App.
    f.ships[0] = { ...f.ships[0]!, name: "Renamed" };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(false);
    expect(f.updateGui).not.toHaveBeenCalled();
  });

  it("stays disarmed while a full React render is pending", () => {
    const sync = createMovementSync();
    const f = makeFixture();
    sync.capture(f.ctx);
    sync.disarm();

    f.ships[0] = { ...f.ships[0]!, x: 110 };
    expect(sync.tryHandle(new Set(["ownShips"]))).toBe(false);
  });

  it("handles continuous propellant, afterburner heat, actuators and shields, but falls back on state edges", () => {
    const sync = createMovementSync();
    const f = makeFixture();
    sync.capture(f.ctx);

    f.propellant[0] = { ...f.propellant[0]!, remainingL: 118 };
    f.afterburner[0] = { ...f.afterburner[0]!, heat: 0.35 };
    f.actuators[0] = { ...f.actuators[0]!, throttle: 0.9 };
    f.shields[0] = { ...f.shields[0]!, chargeHp: 85, updatedMicros: 200n };

    expect(
      sync.tryHandle(
        new Set([
          "ownShipPropellant",
          "ownAfterburner",
          "ownAuthoredFlightActuators",
          "ownShipShields",
          "visibleShipExhaust",
        ]),
      ),
    ).toBe(true);
    expect(f.live.current.uiState.shipHud?.propellant?.remainingL).toBe(118);
    expect(f.live.current.uiState.shipHud?.afterburner?.heat).toBe(0.35);
    expect(f.live.current.uiState.shipHud?.shields?.[0]?.chargeHp).toBe(85);
    expect(f.sceneState.current.flightActuators?.[0]?.throttle).toBe(0.9);

    // Afterburner active edge -> must run App for engineRedline & audio.
    f.afterburner[0] = { ...f.afterburner[0]!, active: true };
    expect(sync.tryHandle(new Set(["ownAfterburner"]))).toBe(false);

    // Running out of fuel -> must run App for stranded state.
    f.afterburner[0] = { ...f.afterburner[0]!, active: false };
    f.propellant[0] = { ...f.propellant[0]!, remainingL: 0 };
    expect(sync.tryHandle(new Set(["ownShipPropellant"]))).toBe(false);
  });

  it("delivers on-foot character walk, crew movement and drone patrols directly, but falls back on structural changes", () => {
    const sync = createMovementSync();
    const f = makeFixture({ seated: false });
    sync.capture(f.ctx);

    f.characters[0] = {
      ...f.characters[0]!,
      localX: 2.5,
      localY: 3.5,
      sprinting: true,
    };
    f.crew[0] = { ...f.crew[0]!, localX: 6.0, localY: 7.0 };
    expect(
      sync.tryHandle(new Set(["ownCharacters", "currentInteriorCrew"])),
    ).toBe(true);
    expect(f.sceneState.current.localX).toBe(2.5);
    expect(f.sceneState.current.localY).toBe(3.5);
    expect(f.sceneState.current.sprinting).toBe(true);
    expect(f.sceneState.current.crewmates?.[0]?.localX).toBe(6.0);
    expect(f.live.current.tipsHere).not.toBe(f.baseTipsHere);

    // Crewmate dies -> structural change -> must run App.
    f.crew[0] = { ...f.crew[0]!, dead: true };
    expect(sync.tryHandle(new Set(["currentInteriorCrew"]))).toBe(false);

    // Drone notice changes -> non-motion change -> must run App.
    f.crew[0] = { ...f.crew[0]!, dead: false };
    f.drones[0] = { ...f.drones[0]!, notice: "alert" };
    expect(sync.tryHandle(new Set(["visibleDrones"]))).toBe(false);

    // Character switches ship -> structural change -> must run App.
    f.drones[0] = { ...f.drones[0]!, notice: "" };
    f.characters[0] = { ...f.characters[0]!, shipId: "station-1" };
    expect(sync.tryHandle(new Set(["ownCharacters"]))).toBe(false);
  });

  it("handles station sprint tables (doors, maps, screen feeds, quiet crew/drone churn) directly and falls back on drone alerts", () => {
    const sync = createMovementSync();
    const f = makeFixture({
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
    sync.capture(f.ctx);

    // Map discovery + security camera feeds + door updates + new quiet crew/drone in sight
    f.crew.push({
      ...f.crew[0]!,
      characterId: "char-3",
      name: "Passerby",
      localX: 12,
      localY: 14,
    });
    f.drones.push({
      ...f.drones[0]!,
      id: "drone-2",
      x: 20,
      y: 20,
      notice: "",
      signal: "",
      shotSequence: 0,
    });
    expect(
      sync.tryHandle(
        new Set([
          "ownScreenFeeds",
          "visibleScreenPeople",
          "currentInteriorCrew",
          "visibleCrewPresentation",
          "visibleDrones",
        ]),
      ),
    ).toBe(true);
    expect(f.sceneState.current.drones?.length).toBe(2);

    // Map discovery falls back so tactical station map refreshes immediately.
    expect(sync.tryHandle(new Set(["ownStationMaps"]))).toBe(false);

    // Alerting drone entering sight must fall back to App immediately!
    f.drones.push({
      ...f.drones[0]!,
      id: "drone-3",
      notice: "Stop",
      signal: "warn",
    });
    expect(sync.tryHandle(new Set(["visibleDrones"]))).toBe(false);
  });

  it("updates ship power demand/generation directly and falls back on brownout or tank inspection", () => {
    const f = makeFixture();
    const sync = createMovementSync();
    sync.capture(f.ctx);

    const powerRow = [...f.ctx.connection!.db.ownShipPower.iter()][0] as {
      demandW: number;
      generationW: number;
      brownout: boolean;
    };
    powerRow.demandW = 650;
    expect(sync.tryHandle(new Set(["ownShipPower", "ownShipTanks"]))).toBe(
      true,
    );
    expect(f.live.current.uiState.shipHud?.grid?.demandW).toBe(650);

    // Brownout edge must fall back immediately so effects/notices update.
    powerRow.brownout = true;
    expect(sync.tryHandle(new Set(["ownShipPower"]))).toBe(false);

    // Tank updates while inspecting a ship component fall back so details update.
    powerRow.brownout = false;
    f.ctx.selectedObject = "tank-1";
    sync.capture(f.ctx);
    expect(sync.tryHandle(new Set(["ownShipTanks"]))).toBe(false);
  });
});
