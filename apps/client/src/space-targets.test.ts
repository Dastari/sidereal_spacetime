import { expect, it, vi } from "vitest";
import {
  deliveryBerth,
  DELIVERY_SHIP,
} from "@sidereal/sim/station-delivery-ship";
import { shuttleVisits } from "@sidereal/sim/station-shuttles";
import { eligibleAttackCandidates } from "./attack-queue";
import { createDeliveryShips } from "./delivery-ships";
import type { DbConnection } from "@sidereal/net";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  NELCYNDA_V2,
} from "@sidereal/content/station-plan";
import {
  commsContacts,
  listTargets,
  placeAtPoint,
  readTargetId,
  stepTarget,
  targetAt,
  targetCourse,
  targetDetails,
  targetReadings,
  targetView,
  type Observer,
  type SystemPlaces,
} from "./space-targets";

const table = (key: string, rows: Record<string, unknown>[] = []) => ({
  iter: () => rows.values(),
  [key]: { find: (id: unknown) => rows.find((row) => row[key] === id) },
});
const from: Observer = {
  x: 0,
  y: 0,
  vx: 3,
  vy: 0,
  heading: 0,
  shipId: "mine",
  systemId: "s",
  pose: "helm",
};
const motion = (shipId: string, x: number, systemId = "s") => ({
  shipId,
  systemId,
  x,
  y: 0,
  vx: 0,
  vy: 4,
  heading: 0,
});
const planet = {
  id: "p",
  key: "p",
  name: "Planet",
  kind: "planet",
  appearance: "",
  radius: 30,
  heading: 0,
  x: 0,
  y: 9000,
  vx: 0,
  vy: 0,
};
const places: SystemPlaces = {
  bodies: [planet],
  fields: [
    {
      id: "f",
      name: "Field",
      at: [0, -9000],
      loops: [
        [
          [0, -5000],
          [100, -8000],
        ],
      ],
    } as unknown as SystemPlaces["fields"][number],
  ],
};
function world(change: Record<string, unknown> = {}) {
  const db = {
    ownCharacters: table("id", [{ id: "me", connected: true, shipId: "mine" }]),
    ownCharacterWallet: table("characterId"),
    visibleShipDescriptions: table("shipId"),
    visibleShipMotion: table("shipId", [
      motion("mine", 0),
      motion("other", 500),
      motion("elsewhere", 100, "t"),
    ]),
    visibleMissiles: table("id"),
    visibleTransitGates: table("gateId", [
      {
        gateId: "g",
        name: "Gate",
        look: "halves",
        systemId: "s",
        destinationGateId: "h",
        phase: "standby",
        activeShipId: "",
        x: 0,
        y: 3000,
        heading: 0,
      },
    ]),
    visibleStations: table("stationId", [
      {
        stationId: "k",
        name: "Keystone",
        planId: KEYSTONE_PLAN.id,
        planRevision: KEYSTONE_PLAN.revision,
        systemId: "s",
        x: 1200,
        y: 0,
        heading: 0,
      },
    ]),
    nearbyFieldAsteroids: table(
      "id",
      [40, 60, 80, 100, 120, 140].map((x) => ({
        id: "r" + x,
        systemId: "s",
        x,
        y: 0,
        radius: 6,
      })),
    ),
    visibleSalvageContainers: table("id"),
    ownTargetIntel: table("key"),
    ownScannerContacts: table("shipId"),
    ownPirateNotices: table("shipId"),
    ...change,
  };
  return { db } as unknown as DbConnection;
}

it("lists what is here, nearest first, with few rocks and never the own ship", () => {
  const { db } = world(),
    all = listTargets(db, from, places);
  expect(all).toEqual([
    "asteroid:r40",
    "asteroid:r60",
    "asteroid:r80",
    "asteroid:r100",
    "space:ship:other",
    "space:station:k",
    "space:gate:g",
    "space:field:f",
    "space:body:p",
  ]);
  for (const key of all) expect(readTargetId(key)).toBeDefined();
  expect(stepTarget(all, undefined, 1)).toBe(all[0]);
  expect(stepTarget(all, all.at(-1), 1)).toBe(all[0]);
  expect(stepTarget(all, all[0], -1)).toBe(all.at(-1));
  expect(stepTarget([], undefined, 1)).toBeUndefined();
});

