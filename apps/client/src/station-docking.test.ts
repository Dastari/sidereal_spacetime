import { watchDocking } from "./docking-history";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import {
  KEYSTONE_PLAN as plan,
  NELCYNDA_PLAN,
  NELCYNDA_V2,
} from "@sidereal/content/station-plan";
import { withoutUnseenHangar } from "@sidereal/render/station-docking";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import {
  deliveryBerth,
  deliveryCrates,
} from "@sidereal/sim/station-delivery-ship";
import { shuttleVisits } from "@sidereal/sim/station-shuttles";
import {
  stationDockDeck,
  stationStructure,
} from "@sidereal/sim/station-structure";
import { publishedExteriorModels } from "./eva";
import { stationWayTo } from "./station-map-service";
import {
  atStationBerth,
  berthLead,
  landingNotice,
  cratesInBeams,
  createDockingCommands,
  dockingReply,
  dockingPanel,
  hatchesIntoStation,
  hangarPanelAt,
  hangarStairsFoot,
  hangarWayUp,
  inHangar,
  insideStation,
  stationDockingScene,
} from "./station-docking";

// The shuttles of the visitors follow the clock: every test starts with none there.
beforeEach(() => {
  const station = stationStructure(plan.id, plan.revision)!;
  let now = Date.now();
  while (shuttleVisits(station, now, now + 60_000).length) now += 30_000;
  vi.useFakeTimers({ now });
});
afterEach(() => vi.useRealTimers());

const wren = prefabById("fed.s.wren")!;
const table = (key: string, rows: any[] = []) => ({
  iter: () => rows.values(),
  count: () => BigInt(rows.length),
  [key]: { find: (id: unknown) => rows.find((row) => row[key] === id) },
});
const OPEN_DOOR = publishedExteriorModels(
  prefabExteriorAssetId(wren.id),
  BigInt(wren.revision),
)!
  .logic!.doors.filter(({ exterior }) => exterior)
  .map(({ deviceId }) => ({
    key: deviceId,
    shipId: "wren",
    deviceId,
    kind: "door",
    open: true,
  }));
const idle = { pending: false, error: "" };

/** A Wren near Keystone, which stands turned and away from the origin. */
function world(options: {
  at?: [number, number];
  claim?: Record<string, unknown>;
  berths?: Record<string, unknown>[];
  visit?: boolean | Record<string, unknown>;
  plan?: typeof plan;
  crates?: Record<string, unknown>[];
  deliveries?: Record<string, unknown>[];
  own?: Record<string, unknown>[];
  aboard?: Record<string, unknown>[];
  warnings?: Record<string, unknown>[];
  hangars?: object[];
  order?: Record<string, unknown>[];
  power?: Record<string, unknown>[];
  /** What the ship shows of itself from afar. */
  looks?: { publishedExteriorAssetId: string; appearanceRevision: bigint };
  document?: string;
}) {
  const host = { x: 900, y: -400, heading: 0.6 },
    [x, y] = options.at ?? [134, 147.5],
    c = Math.cos(host.heading),
    s = Math.sin(host.heading);
  const db = {
    ownCharacters: table("id", [
      {
        id: "me",
        connected: true,
        shipId: options.visit ? "keystone" : "wren",
      },
    ]),
    ownStationVisit: table(
      "characterId",
      options.visit
        ? [
            {
              characterId: "me",
              stationId: "keystone",
              returnShipId: "wren",
              ...(options.visit === true ? {} : options.visit),
            },
          ]
        : [],
    ),
    visibleStations: table("stationId", [
      {
        stationId: "keystone",
        planId: (options.plan ?? plan).id,
        planRevision: (options.plan ?? plan).revision,
        name: (options.plan ?? plan).name,
        revision: 1n,
        ...host,
      },
    ]),
    visibleShipMotion: table("shipId", [
      {
        shipId: "wren",
        x: host.x + x * c - y * s,
        y: host.y + x * s + y * c,
        heading: host.heading - Math.PI / 2,
        vx: 0,
        vy: 0,
        omega: 0,
      },
    ]),
    visibleShipDescriptions: table("shipId", [
      {
        shipId: "wren",
        publishedExteriorAssetId: prefabExteriorAssetId(wren.id),
        appearanceRevision: BigInt(wren.revision),
        ...options.looks,
      },
    ]),
    ownConstructionInstances: table(
      "id",
      options.document ? [{ id: "wren", documentJson: options.document }] : [],
    ),
    visibleShipLogic: table("key"),
    ownStationBerth: table("shipId", options.claim ? [options.claim] : []),
    ownHangars: table(
      "shipId",
      options.hangars as Record<string, unknown>[] | undefined,
    ),
    visibleStationBerths: table("key", options.berths),
    visibleStationHatches: table("key"),
    visibleDeliveryShips: table("id", options.deliveries),
    visibleStationCargo: table("containerId", options.crates),
    ownStationCargo: table("containerId", options.own),
    ownStationWarnings: table("stationId", options.warnings),
    ownShipAutopilot: table("shipId", options.order),
    ownShipPower: table(
      "shipId",
      options.power ?? [{ shipId: "wren", corePowered: true }],
    ),
    ownShipCargoContainers: table("id", options.aboard),
  };
  return db as unknown as DbConnection["db"];
}
const docked = {
  key: "keystone/N2",
  stationId: "keystone",
  berthId: "N2",
  shipId: "wren",
  state: "docked",
  collarM: 6,
  shiftM: 0,
  revision: 4n,
};
const claim = {
  shipId: "wren",
  stationId: "keystone",
  berthId: "N2",
  phase: "docked",
  queue: 0,
};

