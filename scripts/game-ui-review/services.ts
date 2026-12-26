/** The game's own service windows over an invented connection, so their rows,
 * confirmations and refusals are the ones players see. `scene` picks the
 * situation; nothing here reaches a server. */
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { createFloor } from "@sidereal/sim/factory-floor";
import { advanceFloor, saveLine } from "@sidereal/sim/factory-line";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import {
  compileStationPower,
  freshStationPower,
  solveStationPower,
  stationBreakerId,
} from "@sidereal/sim/station-power";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { DbConnection } from "@sidereal/net";
import { shipToWorld } from "@sidereal/sim/eva";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { craneDesks } from "@sidereal/sim/crane-desk";
import { stationStructure } from "@sidereal/sim/station-structure";
import { openAtmosphereService } from "../../apps/client/src/atmosphere-service";
import { publishedExteriorModels } from "../../apps/client/src/eva";
import { openCraneService } from "../../apps/client/src/crane-service";
import { openEvaLinksService } from "../../apps/client/src/eva-links-service";
import { openEvaSuitService } from "../../apps/client/src/eva-suit-service";
import { openComponentControlService } from "../../apps/client/src/component-control-service";
import { openShipSystemsService } from "../../apps/client/src/ship-systems-service";

type Tables = Record<string, readonly object[]>;
function connect(data: Tables, reply: () => Promise<void>): DbConnection {
  const table = (name: string) => {
    const rows = data[name] ?? [];
    const own: Record<string, unknown> = {
      iter: () => rows.values(),
      count: () => BigInt(rows.length),
    };
    for (const change of ["Insert", "Update", "Delete"])
      own["on" + change] = own["removeOn" + change] = () => {};
    // Any other name is a key column.
    return new Proxy(own, {
      get: (_, key: string) =>
        own[key] ?? {
          find: (value: unknown) =>
            rows.find((row) => (row as Record<string, unknown>)[key] === value),
        },
    });
  };
  const named = <T>(make: (name: string) => T) =>
    new Proxy({}, { get: (_, name) => make(String(name)) });
  let applied = () => {};
  const subscription = {
    onApplied: (run: () => void) => ((applied = run), subscription),
    onError: () => subscription,
    subscribe: () => {
      if (data.loading === undefined) queueMicrotask(applied);
      return { isActive: () => true, unsubscribe() {} };
    },
  };
  return {
    isActive: true,
    db: named(table),
    reducers: named(() => reply),
    subscriptionBuilder: () => subscription,
  } as unknown as DbConnection;
}
/** `busy` never answers, `refused` answers as the server refuses. */
const answer = (scene: string) => () =>
  scene === "busy"
    ? new Promise<void>(() => {})
    : scene === "refused"
      ? Promise.reject(new Error("Ship compartment access denied."))
      : Promise.resolve();

const pilot = { id: "me", shipId: "a", connected: true };
const rooms = [
  ["bridge", 101.3, "none", true, false],
  ["port-corridor", 98.7, "none", true, false],
  ["cargo-hold", 62.4, "hypoxia", true, true],
  ["airlock", 9.3, "vacuum", false, true],
  ["engine-room", 100.9, "none", false, false],
] as const;
const atmosphere = (scene: string): Tables => ({
  ownCharacters: scene === "waiting" ? [] : [pilot],
  ownShips: [{ id: "a", name: "Wayfarer" }],
  ownShipAtmosphere:
    scene === "empty"
      ? []
      : rooms.map(([room, pressureKpa, severity, powered, vented], i) => ({
          id: "a:" + room,
          shipId: "a",
          compartmentId: room,
          pressureKpa,
          exposureSeverity: severity,
          breathable: severity === "none",
          powered,
          vented,
          revision: BigInt(i),
        })),
});

const worn = [
  ["suit-body", "uniform"],
  ["suit-helmet", "helmet"],
  ["suit-pack", "back"],
  ["suit-boots", "boots"],
].map(([id, equipmentSlot]) => ({
  definitionId: "wardrobe-" + id,
  equipmentSlot,
  containerId: "",
}));
const suit = (scene: string): Tables => {
  const missing = scene === "missing";
  const low = scene === "outside";
  return {
    ownCharacters: [pilot],
    ownEvaBody: low ? [{ characterId: "me" }] : [],
    ownEvaSuit:
      scene === "waiting"
        ? []
        : [
            {
              characterId: "me",
              revision: 5n,
              oxygenLitres: low ? 14.2 : 82.6,
              powerJ: low ? 31_000 : 152_000,
              propellantKg: low ? 1.4 : 6.2,
              helmetSealed: scene !== "open",
              sealIntegrity: low ? 0.1 : 0.96,
              maglockActive: false,
              maglockRequested: scene !== "open",
            },
          ],
    ownInventoryState: [{ revision: 1n, pocketsId: "pockets" }],
    ownInventoryItems: missing ? worn.slice(0, 1) : worn,
    ownInventoryContainers: [{ id: "pockets", carried: true, name: "Pockets" }],
    ownReachableCargoItems: [
      { containerId: "locker", definitionId: "wardrobe-suit-pack" },
      { containerId: "locker", definitionId: "wardrobe-suit-helmet" },
    ],
    ownReachableCargoContainers: [{ id: "locker", name: "Suit locker" }],
  };
};