it("puts who attacks first, then other ships, and leads there from scrap", () => {
  const order = (stage: string) =>
    listTargets(
      world({
        visibleShipMotion: table("shipId", [
          motion("mine", 0),
          motion("other", 500),
          motion("pirate", 900),
        ]),
        ownPirateNotices: table("shipId", [{ shipId: "pirate", stage }]),
      }).db,
      from,
      places,
    );
  const fight = order("attack");
  expect(fight.slice(0, 3)).toEqual([
    "space:ship:pirate",
    "space:ship:other",
    "asteroid:r40",
  ]);
  expect(order("warning")).toEqual(fight);
  expect(order("beaten")[0]).toBe("asteroid:r40");
  expect(stepTarget(fight, "asteroid:r60", 1, true)).toBe(fight[0]);
  expect(stepTarget(fight, fight[0], 1, true)).toBe(fight[1]);
});

it("puts whoever shot at the ship first, whatever its faction, then the enemies", () => {
  const order = (change: Record<string, unknown>) =>
    listTargets(
      world({
        visibleShipMotion: table("shipId", [
          motion("mine", 0),
          motion("near", 300),
          motion("raider", 700),
          motion("gunner", 900),
        ]),
        ownScannerContacts: table("shipId", [
          { shipId: "raider", sourceId: "mine", hostile: true, atWar: false },
        ]),
        ...change,
      }).db,
      from,
      places,
    ).slice(0, 3);
  const shot = (degrees: number, ms = 1000) => ({
    visibleShipMountTraces: table("key", [
      {
        shipId: "gunner",
        activatedMicros: BigInt(Date.now() - ms) * 1000n,
        localHeading: (degrees * Math.PI) / 180,
        distanceM: 900,
        hit: true,
      },
    ]),
  });
  const peace = ["raider", "asteroid:r40", "asteroid:r60"],
    names = (keys: string[]) => keys.map((k) => k.replace("space:ship:", ""));
  expect(names(order({}))).toEqual(peace);
  // It stands to the right and its shot goes left.
  expect(names(order(shot(90)))).toEqual(["gunner", "raider", "near"]);
  // At somebody else, or long ago.
  expect(names(order(shot(60)))).toEqual(peace);
  expect(names(order(shot(90, 9000)))).toEqual(peace);
  const missile = (vx: number, count: number) => ({
    visibleMissiles: table("id", [
      { id: "m", shipId: "gunner", systemId: "s", x: 400, y: 5, vx, vy: 0 },
    ]),
    ownIncomingMissiles: table("shipId", [{ shipId: "mine", count }]),
  });
  expect(order(missile(-200, 1))[0]).toBe("space:ship:gunner");
  expect(order(missile(200, 1))[0]).toBe("space:ship:raider");
  expect(order(missile(-200, 0))[0]).toBe("space:ship:raider");
});

it("loses what the server no longer shows", () => {
  const seen = world().db,
    hidden = world({
      visibleShipMotion: table("shipId", [motion("mine", 0)]),
    }).db;
  expect(targetAt(seen, "space:ship:other", from, places)).toBeDefined();
  expect(targetAt(hidden, "space:ship:other", from, places)).toBeUndefined();
  expect(targetAt(seen, "space:ship:elsewhere", from, places)).toBeUndefined();
  expect(targetAt(seen, "space:ship:mine", from, places)).toBeUndefined();
});