const hangar = {
  ...{ shipId: "wren", stationId: "keystone", berthId: "P1", phase: "docked" },
  ...{ shipName: "Wren", ownerName: "Me", mine: true, enters: true },
  ...{ guests: [] as { characterId: string; name: string }[] },
  ...{ toX: 27, toY: -3, toHeading: 0, moveSeconds: 1, phaseMicros: 0n },
};
const door = publishedExteriorModels(
  prefabExteriorAssetId(wren.id),
  BigInt(wren.revision),
)!.eva.entries[0]!;
it("draws the ship of a friend in the hangar where the player was let in", () => {
  const friend = { ...hangar, shipId: "heron", mine: false, enters: false },
    landed = (hangarId: string) =>
      stationDockingScene(
        world({
          plan: plan,
          visit: { deck: -1, hangarId },
          claim: { ...claim, berthId: "P1", phaseMicros: 0n },
          hangars: [hangar, friend],
        }),
        true,
      )!.landed?.map(({ shipId }) => shipId);
  expect(landed("heron")).toEqual(["heron"]);
  expect(landed("wren")).toEqual(["wren"]);
  // From the passage: the one into which the lock leads.
  expect(landed("")).toEqual(["wren"]);
});
it("asks at the lock who may come along, and into which hangar it leads", () => {
  const people = [
      { id: "1", name: "Guest 1" },
      { id: "2", name: "Guest 2" },
    ],
    at = (...hangars: object[]) =>
      hangarPanelAt(world({ plan: plan, hangars }), "keystone", "P1", people);
  const guests = [{ characterId: "2", name: "Guest 2" }];
  expect(at({ ...hangar, guests })?.own).toEqual({
    ...{ shipId: "wren", waiting: [people[0]], guests: [people[1]] },
  });
  // Nobody lets others into the hangar of a friend.
  const friend = { ...hangar, shipId: "heron", mine: false, ownerName: "Al" };
  expect(at(friend)).toBeUndefined();
  expect(at({ ...hangar, enters: false }, friend)).toEqual({
    hangars: [
      { shipId: "heron", shipName: "Wren", ownerName: "Al", enters: true },
      { shipId: "wren", shipName: "Wren", enters: false },
    ],
  });
});

it("leaves the own ship in its hangar in sight from the lock, and nowhere else", () => {
  const scene = (deck: number, hangarId: string) =>
      stationDockingScene(
        world({
          plan: plan,
          visit: { deck, hangarId },
          claim: { ...claim, berthId: "P1", phaseMicros: 0n },
          hangars: [hangar],
        }),
        true,
      )!,
    drawn = (deck: number, hangarId: string, ...visible: string[]) =>
      withoutUnseenHangar(scene(deck, hangarId), new Set(visible)).landed?.map(
        ({ shipId }) => shipId,
      );
  expect(drawn(-1, "wren", "own-hangar-P1")).toEqual(["wren"]);
  // In the lock, while its inner door still stands open, and once it is shut.
  expect(drawn(-1, "", "hangar-way", "own-hangar-P1")).toEqual(["wren"]);
  expect(drawn(-1, "", "hangar-way")).toEqual([]);
  expect(drawn(2, "", "hangar-lobby")).toEqual([]);
});