function links(scene: string): Tables {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.s.petrel-fleet")!;
  const exterior = {
    publishedExteriorAssetId: "prefab:" + doc.id,
    appearanceRevision: BigInt(doc.revision),
  };
  const model = publishedExteriorModels(
    exterior.publishedExteriorAssetId,
    exterior.appearanceRevision,
  )!;
  const entry = model.eva.entries.find((e) => e.airlock)!;
  const place = { serverTick: 20n, systemId: "sol" };
  const ship = {
    ...place,
    shipId: "a",
    x: 345678.5,
    y: -333444.25,
    heading: 1.2,
    vx: 2,
    vy: 3,
    omega: 0,
  };
  const partner = {
    ...place,
    shipId: "b",
    ...computeDockedPoseB(ship, entry, entry),
  };
  const [x, y] = shipToWorld(partner, entry.outside);
  const eva = scene === "tether";
  const dock = {
    id: "coupling",
    shipAId: "b",
    entryAId: entry.id,
    shipBId: "a",
    entryBId: entry.id,
    state: scene === "request" ? "requested" : "docked",
    systemId: "sol",
    revision: 3n,
    sealPressurized: true,
  };
  return {
    ownCharacters: [pilot],
    ownWorldAdmission: [
      { characterId: "me", shipId: "a", systemId: "sol", revision: 1n },
    ],
    ownCharacterVitals: [{ characterId: "me", state: "active" }],
    ownConstructionInstances: [{ id: "a", revision: 6n }],
    ownConstructionLocation: [
      { characterId: "me", instanceId: "a", visitId: "visit" },
    ],
    ownAuthoredFlights: [
      {
        shipId: "a",
        revision: 5n,
        flightAdmitted: true,
        active: true,
        seatState: "seated",
      },
    ],
    ownShips: [{ id: "a", name: "Wayfarer" }],
    visibleShipMotion: [ship, partner],
    visibleShipDescriptions: [
      { ...exterior, shipId: "a", displayName: "Wayfarer" },
      { ...exterior, shipId: "b", displayName: "Northwind" },
    ],
    visibleShipLogic: [
      {
        shipId: "b",
        deviceId: model.logic!.doors.find((d) => d.doorId === entry.id)!
          .deviceId,
        kind: "door",
        open: true,
      },
    ],
    ownPassengerGrants: [],
    ownDockedBoardingRequests:
      scene === "docked"
        ? [
            {
              id: "board",
              linkId: "coupling",
              isIncoming: true,
              requesterCharacterId: "c41f22b0",
              requesterName: "Bea Lindqvist",
              sourceShipId: "b",
              targetShipId: "a",
              expiresMicros: 2_000_000n,
              revision: 4n,
            },
          ]
        : [],
    ownEvaBody: eva
      ? [
          {
            ...place,
            characterId: "me",
            visitId: "visit",
            anchorShipId: "b",
            x,
            y,
            localX: 0,
            localY: 0,
          },
        ]
      : [],
    visibleEvaBodies: eva
      ? [{ ...place, characterId: "bea", name: "Bea Lindqvist", x: x + 1, y }]
      : [],
    ownEvaTetherLinks: eva
      ? [
          {
            id: "me",
            sourceCharacterId: "me",
            targetKind: "eva_body",
            targetId: "bea",
            mode: "tow",
            maxLengthM: 20,
            revision: 9n,
            systemId: "sol",
          },
        ]
      : [],
    ownShipDockingLinks: scene === "free" || eva ? [] : [dock],
  };
}