it("inspects moving players and NPCs without requiring a scan or making them attackable", () => {
  const ships = [motion("player", 170), motion("trader", 900)];
  const c = world({
    visibleShipMotion: table("shipId", ships),
    visibleShipTows: table("shipId"),
    visibleShipDescriptions: table("shipId", [
      {
        shipId: "player",
        displayName: "Horizon",
        publishedExteriorAssetId: "prefab:fed.s.wren-plan",
        appearanceRevision: 1n,
      },
    ]),
  });
  for (const ship of ships) {
    const key = "space:ship:" + ship.shipId;
    const card = targetDetails(c, key, from, places)!;
    expect(card.name).toBe(ship.shipId === "player" ? "Horizon" : "Contact");
    expect(card.vitals).toBeUndefined();
    expect(card.stats.every((s) => s.unknown)).toBe(true);
    ship.x += 10;
    expect(targetAt(c.db, key, from, places)?.x).toBe(ship.x);
  }
  expect(eligibleAttackCandidates(c.db, from)).toEqual([]);
  ships.shift();
  expect(targetDetails(c, "space:ship:player", from, places)).toBeUndefined();
});

it("keeps a delivery and visitor shuttle selectable only during their visible visit", () => {
  const day = Date.UTC(2026, 11, 25);
  const visit = shuttleVisits({ plan: KEYSTONE_PLAN }, day, day + 3600000)[1]!;
  vi.useFakeTimers({ now: visit.arrivesMs });
  try {
    const fit = deliveryBerth(KEYSTONE_PLAN, "supply", {
      taken: new Set(),
      closed: new Set(),
    })!;
    const row = {
      id: "load",
      stationId: "k",
      route: "supply",
      berthId: fit.berthId,
      ...fit.pose,
      arrivesMicros: BigInt(Date.now() + 30000) * 1000n,
      sentMicros: BigInt(Date.now()) * 1000n,
    };
    const c = world({
      ownStationVisit: table("characterId"),
      ownStationBerth: table("shipId"),
      visibleStationBerths: table("berthId"),
      visibleDeliveryShips: table("id", [row]),
    });
    const { store } = createDeliveryShips(
      {
        getSnapshot: () => ({ epoch: 1, shipMotion: [], shipDescription: [] }),
        subscribeTable: () => () => {},
        sampleShip: () => undefined,
      },
      () => c,
    );
    for (const [id, name] of [
      ["delivery:load", "Delivery ship"],
      ["shuttle:" + visit.id, "Visitor shuttle"],
    ] as const) {
      const key = "space:ship:" + id;
      expect(store.getSnapshot().shipMotion).toContainEqual({ shipId: id });
      const pose = store.sampleShip(id)!;
      expect(targetAt(c.db, key, from, places)).toMatchObject({
        x: pose.x,
        y: pose.y,
      });
      expect(
        targetAt(c.db, key, { ...from, systemId: "elsewhere" }, places),
      ).toBeUndefined();
      expect(targetDetails(c, key, from, places)).toMatchObject({
        name,
        stats: [],
        actions: [],
      });
      expect(targetReadings(c, key, from, places)[1]?.value).toBe("—");
      expect(
        targetView(c, key, {
          from,
          places,
          canFly: true,
          offers: [],
          request: { pending: false, error: "" },
        })?.rows,
      ).toEqual([]);
      expect(targetCourse(c.db, key, from, places)).toBeUndefined();
      expect(listTargets(c.db, from, places)).not.toContain(key);
    }
    expect(eligibleAttackCandidates(c.db, from)).toEqual([]);
    const key = "space:ship:delivery:load";
    const before = targetAt(c.db, key, from, places);
    vi.advanceTimersByTime(1000);
    expect(targetAt(c.db, key, from, places)).not.toEqual(before);
    row.berthId = "";
    expect(targetAt(c.db, key, from, places)).toBeUndefined();
    row.berthId = fit.berthId;
    vi.advanceTimersByTime(
      (30 + DELIVERY_SHIP.staySeconds + DELIVERY_SHIP.wayOutSeconds) * 1000,
    );
    expect(targetAt(c.db, key, from, places)).toBeUndefined();
    expect(
      targetAt(c.db, "space:ship:shuttle:" + visit.id, from, places),
    ).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it("reads no distance to the station that one is inside of", () => {
  const read = (inside?: string) =>
    targetReadings(world(), "space:station:k", from, places, undefined, inside)
      .length;
  expect(read()).toBe(3);
  expect(read("other")).toBe(3);
  expect(read("k")).toBe(0);
});

it("reads no distances on the way through hyperspace", () => {
  const db = world();
  const gate = [...db.db.visibleTransitGates.iter()][0]!;
  const read = (phase: string) =>
    targetReadings(
      world({
        visibleTransitGates: table("gateId", [
          { ...gate, activeShipId: from.shipId, phase },
        ]),
      }),
      "space:station:k",
      from,
      places,
    ).length;
  expect(read("charging")).toBe(3);
  expect(read("transit")).toBe(0);
});

it("reads the speed of a ship only with the telemetry of a strong scanner", () => {
  const speed = (tier: number) =>
    targetReadings(
      world({
        ownTargetIntel: table("key", [
          { key: "space:ship:other", sourceId: "mine", systemId: "s", tier },
        ]),
      }),
      "space:ship:other",
      from,
      places,
    )[1]!.value;
  expect(speed(2)).toBe("—");
  expect(speed(3)).toBe("5.0 m/s");
});

it("names each kind in a few words for the card, and of a strange ship nothing that is not known", () => {
  const details = (key: string, tier = 0) =>
    targetDetails(
      world({
        visibleShipDescriptions: table("shipId", [
          {
            ...{ shipId: "other", displayName: "Ship" },
            publishedExteriorAssetId: "prefab:fed.s.wren-plan",
            appearanceRevision: 1n,
          },
        ]),
        visibleShipTows: table("shipId"),
        ownTargetIntel: table("key", [
          { key: "space:ship:other", sourceId: "mine", systemId: "s", tier },
        ]),
      }),
      key,
      from,
      places,
    )!;
  const line = (key: string, tier?: number) => details(key, tier).brief!.line;
  // The card shows both as unknown: one of them missing would say something.
  const unknown = (tier: number) =>
    details("space:ship:other", tier)
      .stats.filter(({ unknown }) => unknown)
      .map(({ label }) => label);
  for (const tier of [0, 1])
    expect(unknown(tier)).toEqual(expect.arrayContaining(["Shields", "Hull"]));
  expect(line("space:ship:other")).toBe("Ship · not identified");
  expect(line("space:ship:other", 1)).toBe("Ship · not identified");
  expect(line("space:ship:other", 2)).toMatch(/^S · Wren/);
  expect(line("space:gate:g")).toMatch(/^Free · To /);
  expect(line("asteroid:r40")).toMatch(/^12 m · /);
  expect(line("space:field:f")).toBe("Asteroid field");
  expect(line("space:body:p")).toContain("Planet");
});

it("distinguishes gate entry from the distance to the gate itself (#2815)", () => {
  const approach = { distanceM: 2, speedMs: 0, offsetM: 1, text: "" };
  const read = (id: string) =>
    targetReadings(world(), id, from, places, approach).map((r) => r.value);
  expect(read("space:gate:g")).toEqual(["2 m to entry", "0.0 m/s", "1 m"]);
  expect(read("space:station:k")[0]).toBe("2 m");
  expect(targetReadings(world(), "space:gate:g", from, places)[0]?.value).toBe(
    "3.0 km",
  );
});

it("finds the station under a click, and stops beside a planet", () => {
  const { db } = world();
  const at = targetAt(db, "space:station:k", from, places)!;
  expect(placeAtPoint(db, "s", at, 0)).toBe("space:station:k");
  expect(placeAtPoint(db, "s", { x: 0, y: 3000 }, 0)).toBe("space:gate:g");
  expect(placeAtPoint(db, "s", { x: -4000, y: 0 }, 20)).toBeUndefined();
  expect(targetCourse(db, "space:body:p", from, places)).toEqual({
    x: 0,
    y: 9000 - 30 - 60,
  });
});

it("keeps the key for actions free of the autopilot, which has its own, and none on a spacewalk", () => {
  const c = world(),
    input = {
      from,
      places,
      canFly: true,
      offers: [],
      request: { pending: false, error: "" },
    };
  const gate = targetView(c, "space:gate:g", input)!;
  expect(gate.rows.map(({ id, allowed, key }) => [id, allowed, key])).toEqual([
    ["gate-open", false, undefined],
    ["fly", true, "P"],
  ]);
  expect(
    targetView(c, "space:gate:g", {
      ...input,
      from: { ...from, pose: "space" },
    })!.rows,
  ).toEqual([]);
  expect(
    targetView(c, "space:body:p", {
      ...input,
      flying: targetCourse(c.db, "space:body:p", from, places),
    })!.rows.map(({ id, key }) => [id, key]),
  ).toEqual([["stop-flight", "P"]]);
  const other = targetView(c, "space:gate:g", {
    ...input,
    flying: targetCourse(c.db, "space:body:p", from, places),
  })!;
  expect(other.rows.find((row) => row.id === "fly")).toMatchObject({
    allowed: true,
    key: undefined,
  });
  // The server would refuse it: the clamps have the ship.
  expect(
    targetView(c, "space:body:p", { ...input, held: true })!.rows,
  ).toMatchObject([{ id: "fly", allowed: false, why: "Undock first" }]);
});

it("takes a ship to the lock of a player's station and away again, if its owner lets them in", () => {
  const rows = (own: object, change = {}, x = 0, order = {}) =>
    targetView(
      world({
        visibleOwnStations: table("shipId", [
          {
            ...{ shipId: "home", name: "Shamiani", ownerName: "Owner" },
            ...{ systemId: "s", x: 2000, y: 0, heading: 0 },
            ...{ mine: false, welcome: false, ...own },
          },
        ]),
        ...change,
      }),
      "space:ship:home",
      {
        ...{ from: { ...from, x }, places, canFly: true, offers: [] },
        ...{ request: { pending: false, error: "" }, ...order },
      },
    )!;
  const ids = (view: ReturnType<typeof rows>) => view.rows.map(({ id }) => id);
  const stranger = rows({});
  expect(stranger).toMatchObject({ chip: { text: "No pass" } });
  expect(stranger.note).toMatch(/belongs to Owner/);
  expect(ids(stranger)).toEqual(["fly"]);
  expect(ids(rows({ welcome: true }))).toEqual(["dock-lock", "fly"]);
  const opening = rows(
    { mine: true, welcome: true },
    {
      ownShipBuildQueue: table("shipId", [
        { shipId: "home", currentLabel: "Unfolding station core" },
      ]),
    },
  );
  expect(opening.note).toContain("unfold");
  expect(ids(opening)).not.toContain("dock-lock");
  expect(
    ids(
      rows(
        { mine: true, welcome: true },
        {
          ownShipBuildQueue: table("shipId", [
            { shipId: "home", currentLabel: "Add a room" },
          ]),
        },
      ),
    ),
  ).toContain("dock-lock");
  // While it docks by itself there is one thing to do: stop it.
  expect(
    ids(
      rows({ welcome: true }, {}, 0, {
        flying: { x: 1950, y: 30 },
        docksItself: true,
      }),
    ),
  ).toEqual(["stop-flight"]);
  // It answers within three kilometres.
  expect(ids(rows({ welcome: true }, {}, -2000))).toEqual(["fly"]);
  const docked = rows(
    { welcome: true, mine: true },
    {
      ownShipDockingLinks: table("id", [
        { id: "l", shipAId: "home", shipBId: "mine", state: "docked" },
      ]),
    },
  );
  expect(docked.note).toContain("walk through");
  expect(docked.rows).toMatchObject([
    { id: "undock-lock" },
    { id: "station-guests" },
    { id: "fly", allowed: false, why: "Undock first" },
  ]);
});

it("calls stations and gates in range, with the free berths of the one that answers", () => {
  const docking = {
    stationId: "k",
    station: "Keystone",
    phase: "",
    rangeM: 900,
    free: [{ id: "N1", place: "" }],
    berthId: "",
    queue: 0,
    pending: false,
  };
  const contacts = commsContacts(world().db, from, docking);
  expect(contacts.map(({ id, state }) => [id, state?.text])).toEqual([
    ["space:station:k", "1 free berth"],
    ["space:gate:g", undefined],
  ]);
  expect(commsContacts(world().db, { ...from, x: 40_000 }, undefined)).toEqual(
    [],
  );
});

it("says that a larger hull takes less from the guns of the own ship, and only then", () => {
  const about = (own: string, other: string, pose: Observer["pose"] = "helm") =>
    targetDetails(
      world({
        visibleShipDescriptions: table(
          "shipId",
          [
            ["mine", own],
            ["other", other],
          ].map(([shipId, prefab]) => ({
            shipId,
            displayName: "Ship",
            publishedExteriorAssetId: "prefab:" + prefab,
            appearanceRevision: 1n,
          })),
        ),
        visibleShipTows: table("shipId"),
      }),
      "space:ship:other",
      { ...from, pose },
      places,
    )!.about;
  const small = "fed.s.wren-plan",
    large = "fed.l.bastion-plan";
  expect(about(small, large)).toContain("takes 38 % less from your guns");
  expect(about(small, small)).toBeUndefined();
  expect(about(large, small)).toBeUndefined();
  // Out in a suit the ship does not shoot.
  expect(about(small, large, "space")).toBeUndefined();
});

it("explains a lost gate race without exposing the internal gate name or phase", () => {
  const c = world();
  const message = (error: string) =>
    targetView(c, "space:gate:g", {
      from,
      places,
      canFly: true,
      offers: [],
      request: { pending: false, error },
    })?.error;
  expect(
    message(
      'gate_busy: Gate g cannot accept request while in phase "alignment"',
    ),
  ).toBe("Gate in use. Try again when it is ready.");
  expect(
    message(
      'gate_cooling_down: Gate g cannot accept request while in phase "cooldown"',
    ),
  ).toBe("The gate is cooling down. Try again shortly.");
  expect(message("Undock first")).toBe("Undock first");
});

it("asks for a laser only at a rock that holds something", () => {
  const vein = {
      ...{ rockId: "r60", primaryMaterialId: "water-ice" },
      ...{ veinAppearance: "vein", remainingUnits: 50, totalUnits: 50 },
      ...{ hasFind: false, findKind: "", findClaimed: false, known: true },
    },
    note = (rock: string) =>
      targetView(
        world({ nearbyFieldRockVeins: table("rockId", [vein]) }),
        `asteroid:${rock}`,
        {
          ...{ from, places, canFly: true, offers: [] },
          request: { pending: false, error: "" },
        },
      )!.note;
  expect(note("r60")).toMatch(/no mining laser/);
  expect(note("r40")).toBeUndefined();
});

it("describes collar access without assuming an old station size or number of locks", () => {
  for (const welcome of [false, true]) {
    const c = world({
      visibleOwnStations: table("shipId", [
        {
          shipId: "home",
          name: "Depot",
          ownerName: "Owner",
          systemId: "s",
          x: 400,
          y: 0,
          mine: false,
          welcome,
        },
      ]),
    });
    expect(targetDetails(c, "space:ship:home", from, places)?.stats).toEqual([
      { label: "Owner", value: "Owner" },
      { label: "Docking", value: "Airlock collar" },
      {
        label: "Dock for me",
        value: welcome ? "Within 3 km" : "Pass required",
      },
    ]);
  }
});

it("counts ship berths and the largest accepted class on the visible revision", () => {
  for (const [plan, value] of [
    [NELCYNDA_V2, "3 · up to M"],
    [NELCYNDA_PLAN, "4 · up to XL"],
  ] as const) {
    const c = world({
      visibleStations: table("stationId", [
        {
          stationId: "k",
          name: plan.name,
          planId: plan.id,
          planRevision: plan.revision,
          systemId: "s",
          x: 1200,
          y: 0,
          heading: 0,
        },
      ]),
    });
    expect(
      targetDetails(c, "space:station:k", from, places)?.stats,
    ).toContainEqual({ label: "Berths", value });
  }
});