it("starts the lit way at the foot of the ship's stairs, not through their closed sides", () => {
  const db = world({
      plan: plan,
      visit: { deck: -1, hangarId: "wren" },
      hangars: [{ ...hangar, entryId: door.id }],
    }),
    from = (x: number, y: number) =>
      stationWayTo(
        {
          station: {
            stationId: "keystone",
            planId: plan.id,
            planRevision: plan.revision,
          },
          ...{ deck: -1, x, y, foot: hangarStairsFoot(db, { x, y }) },
        },
        "hangar-way",
      )!.legs[0]!.points[0]!;
  const [hx, hy] = door.hatch,
    out = (far: number) =>
      [
        hangar.toX + hx + door.normal[0] * far,
        hangar.toY + hy + door.normal[1] * far,
      ] as const,
    [x, y] = out(1.5);
  expect(hangarStairsFoot(db, { x, y })).toBeDefined();
  const [fx, fy] = hangarStairsFoot(db, { x, y })!;
  expect(Math.hypot(fx - x, fy - y)).toBeGreaterThan(1);
  // On the floor beside them the way starts at the person.
  expect(hangarStairsFoot(db, { x: fx, y: fy })).toBeUndefined();
  expect(from(x, y)).toEqual(from(fx, fy));
  // The marker of the own ship stands there too, not at the door of the hangar.
  expect(hangarWayUp(db, "wren")).toEqual([fx, fy]);
  expect(hangarWayUp(db, "heron")).toBeUndefined();
});

it("knows from the helm that the ship is in its own hangar, where no visit is on record", () => {
  const at = (berthId: string, phase: string) =>
    inHangar(
      world({
        plan: plan,
        claim: { ...claim, berthId, phase },
      }),
      "wren",
    );
  expect(at("P1", "docked")).toBe(true);
  expect(at("P1", "rising")).toBe(false);
  expect(at("N2", "docked")).toBe(false);
});

it("is inside the station on a walk there and aboard in its own hangar", () => {
  const at = (visit: boolean, berthId: string) =>
    insideStation(
      world({ plan: plan, visit, claim: { ...claim, berthId } }),
      "wren",
    );
  expect(at(true, "N2")).toBe("keystone");
  expect(at(false, "P1")).toBe("keystone");
  expect(at(false, "N2")).toBeUndefined();
});