function systems(scene: string, prefab = "fed.s.wren"): Tables {
  const document = prefabById(prefab)!;
  const catalog = defaultPrefabComponentCatalog().revision;
  const reactor = document.mounts.find((m) =>
    m.component.startsWith("reactor."),
  )!;
  const drives = document.mounts.filter((m) =>
    /drive|engine|thruster/.test(m.component),
  );
  const damaged = scene === "damaged";
  return {
    ...(scene === "loading" ? { loading: [] } : {}),
    ownCharacters: [pilot],
    ownShips: [{ id: "a", name: "Wayfarer" }],
    ownConstructionInstances: [
      {
        id: "a",
        revision: 6n,
        documentJson: JSON.stringify({ prefab: { document, catalog } }),
      },
    ],
    ownAuthoredFlights: [{ shipId: "a", revision: 5n, lifecycle: "active" }],
    ownAuthoredFlightPowerFittings: [
      ["mount-main-c", true],
      ["mount-main-c#reverser", true],
      ["mount-main-p", !damaged],
      ["mount-rcs-bow-p#aft", true],
      ["mount-rcs-bow-p#starboard", true],
      ["mount-rcs-stern-s#fore", false],
    ].map(([sourceDeviceId, powered], i) => ({
      shipId: "a",
      kind: "actuator",
      placedObjectId: "fitting-" + i,
      sourceDeviceId,
      powered,
    })),
    ownShipComponentDamage: damaged
      ? [
          {
            shipId: "a",
            objectId: "mount:" + reactor.id,
            componentId: reactor.component,
            performance: 0.35,
            state: "degraded",
          },
        ]
      : [],
    ownShipPower: [
      {
        shipId: "a",
        instanceRevision: 6n,
        brownout: damaged,
        corePowered: true,
        generationW: damaged ? 210_000 : 940_000,
        demandW: 612_000,
      },
    ],
    ownShipServiceRoutes: [
      ...drives.slice(0, 3).map((m) => m.id),
      ...document.mounts.slice(0, 2).map((m) => m.id),
    ].map((id, i) => ({
      shipId: "a",
      fromNodeId: "mount:" + reactor.id,
      toNodeId: "mount:" + id,
      networkKind: i % 2 ? "data" : "power",
      severed: damaged && i === 1,
    })),
    visibleShipExhaust: [],
    ownShipCargoContainers: [
      ["1", "Forward locker", 6, 4, 80, 5, 1],
      ["2", "Main hold", 12, 8, 2400, -3, 0],
    ].map(([id, label, gridWidth, gridHeight, maxMassKg, x, y]) => ({
      shipId: "a",
      id,
      label,
      gridWidth,
      gridHeight,
      maxMassKg,
      x,
      y,
      deckId: "main",
    })),
  };
}

/** A line at work, a room with an open vent and the wired doors. `dark`: on the
 * battery, so production waits. */