describe("docking panel", () => {
  it("offers the free berths that fit, and none that is taken or closed", () => {
    const berths = [
      { ...docked, shipId: "", state: "assigned" },
      { ...docked, key: "keystone/N3", berthId: "N3", state: "closed" },
    ];
    const panel = dockingPanel(world({ at: [60, 186], berths }), true, idle)!;
    const ids = panel.free.map(({ id }) => id);
    expect(ids).toContain("N1");
    expect(ids).not.toContain("N2");
    expect(ids).not.toContain("N3");
    expect(panel).toMatchObject({ phase: "", tooFar: false });
    expect(panel.refusal).toBeUndefined();
  });
  it("lists the landing pads as such", () => {
    const { free } = dockingPanel(
      world({ plan: plan, at: [60, 186] }),
      true,
      idle,
    )!;
    expect(free.find(({ id }) => id === "P1")).toEqual({
      ...{ id: "P1", kind: "pad", place: "Landing pads" },
    });
  });
  it("docks a ship of an older plan, and lets one ask that it does not know (#1603)", () => {
    const looks = (id: string, revision: number) => ({
        publishedExteriorAssetId: prefabExteriorAssetId(id),
        appearanceRevision: BigInt(revision),
      }),
      panel = (more: Parameters<typeof world>[0]) =>
        dockingPanel(world({ at: [60, 186], ...more }), true, idle)!,
      plan = prefabById("fed.s.wren-plan")!;
    expect(plan.revision).toBeGreaterThan(1);
    const today = panel({ looks: looks(plan.id, plan.revision) });
    expect(today).toMatchObject({ unsure: false });
    expect(today.free.length).toBeGreaterThan(0);
    expect(panel({ looks: looks(plan.id, 1) })).toEqual(today);
    // The server may already know a newer plan than this page.
    const unknown = { looks: looks(plan.id, plan.revision + 1) },
      asks = panel(unknown);
    expect(asks).toMatchObject({ unsure: true });
    expect(asks.refusal).toBeUndefined();
    expect(asks.free.map(({ id }) => id)).toContain("N1");
    expect(asks.free.map(({ id }) => id)).not.toContain("C1");
    // Aboard, the ship's own document tells its hull.
    const document = (doc: unknown) =>
      JSON.stringify({
        prefab: { document: doc, catalog: "ship-components-v1@4" },
      });
    expect(panel({ ...unknown, document: document(plan) })).toEqual(today);
    // What a guest gets of it has no wiring: then the published plan counts.
    expect(
      panel({
        looks: looks(plan.id, plan.revision),
        document: document({ ...plan, logic: undefined }),
      }),
    ).toEqual(today);
  });
  it("offers no berth to a ship that the station has marked as an attacker", () => {
    const warnings = [{ stationId: "keystone", shipId: "wren", armed: false }];
    const panel = (list: Record<string, unknown>[]) =>
      dockingPanel(world({ at: [60, 186], warnings: list }), true, idle)!;
    expect(panel(warnings).refusal).toBe("Attackers get no berth here.");
    expect(panel([{ ...warnings[0], stationId: "other" }]).refusal).toBe(
      undefined,
    );
    // Its own berth stays its own.
    const own = world({ warnings, claim, berths: [docked] });
    expect(dockingPanel(own, true, idle)).toMatchObject({ phase: "docked" });
  });
  it("offers docking control at a station that has it, to a ship that can follow", () => {
    const own = world({ claim: { ...claim, phase: "assigned" } });
    expect(dockingPanel(own, true, idle, true)).toMatchObject({
      control: true,
    });
    expect(dockingPanel(own, true, idle)).toMatchObject({ control: false });
  });
  it("says that the asked berth is taken, and offers the others (#1682)", () => {
    const berths = [{ ...docked, shipId: "", state: "docked" }],
      hold = (wantedBerthId: string) =>
        dockingPanel(
          world({
            at: [60, 700],
            berths,
            claim: { ...claim, phase: "hold", berthId: "", wantedBerthId },
          }),
          true,
          idle,
        )!;
    const asked = hold("N2");
    expect(asked.approach!.text).toBe(
      "Berth N2 is taken. Wait here, or choose another one.",
    );
    const ids = asked.free.map(({ id }) => id);
    expect(ids).toContain("N1");
    expect(ids).not.toContain("N2");
    // This ship has no cargo door.
    expect(ids).not.toContain("C1");
    expect(hold("")).toMatchObject({
      free: [],
      approach: { text: "All berths are taken. Wait at the hold ring." },
    });
  });
  it("distinguishes the moving lane guide from the distance left to N2", () => {
    const kept = { ...claim, phase: "assigned" };
    const marker = (order: Record<string, unknown>[]) => {
      const db = world({ at: [44, 186], claim: kept, order });
      const lead = berthLead(db)!.space!;
      const ship = db.visibleShipMotion.shipId.find("wren")!;
      return {
        label: lead.lines[0],
        distance: Math.hypot(lead.x - ship.x, lead.y - ship.y),
        left: dockingPanel(db, true, idle)!.approach!.distanceM,
      };
    };
    const manual = marker([]);
    expect(manual.distance).toBeCloseTo(30);
    expect(manual.left).toBeCloseTo(124);
    expect(manual.label).toBe("Steer here");
    const auto = marker([{ shipId: "wren", active: true, stage: "Docking" }]);
    expect(auto.label).toBe("Berth N2");
    expect(auto.distance).toBeCloseTo(auto.left);
  });
  it("shows the way to the berth, not to the lane, while the ship docks by itself", () => {
    const kept = { ...claim, phase: "assigned" },
      at = (order: Record<string, unknown>[]) =>
        dockingPanel(world({ at: [60, 700], claim: kept, order }), true, idle)!,
      order = { shipId: "wren", active: true, stage: "Docking" };
    expect(at([])).toMatchObject({ approach: { text: "Fly to Gate A." } });
    const panel = at([order]);
    expect(panel).toMatchObject({ flies: "in", approach: { text: "" } });
    expect(panel.approach!.distanceM).toBeGreaterThan(400);
    expect(at([{ ...order, stage: "Waiting" }]).flies).toBe("waits");
    // A flight to a point is another matter.
    expect(at([{ ...order, stage: "Cruising" }]).flies).toBeUndefined();
  });
  it("stays the same from the clamps until the ship is clear, when the berth is long free", () => {
    const order = [{ shipId: "wren", active: true, stage: "Undocking" }],
      at = (row?: Record<string, unknown>) =>
        dockingPanel(world({ at: [60, 300], claim: row, order }), true, idle);
    for (const row of [
      { ...claim, phase: "releasing" },
      { ...claim, phase: "departing" },
      undefined,
    ])
      expect(at(row)).toMatchObject({
        ...{ phase: row?.phase ?? "departing", flies: "out", free: [] },
      });
  });
  it("is for the pilot, near a station", () => {
    expect(dockingPanel(world({}), false, idle)).toBeUndefined();
    expect(dockingPanel(world({ at: [9000, 0] }), true, idle)).toBeUndefined();
    expect(dockingPanel(world({ at: [2000, 0] }), true, idle)).toMatchObject({
      tooFar: true,
    });
  });
});

describe("the cargo bay", () => {
  it.each([
    ["cp-outer", "port"],
    ["cs-outer", "starboard"],
  ])(
    "names the hold at the assigned door %s, even with a grid on the opposite side",
    (entryId, side) => {
      const ship = prefabById("fed.l.albatross-plan")!;
      const db = world({
        claim: { ...claim, berthId: "C1", entryId },
        looks: {
          publishedExteriorAssetId: prefabExteriorAssetId(ship.id),
          appearanceRevision: BigInt(ship.revision),
        },
      });
      expect(dockingPanel(db, true, idle)!.approach?.text).toContain(
        `grid by the ${side} cargo door`,
      );
    },
  );

  it("stays in the list for a ship without a cargo door, so that the pilot is told why not", () => {
    const panel = dockingPanel(world({ at: [60, 186] }), true, idle)!;
    expect(panel.free.find(({ id }) => id === "C1")).toMatchObject({
      unfit: true,
    });
    const berths = panel.free
      .filter(({ id }) => id !== "C1")
      .map(({ id }) => ({
        ...docked,
        key: "keystone/" + id,
        berthId: id,
        state: "closed",
      }));
    expect(
      dockingPanel(world({ at: [60, 186], berths }), true, idle)!.free,
    ).toEqual([]);
  });
  it("counts the pilot's crates and names what holds up the next one", () => {
    const at = { stationId: "keystone", bayId: "C1", load: false, note: "" };
    const db = world({
      claim: { ...claim, berthId: "C1" },
      aboard: ["a", "b", "c"].map((id) => ({ id, shipId: "wren" })),
      own: [
        {
          ...at,
          containerId: "b",
          place: "ship",
          released: true,
          note: "busy",
        },
        {
          ...at,
          containerId: "c",
          place: "ship",
          released: true,
          note: "door",
        },
        { ...at, containerId: "d", place: "beam", released: true },
        { ...at, containerId: "e", place: "store", released: false },
      ],
    });
    expect(dockingPanel(db, true, idle)!.cargo).toEqual({
      aboard: 1,
      waiting: 2,
      flying: 1,
      stored: 1,
      wait: "Open the cargo door",
    });
  });
  it("gives the scene the crates of this station and the server's time", () => {
    const crate = {
      containerId: "a",
      stationId: "keystone",
      place: "beam",
      markMicros: 5_000_000_000n,
    };
    const db = world({
      crates: [crate, { ...crate, containerId: "z", stationId: "other" }],
    });
    const { cargo } = stationDockingScene(db, false)!;
    expect(cargo!.rows.map(({ containerId }) => containerId)).toEqual(["a"]);
    expect(cargo!.rows[0]!.markSeconds).toBe(5000);
    expect(cargo!.serverSeconds).toBeGreaterThanOrEqual(5000);
    expect([...cratesInBeams(db)]).toEqual(["a", "z"]);
  });
});

describe("a ship that brings goods", () => {
  it("has its crates in the beams when no player moves any", () => {
    const berth = deliveryBerth(
      plan,
      "supply",
      { closed: new Set(), taken: new Set() },
      () => true,
    )!;
    const delivery = {
      id: "supply",
      stationId: "keystone",
      route: "supply",
      berthId: berth.berthId,
      ...berth.pose,
      collarM: 0,
      shiftM: 0,
      arrivesMicros: BigInt(Math.round((Date.now() - 9_000) * 1000)),
      crates: JSON.stringify(deliveryCrates(plan, "supply", berth, [30], [])),
      sentMicros: 0n,
    };
    const { cargo, ships } = stationDockingScene(
      world({ deliveries: [delivery] }),
      false,
    )!;
    expect(ships.map(({ phase }) => phase)).toEqual(["docked"]);
    expect(cargo!.rows.map(({ place }) => place)).toEqual(["beam"]);
    // No other crate, no clock: an endless one put this crate nowhere.
    expect(cargo!.serverSeconds).toBe(0);
  });
});

describe("the shuttle of the visitors", () => {
  it("is at the gate without any row, and goes when somebody else is given it", () => {
    const station = stationStructure(plan.id, plan.revision)!,
      visit = shuttleVisits(station, Date.now(), Date.now() + 3_600_000).find(
        ({ arrivesMs }) => arrivesMs > Date.now(),
      )!;
    vi.setSystemTime(visit.arrivesMs + 2000);
    const at = (berths: Record<string, unknown>[] = []) =>
      stationDockingScene(world({ berths }), false)!.ships.filter(
        ({ berthId }) => berthId === visit.berthId,
      );
    expect(at().map(({ phase }) => phase)).toEqual(["docked"]);
    // It never stands in the way of a ship of a player.
    expect(at([{ ...docked, berthId: "L2", state: "assigned" }])).toEqual([]);
    // The same page: it was there, and leaves.
    const db = world({}),
      phase = () => stationDockingScene(db, false)!.ships[0]?.phase;
    expect(phase()).toBe("docked");
    (db as any).visibleStationBerths = table("key", [
      { ...docked, berthId: "L1", shipId: "", state: "assigned" },
    ]);
    vi.advanceTimersByTime(1500);
    expect(phase()).toBe("docked");
    vi.advanceTimersByTime(1500);
    expect(phase()).toBe("releasing");
  });
});