function aboard(document: ShipPrefabDocumentV1, dark: boolean): Tables {
  const design = lineDesign("bastion-iron")!,
    floor = createFloor(
      manufacturingCatalog(),
      design.layout,
      design.orders,
      Object.fromEntries(
        design.crates.map(({ store, lanes }) => [
          store,
          {
            stock: { ...(store === "ore" && { "iron-ore": 400 }) },
            capacity: 1200,
            lanes,
          },
        ]),
      ),
    );
  if (dark) floor.state.powered = false;
  advanceFloor(floor, 2000);
  const [x, y] = design.origin;
  return {
    ownCharacters: [{ ...pilot, localX: x + 4, localY: y + 6 }],
    ownConstructionLocation: [{ characterId: pilot.id, deckId: "deck" }],
    ownConstructionDecks: [
      { id: "deck", instanceId: "a", sourceDeckId: "deck-0" },
    ],
    visibleFactoryLines: [
      {
        id: "a/" + design.id,
        instanceId: "a",
        deckId: "deck",
        designId: design.id,
        name: design.name,
        x,
        y,
        layoutJson: JSON.stringify(design.layout),
        stateJson: saveLine(floor),
        stockJson: JSON.stringify(floor.state.bins),
        savedMicros: BigInt(Date.now()) * 1000n,
        cratesJson: "{}",
        mayOrder: true,
        mayUse: true,
        paidJson: "{}",
      },
    ],
    ownShipAtmosphere: document.rooms.map((room, i) => ({
      id: "a:" + room.id,
      shipId: "a",
      compartmentId: room.id,
      pressureKpa: i === 3 ? 62.4 : 101.3,
      vented: i === 3,
      powered: true,
      breathable: i !== 3,
      exposureSeverity: i === 3 ? "hypoxia" : "none",
      revision: 0n,
      updatedMicros: 0n,
    })),
    visibleShipLogic: document.logic!.devices.map(({ id, kind }) => ({
      key: "a/" + id,
      shipId: "a",
      deviceId: id,
      kind,
      state: kind === "airlock-controller" ? "pressurised" : "closed",
      light: "off",
      open: false,
      endsMicros: 0n,
      pressedMicros: 0n,
    })),
  };
}
/** At a console of the ship: every machine with its switch. */
function shipPanel(scene: string): Tables {
  const large = scene.startsWith("line"),
    data = systems(scene, large ? "fed.l.bastion" : undefined);
  const [instance] = data.ownConstructionInstances as {
    documentJson: string;
  }[];
  const { document } = JSON.parse(instance!.documentJson).prefab as {
    document: ShipPrefabDocumentV1;
  };
  return {
    ...data,
    ...(large ? aboard(document, scene === "line-dark") : {}),
    ownShipServiceRoutes: [],
    ownShipPower: [{ ...(data.ownShipPower![0] as object), energyJ: 5e7 }],
    ownShipPowerDevices: document.mounts.map(({ id }) => ({
      shipId: "a",
      mountId: "mount:" + id,
      running: true,
      energyJ: 5e7,
    })),
    ownShipSwitches: document.mounts.map(({ id }, i) => ({
      shipId: "a",
      mountId: id,
      deviceId: "device-" + id,
      reachable: false,
      atConsole: scene !== "away",
      enabled: i !== 3,
      revision: 0n,
    })),
  };
}
/** Keystone with a switched off pump, a cut line and an open breaker. */
function stationPanel(scene: string): Tables {
  const net = compileStationPower(KEYSTONE_PLAN, KEYSTONE_SERVICES),
    fresh = freshStationPower(net),
    trouble = scene !== "station-fine",
    faults = trouble
      ? [
          { kind: "off", id: "pump-3" },
          { kind: "off", id: stationBreakerId("market") },
          {
            kind: "cut",
            id: KEYSTONE_SERVICES.routes.find(
              (r) => r.channel === "power" && r.to === "shield-2",
            )!.id,
          },
        ]
      : [],
    of = (kind: string) =>
      new Set(faults.filter((f) => f.kind === kind).map((f) => f.id)),
    solve = solveStationPower(net, {
      ...fresh,
      off: of("off"),
      cut: of("cut"),
    });
  return {
    visibleStations: [
      {
        stationId: "keystone",
        planId: KEYSTONE_PLAN.id,
        planRevision: KEYSTONE_PLAN.revision,
      },
    ],
    ownStationPower: [
      {
        stationId: "keystone",
        revision: 1n,
        solvedMicros: 1_000_000n,
        generationW: solve.generationW,
        availableW: solve.availableW,
        demandW: solve.demandW,
        devices: KEYSTONE_SERVICES.equipment.map(({ id }) => ({
          energyJ: 0,
          rateW: 0,
          running: false,
          ...solve.devices.get(id),
          id,
          supply: solve.supply[id] ?? 1,
        })),
        sections: [...solve.sections].map(([id, s]) => ({
          id,
          level: s.level,
          reason: s.reason ?? "",
          demandW: s.demandW,
          suppliedW: s.suppliedW,
        })),
        faults,
      },
    ],
  };
}

/** The desk of the crane in the factory hall: at work, waiting for people, off,
 * or read by a visitor who may not order. */
const cranes = (scene: string): Tables => ({
  visibleStationCranes: [
    {
      stationId: KEYSTONE_PLAN.id,
      craneId: "factory-bridge-crane",
      on: scene !== "off",
      powered: scene !== "dark",
      note: scene === "people" ? "people" : "",
      stage: scene === "off" ? "" : "carry",
      mayOrder: scene !== "visitor",
      ordersJson: JSON.stringify(
        KEYSTONE_PLAN.cranes?.find((c) => c.id === "factory-bridge-crane")
          ?.orders ?? [],
      ),
    },
  ],
});

const open = {
  atmosphere: [openAtmosphereService, atmosphere],
  "eva-suit": [openEvaSuitService, suit],
  "eva-links": [openEvaLinksService, links],
} as const;
export function openReviewService(
  id: string,
  scene: string,
  close: () => void,
  invalidate: () => void,
) {
  const reply = answer(scene);
  if (id === "ship-systems")
    return openShipSystemsService(connect(systems(scene), reply), {
      close,
      invalidate,
      error() {},
      canvas: () => document.querySelector("canvas"),
      openRepairStock() {},
    });
  if (id === "component-control") {
    const onStation = scene.startsWith("station");
    return openComponentControlService(
      connect(onStation ? stationPanel(scene) : shipPanel(scene), reply),
      {
        close,
        invalidate,
        onStation,
        // In front of the console in the reactor hall.
        station: () => (onStation ? { deck: 1, x: 174, y: 92.4 } : undefined),
        clock: () => 1000,
      },
    );
  }
  if (id === "crane") {
    const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
    return openCraneService(
      connect(cranes(scene), reply),
      craneDesks(station)[0]?.desk.id ?? "",
      { close, invalidate, station: () => station },
    );
  }
  const entry = open[id as keyof typeof open];
  return entry?.[0](connect(entry[1](scene), reply), close, invalidate);
}