describe("the guns of the station", () => {
  const powered = (...warnings: Record<string, unknown>[]) =>
    stationDockingScene(world({ warnings }), false)!.gunsPowered;
  it("stand dark only for the pilot who was told that they have no power", () => {
    expect(powered()).toBe(true);
    expect(powered({ stationId: "keystone", armed: true })).toBe(true);
    expect(powered({ stationId: "other", armed: false })).toBe(true);
    expect(powered({ stationId: "keystone", armed: false })).toBe(false);
  });
});

it("knows which hatches of a docked ship open into the station", () => {
  const open = (more: Record<string, unknown>) => {
    const into = hatchesIntoStation(
      world({ claim: { ...claim, entryId: "lock", ...more } }),
      "wren",
    );
    return ["lock", "other"].filter((id) => into?.(id));
  };
  expect(open({})).toEqual(["lock"]);
  expect(open({ phase: "clamping" })).toEqual([]);
  expect(open({ phase: "departing" })).toEqual([]);
  const of = (kind: string) =>
    plan.berths.find((berth) => berth.kind === kind)!.id;
  // Its own hangar has air all around the ship, a cargo bay has none.
  expect(open({ berthId: of("pad") })).toEqual(["lock", "other"]);
  expect(open({ berthId: of("cargo") })).toEqual([]);
  // The lock of a station that a player owns: on both sides of the collar.
  const locked = Object.assign(world({}), {
    visibleOwnStations: table("shipId", [{ shipId: "home" }]),
    ownShipDockingLinks: table("id", [
      {
        ...{ id: "l", state: "docked", shipAId: "home", entryAId: "dock" },
        ...{ shipBId: "wren", entryBId: "lock" },
      },
    ]),
  });
  expect(hatchesIntoStation(locked, "wren")?.("lock")).toBe(true);
  expect(hatchesIntoStation(locked, "home")?.("dock")).toBe(true);
  expect(hatchesIntoStation(locked, "home")?.("lock")).toBe(false);
});

describe("the way across a collar", () => {
  const dock = stationDockDeck(plan);
  it("opens for the walker only while the ship is held with its door open", () => {
    const shut = world({ visit: true, claim, berths: [docked] });
    expect(stationDockingScene(shut, true)?.berths?.doors).toEqual([]);
    const open = world({ visit: true, claim, berths: [docked] });
    // The accepted state of the ship's outer door.
    (open as any).visibleShipLogic = table("key", OPEN_DOOR);
    const scene = stationDockingScene(open, true)!;
    expect(scene.berths!.doors).toEqual(["N2"]);
    expect(scene.berths!.extra(dock).floors!.length).toBeGreaterThan(2);
    expect(scene.berths!.extra(dock + 1)).toEqual({});
    // The same object while nothing changes: the walker's frame is not built again.
    expect(stationDockingScene(open, true)!.berths).toBe(scene.berths);
  });
  it("offers no other way over while the ship is held", () => {
    expect(atStationBerth(world({ claim }))).toBe(true);
    expect(atStationBerth(world({ claim, visit: true }))).toBe(true);
    expect(
      atStationBerth(world({ claim: { ...claim, phase: "assigned" } })),
    ).toBe(false);
    expect(atStationBerth(world({}))).toBe(false);
  });
});

it("keeps the final instructions at the edge and offers control only where available", () => {
  const dock = vi.fn();
  expect(landingNotice("P1", 61, "Come in.", dock)).toBeUndefined();
  expect(landingNotice("P1", 60, "Turn left.")?.action).toBeUndefined();
  const cue = landingNotice("P1", 45, "Slow down.", dock);
  expect(cue).toMatchObject({
    title: "Pad P1",
    short: "Slow down.",
    action: { label: "Dock for me" },
  });
  cue!.action!.run();
  expect(dock).toHaveBeenCalledOnce();
});

it("names the port limit in traffic control even when flying a small ship", () => {
  for (const [port, limit] of [
    [NELCYNDA_V2, "M"],
    [NELCYNDA_PLAN, "XL"],
  ] as const) {
    const panel = dockingPanel(
      world({ plan: port, at: [15, 92] }),
      true,
      idle,
    )!;
    expect(panel.station).toBe(port.name + " (up to " + limit + ")");
    expect(panel.free.map((b) => b.id)).not.toContain("T2");
  }
});

it("keeps distance prompts and internal error prefixes out of station replies", () => {
  expect(dockingReply(new Error("Too far away"))).toBeUndefined();
  expect(dockingReply("Fly closer to the station first")).toBeUndefined();
  expect(dockingReply(new Error("All berths are taken"))).toBe(
    "All berths are taken",
  );
});

it("logs only a real outbound request and the station's refusal, keeping transient errors", async () => {
  const record = vi.fn();
  const db = world({});
  const c = {
    db,
    isActive: true,
    reducers: {
      requestStationBerth: vi
        .fn()
        .mockRejectedValue(new Error("All berths are taken")),
    },
  } as unknown as DbConnection;
  const commands = createDockingCommands(() => c, vi.fn(), record);
  commands.requestBerth("P1");
  commands.requestBerth("P1");
  await vi.advanceTimersByTimeAsync(0);
  expect(record.mock.calls.map(([note]) => note)).toEqual([
    { name: "You", body: `${plan.name}, requesting docking at Pad P1.` },
    { name: plan.name, body: "All berths are taken" },
  ]);
  expect(commands.request.error).toBe("All berths are taken");
  await vi.advanceTimersByTimeAsync(6000);
  expect(commands.request.error).toBe("");
  expect(record).toHaveBeenCalledTimes(2);
  commands.dispose();
});

it("retries requestBerth and leaveBerth on transient server-behind power with the same operationId, never on offline computer (#3246)", async () => {
  const record = vi.fn();
  const db = world({});
  const requestStationBerth = vi
    .fn()
    .mockRejectedValueOnce(
      new Error(
        "Ship power state is stale; wait for the next server power tick",
      ),
    )
    .mockRejectedValueOnce(
      new Error(
        "Steering command arrived too late; send the current controls again",
      ),
    )
    .mockResolvedValueOnce(undefined);
  const leaveStationBerth = vi
    .fn()
    .mockRejectedValueOnce(
      new Error(
        "Ship power state is stale; wait for the next server power tick",
      ),
    )
    .mockResolvedValueOnce(undefined);
  const c = {
    db,
    isActive: true,
    reducers: { requestStationBerth, leaveStationBerth },
  } as unknown as DbConnection;
  const commands = createDockingCommands(() => c, vi.fn(), record);

  commands.requestBerth("P1");
  await vi.advanceTimersByTimeAsync(500);
  expect(requestStationBerth).toHaveBeenCalledTimes(3);
  const opIds = requestStationBerth.mock.calls.map(([arg]) => arg.operationId);
  expect(new Set(opIds).size).toBe(1);
  expect(commands.request.error).toBe("");
  expect(record).toHaveBeenCalledTimes(1);

  commands.leaveBerth();
  await vi.advanceTimersByTimeAsync(300);
  expect(leaveStationBerth).toHaveBeenCalledTimes(2);
  expect(leaveStationBerth.mock.calls[0]![0].operationId).toBe(
    leaveStationBerth.mock.calls[1]![0].operationId,
  );
  expect(commands.request.error).toBe("");

  // Genuine offline computer refusal is surfaced immediately without retry.
  requestStationBerth.mockReset();
  requestStationBerth.mockRejectedValueOnce(
    new Error("Docking requires a working ship computer"),
  );
  commands.requestBerth("P1");
  await vi.advanceTimersByTimeAsync(500);
  expect(requestStationBerth).toHaveBeenCalledTimes(1);
  expect(commands.request.error).toBe(
    "Docking requires a working ship computer",
  );
  commands.dispose();
});

it("stops retrying requestBerth and leaveBerth when the character changes ships or loses power/actor (#3246)", async () => {
  const stale = new Error(
    "Ship power state is stale; wait for the next server power tick",
  );

  // 1. Changing ship between requestBerth attempt 1 and retry stops immediately.
  const dbRequest = world({
    power: [
      { shipId: "wren", corePowered: true },
      { shipId: "other-ship", corePowered: true },
    ],
  });
  const actorRequest = [...dbRequest.ownCharacters.iter()][0] as {
    id: string;
    shipId: string;
  };
  const requestStationBerth = vi.fn().mockImplementation(async () => {
    actorRequest.shipId = "other-ship";
    throw stale;
  });
  const cRequest = {
    db: dbRequest,
    isActive: true,
    reducers: { requestStationBerth },
  } as unknown as DbConnection;
  const cmdRequest = createDockingCommands(() => cRequest, vi.fn(), vi.fn());
  cmdRequest.requestBerth("P1");
  await vi.advanceTimersByTimeAsync(500);
  expect(requestStationBerth).toHaveBeenCalledTimes(1);
  expect(cmdRequest.request.error).toBe(stale.message);
  cmdRequest.dispose();

  // 2. Changing ship between leaveBerth attempt 1 and retry stops immediately.
  const dbLeave = world({
    power: [
      { shipId: "wren", corePowered: true },
      { shipId: "other-ship", corePowered: true },
    ],
  });
  const actorLeave = [...dbLeave.ownCharacters.iter()][0] as {
    id: string;
    shipId: string;
  };
  const leaveStationBerth = vi.fn().mockImplementation(async () => {
    actorLeave.shipId = "other-ship";
    throw stale;
  });
  const cLeave = {
    db: dbLeave,
    isActive: true,
    reducers: { leaveStationBerth },
  } as unknown as DbConnection;
  const cmdLeave = createDockingCommands(() => cLeave, vi.fn(), vi.fn());
  cmdLeave.leaveBerth();
  await vi.advanceTimersByTimeAsync(500);
  expect(leaveStationBerth).toHaveBeenCalledTimes(1);
  expect(cmdLeave.request.error).toBe(stale.message);
  cmdLeave.dispose();

  // 3. Missing ship power row fails closed (no retry).
  const dbNoPower = world({ power: [] });
  const leaveNoPower = vi.fn().mockRejectedValue(stale);
  const cNoPower = {
    db: dbNoPower,
    isActive: true,
    reducers: { leaveStationBerth: leaveNoPower },
  } as unknown as DbConnection;
  const cmdNoPower = createDockingCommands(() => cNoPower, vi.fn(), vi.fn());
  cmdNoPower.leaveBerth();
  await vi.advanceTimersByTimeAsync(500);
  expect(leaveNoPower).toHaveBeenCalledTimes(1);
  expect(cmdNoPower.request.error).toBe(stale.message);
  cmdNoPower.dispose();

  // 4. Missing actor fails closed (no retry).
  const dbNoActor = {
    ...world({}),
    ownCharacters: table("id", []),
  } as unknown as DbConnection["db"];
  const leaveNoActor = vi.fn().mockRejectedValue(stale);
  const cNoActor = {
    db: dbNoActor,
    isActive: true,
    reducers: { leaveStationBerth: leaveNoActor },
  } as unknown as DbConnection;
  const cmdNoActor = createDockingCommands(() => cNoActor, vi.fn(), vi.fn());
  cmdNoActor.leaveBerth();
  await vi.advanceTimersByTimeAsync(500);
  expect(leaveNoActor).toHaveBeenCalledTimes(1);
  expect(cmdNoActor.request.error).toBe(stale.message);
  cmdNoActor.dispose();
});

it("mirrors queue and allocation on the current ship only, without replaying snapshots, readouts or completion", () => {
  const row = {
    ...claim,
    phase: "hold",
    berthId: "",
    wantedBerthId: "",
    queue: 2,
    phaseMicros: 1n,
  };
  const db = world({ claim: row }),
    record = vi.fn();
  const listeners = () => ({
    onInsert: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    removeOnInsert: vi.fn(),
    removeOnUpdate: vi.fn(),
    removeOnDelete: vi.fn(),
  });
  const station = listeners(),
    links = listeners();
  Object.assign(db.ownStationBerth, station);
  Object.assign(db, { ownShipDockingLinks: links });
  let piloting = false;
  const stop = watchDocking(db, "me", "wren", () => piloting, record);
  const add = station.onInsert.mock.calls[0]![0],
    move = station.onUpdate.mock.calls[0]![0];
  const ctx = { event: { tag: "Transaction" } };
  add(ctx, row);
  piloting = true;
  add({ event: { tag: "SubscribeApplied" } }, row);
  add(ctx, { ...row, shipId: "another" });
  move(ctx, { ...row, queue: 3 }, row);
  expect(record).not.toHaveBeenCalled();
  add(ctx, row);
  const old = { ...row };
  Object.assign(row, { phase: "assigned", berthId: "N2", phaseMicros: 2n });
  move(ctx, old, row);
  move(ctx, row, { ...row, phase: "docked", phaseMicros: 3n });
  expect(record.mock.calls.map(([n]) => n.body)).toEqual([
    expect.stringContaining("Number 2 in line"),
    expect.stringContaining("Berth N2"),
  ]);
  expect(record.mock.calls[1]![0]).toMatchObject({
    name: plan.name,
    sentMicros: 2n,
  });
  const link = {
    shipAId: "alpha",
    shipBId: "wren",
    state: "requested",
    id: "secret",
    updatedMicros: 4n,
  };
  links.onInsert.mock.calls[0]![0](ctx, { ...link, shipBId: "beta" });
  links.onInsert.mock.calls[0]![0](ctx, link);
  links.onUpdate.mock.calls[0]![0](ctx, link, {
    ...link,
    state: "docked",
    updatedMicros: 5n,
  });
  expect(record).toHaveBeenCalledTimes(4);
  expect(record.mock.calls[2]![0].body).toBe("Requesting docking with Ship.");
  expect(record.mock.calls[3]![0].body).toBe("Docked with Ship.");
  stop();
  expect(station.removeOnUpdate).toHaveBeenCalledWith(move);
  expect(links.removeOnInsert).toHaveBeenCalledWith(
    links.onInsert.mock.calls[0]![0],
  );
});
