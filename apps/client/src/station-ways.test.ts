import { expect, it } from "vitest";
import { stationWaysView, type StationWaysInput } from "./station-ways";
import { chosenLead, questLead } from "./quest-lead";
import {
  shipWayTo,
  stationNextStep,
  stationWayTo,
  wayIsDone,
} from "./station-map-service";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  STATION_BODY_RADIUS_M,
  stationDeckId,
  stationStructure,
} from "@sidereal/sim/station-structure";
import { stationDeckFrame } from "@sidereal/sim/station-walk";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";

const station = {
    stationId: "s",
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
  },
  ways = stationWaysOf(stationStructure(station.planId, station.planRevision)!);
const at = (
  deck: number,
  x: number,
  y: number,
  rows: Partial<
    Pick<
      StationWaysInput,
      "doors" | "lifts" | "gates" | "staff" | "sections" | "clock" | "way"
    >
  > = {},
) =>
  stationWaysView({
    characterId: "me",
    station,
    visit: { visitId: "v", deck },
    at: { x, y },
    doors: [],
    lifts: [],
    gates: [],
    ...rows,
  })!;
const lift = [...ways.shafts.values()].find(
  ({ link }) => link.kind === "lift",
)!;
const [x0, y0, x1, y1] = lift.link.rect;
const row = {
  liftId: lift.link.id,
  sinceMicros: 1n,
  fromDeck: 2,
  toDeck: 2,
  goingUp: true,
  calls: 0,
};

it("offers the lift at its landing and the panel in the cabin", () => {
  const door = lift.doors.get(2)!,
    out = door.side === "e" ? 1 : door.side === "w" ? -1 : 0;
  expect(out).not.toBe(0);
  const y = (door.a[1] + door.b[1]) / 2,
    landing = [door.a[0] + out * 1.2, y] as const;
  const call = at(2, ...landing).call(lift.link.id)!;
  expect(call).toMatchObject({
    label: "Open",
    object: "Lift",
    refusal: undefined,
    run: { kind: "lift", id: lift.link.id, deck: 2 },
  });
  expect(call.distanceM).toBeLessThanOrEqual(call.reachM);
  // Behind these doors it stands already; from another deck it has to come.
  expect(
    at(2, ...landing, {
      lifts: [{ ...row, phase: "idle", fromDeck: 3, toDeck: 3 }],
    }).call(lift.link.id),
  ).toMatchObject({ label: "Call", object: "Lift" });
  expect(at(2, ...landing).near).toContainEqual({
    sort: "link",
    id: lift.link.id,
  });
  expect(at(2, ...landing).lift).toBeUndefined();
  // Open in front of us: walk in.
  expect(
    at(2, ...landing, { lifts: [{ ...row, phase: "open" }] }).call(
      lift.link.id,
    ),
  ).toBeUndefined();
  // Farther away it is still there to ask for, as too far.
  const far = at(2, door.a[0] + out * 6, y).call(lift.link.id)!;
  expect(far.distanceM).toBeGreaterThan(far.reachM);
  const inside = at(2, (x0 + x1) / 2, (y0 + y1) / 2, {
    lifts: [{ ...row, phase: "moving", toDeck: 3, calls: 1 << 3 }],
    way: stationWayTo(
      { station, deck: 2, x: landing[0], y: landing[1] },
      "ring",
    ),
  });
  expect(inside.lift).toMatchObject({
    at: 2,
    to: 3,
    phase: "moving",
    called: [3],
    // The deck of the lit way, for its button.
    way: 3,
  });
  expect(inside.lift!.stops.map(({ deck }) => deck).sort()).toEqual([1, 2, 3]);
  expect(inside.lift!.stops.every(({ name }) => name)).toBe(true);
});

it("leads into the middle of a lift, and says so to somebody in its doors", () => {
  const door = lift.doors.get(2)!,
    middle = [(x0 + x1) / 2, (y0 + y1) / 2] as const,
    open = { lifts: [{ ...row, phase: "open", calls: 1 << 3 }] },
    sill = [
      door.a[0] + Math.sign(middle[0] - door.a[0]) * 0.1,
      (door.a[1] + door.b[1]) / 2,
    ] as const;
  expect(at(2, ...sill, open).lift?.inDoors).toBe(true);
  expect(at(2, ...middle, open).lift?.inDoors).toBeUndefined();
  const step = stationNextStep(
    { station, deck: 2, x: door.a[0] * 2 - middle[0], y: middle[1] },
    "ring",
  )!;
  expect([step.x, step.y]).toEqual(middle);
  expect(step.direction).toMatchObject({
    kind: "lift",
    deck: 3,
    inside: false,
  });
});

it("keeps the way from the hangars through the mess free of tables", () => {
  const pads = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    frame = stationDeckFrame(pads, "k", 2, {
      doors: new Set(pads.plan.doors.map(({ id }) => id)),
    })!,
    way = stationWayTo(
      {
        station: { ...station, planRevision: KEYSTONE_PLAN.revision },
        ...{ deck: 2, x: 77, y: 17 },
      },
      "general",
    )!.legs.find(({ room }) => room === "mess")!;
  for (const [i, b] of way.points.entries()) {
    const a = way.points[i - 1];
    for (let t = 0; a && t <= 1; t += 0.02)
      expect(
        canOccupyDeck(
          frame,
          {
            shipId: "k",
            deckId: stationDeckId("k", 2),
            position: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
          },
          STATION_BODY_RADIUS_M,
        ),
      ).toBe(true);
  }
});

it("leads back to the ship in its own hangar", () => {
  const plan = KEYSTONE_PLAN,
    lead = (deck: number, x: number, y: number) =>
      questLead({
        target: { kind: "station", planId: "tumbe" },
        spot: {
          station: { ...station, planRevision: plan.revision },
          deck,
          x,
          y,
        },
        ownShip: { deck: -1, x: 47, y: 16.5 },
        stations: [],
      }).deck;
  expect(lead(2, 89, 72)?.label).toMatch(/^(To your ship|Lift, deck -1)$/);
  expect(lead(-1, 60, 20)).toMatchObject({ label: "To your ship", deck: -1 });
  expect(lead(-1, 40, 0)?.label).toBe("Your ship");
  // From in front of its lock the star stands in that door, not behind the wall beside it.
  expect(
    stationNextStep(
      {
        station: { ...station, planRevision: plan.revision },
        ...{ deck: -1, x: 47, y: 16 },
      },
      "general",
    ),
  ).toMatchObject({ x: 47, y: 18 });
});

it("leads to the shuttle when the own ship is not at a berth there", () => {
  const lead = (x: number, y: number, shuttle: boolean) =>
    questLead({
      target: { kind: "station", planId: "tumbe" },
      spot: {
        station: { ...station, planRevision: KEYSTONE_PLAN.revision },
        ...{ deck: 2, x, y },
      },
      shuttle,
      stations: [],
    }).deck;
  expect(lead(89, 72, true)?.label).toBe("To the shuttle");
  expect(lead(121, 111, true)?.label).toBe("Shuttle");
  // While the ship is still coming in, nothing leads anywhere.
  expect(lead(89, 72, false)).toBeUndefined();
});

it("tells only the person at the door that it is shut for them", () => {
  const way = [...ways.doorways.values()].find(({ staffOnly }) => staffOnly)!,
    across = 1 - way.axis;
  const spot = (off: number) => {
    const p = [(way.a[0] + way.b[0]) / 2, (way.a[1] + way.b[1]) / 2];
    p[across]! += off;
    return p as [number, number];
  };
  const doors = [
    {
      wayId: way.id,
      open: false,
      fromOpen: 0,
      sinceMicros: 1n,
      locked: false,
      refused: true,
    },
  ];
  expect(at(way.door.deck, ...spot(1), { doors }).notice).toEqual({
    kind: "staff-only",
  });
  expect(at(way.door.deck, ...spot(9), { doors }).notice).toBeUndefined();
});

it("offers the button of a blast door while it is shut", () => {
  const way = [...ways.doorways.values()].find(
      ({ timing }) => timing.mode === "button",
    )!,
    p = [(way.a[0] + way.b[0]) / 2, (way.a[1] + way.b[1]) / 2];
  p[1 - way.axis]! += 1;
  const rows = (open: boolean) => ({
    doors: [
      {
        wayId: way.id,
        open,
        fromOpen: 0,
        sinceMicros: 1n,
        locked: false,
        refused: false,
      },
    ],
  });
  const shut = at(way.door.deck, p[0]!, p[1]!),
    id = way.id.replace(/~b$/, "");
  expect(shut.door(id)).toMatchObject({
    label: "Open",
    object: "Door",
    run: { kind: "door" },
  });
  expect(shut.near).toContainEqual({ sort: "door", id: way.id });
  if (!way.pair)
    expect(
      at(way.door.deck, p[0]!, p[1]!, rows(true)).door(id),
    ).toBeUndefined();
});

it("offers the lock of a door and the bar of a gate to staff only, close by", () => {
  const way = ways.doorways.get("atrium--lobby")!,
    spot = (off: number) => {
      const p = [(way.a[0] + way.b[0]) / 2, (way.a[1] + way.b[1]) / 2];
      p[1 - way.axis]! += off;
      return p as [number, number];
    };
  const { deck } = way.door;
  expect(at(deck, ...spot(1)).staff).toBeUndefined();
  expect(at(deck, ...spot(1), { staff: true }).staff).toEqual({
    kind: "door",
    id: way.id,
    shut: false,
  });
  expect(at(deck, ...spot(2), { staff: true }).staff).toBeUndefined();
  const doors = [
    {
      wayId: way.id,
      open: false,
      fromOpen: 0,
      sinceMicros: 1n,
      locked: true,
      refused: false,
    },
  ];
  expect(at(deck, ...spot(1), { staff: true, doors }).staff?.shut).toBe(true);

  const gate = [...ways.gates.values()][0]!,
    x = (gate.a[0] + gate.b[0]) / 2,
    y = gate.a[1] + 1;
  expect(at(gate.deck, x, y).staff).toBeUndefined();
  expect(at(gate.deck, x, y, { staff: true }).staff).toEqual({
    kind: "gate",
    id: gate.id,
    shut: false,
  });
  const gates = [
    { gateId: gate.id, closed: true, shows: "ready", sinceMicros: 1n },
  ];
  expect(at(gate.deck, x, y, { staff: true, gates }).staff?.shut).toBe(true);
});

const dark = (sinceMicros: bigint) =>
  KEYSTONE_SERVICES.sections.map(({ id }) => ({
    sectionId: id,
    level: "emergency",
    motion: false,
    sinceMicros,
  }));
const clock = () => 3_600_000;
it("sends people to the stairs when a lift has no power", () => {
  const door = lift.doors.get(2)!,
    out = door.side === "e" ? 1 : -1,
    y = (door.a[1] + door.b[1]) / 2;
  const view = at(2, door.a[0] + out * 1.2, y, { sections: dark(1n), clock });
  expect(view.call(lift.link.id)!.refusal).toBe("No power");
  expect(view.notice).toEqual({ kind: "no-power", way: "lift" });
  const inside = at(2, (x0 + x1) / 2, (y0 + y1) / 2, {
    sections: dark(1n),
    clock,
  });
  expect(inside.lift?.dead).toBe(true);
});
it("offers the crank only when the door's own cell is empty", () => {
  const {
      id,
      at: spot,
      deck,
    } = KEYSTONE_PLAN.doors.find((d) => d.kind === "sliding")!,
    along = ways.doorways.get(id)!.axis === 0,
    here = [spot[0] + (along ? 0 : 1), spot[1] + (along ? 1 : 0)] as const;
  const look = (since: bigint, open = false) =>
    at(deck, ...here, {
      sections: dark(since),
      clock,
      doors: open
        ? [
            {
              wayId: id,
              open,
              fromOpen: 0,
              sinceMicros: 1n,
              locked: false,
              refused: false,
            },
          ]
        : [],
    });
  expect(look(3_500_000_000n).door(id)).toBeUndefined();
  expect(look(1n).door(id)).toMatchObject({
    label: "Crank open",
    run: { kind: "door", id },
  });
  expect(look(1n).notice).toEqual({ kind: "no-power", way: "door" });
  expect(look(1n, true).door(id)?.label).toBe("Crank shut");
});

it("leads up to the hatch of the own ship, and to the door of its hangar", () => {
  const spot = { station, deck: 2, x: 130, y: 123 },
    plan = KEYSTONE_PLAN,
    seen = new Set(plan.rooms.filter((r) => !r.secret).map(({ id }) => id));
  for (const berth of plan.berths) {
    if (berth.kind === "eva") continue;
    const way = shipWayTo(spot, berth.id, seen)!,
      room = plan.rooms.find(({ id }) => id === way.to)!;
    expect(way.berth, berth.id).toBe(berth.id);
    if (berth.hangar) {
      expect(way.to, berth.id).toBe(berth.hangar);
      // The ship stands before whoever comes in, so the way is done.
      expect(wayIsDone(plan, way, room.id)).toBe(true);
      continue;
    }
    const [x, y] = way.legs.at(-1)!.points.at(-1)!;
    expect(Math.hypot(x - berth.at[0], y - berth.at[1]), berth.id).toBeLessThan(
      4,
    );
    expect(way.distance).toBeGreaterThan(
      stationWayTo(spot, room.id, seen)?.distance ?? 0,
    );
    // In the hall of the berths it goes on to the right one.
    expect(wayIsDone(plan, way, room.id)).toBe(false);
  }
  const other = stationWayTo(spot, "security", seen)!;
  expect(wayIsDone(plan, other, "security")).toBe(true);
  expect(wayIsDone(plan, other, "atrium")).toBe(false);
});

it("marks the destination of the map door by door, before the job", () => {
  const plan = KEYSTONE_PLAN,
    spot = (deck: number, x: number, y: number) => ({
      station: { ...station, planRevision: plan.revision },
      ...{ deck, x, y },
    }),
    street = spot(2, 60, 60),
    seen = new Set(plan.rooms.map(({ id }) => id));
  const way = stationWayTo(street, "general", seen)!;
  const first = chosenLead({ spot: street, way });
  expect(first).toMatchObject({ waypoint: true, room: "street", deck: 2 });
  // Along the way of the map, which goes only through what they know, not along the shortest one.
  const gate = way.legs[1]!.room,
    round = stationWayTo(
      street,
      "general",
      new Set([...seen].filter((id) => id !== gate)),
    )!;
  expect(round.legs.map(({ room }) => room)).not.toContain(gate);
  expect(chosenLead({ spot: street, way: round })).not.toEqual(first);
  // Where the job leads into the same room, its own mark is the better one.
  const job = { kind: "station", planId: plan.id, room: "general" } as const;
  expect(chosenLead({ spot: street, way, job })).toBeUndefined();
  expect(
    chosenLead({ spot: street, way, job: { ...job, room: "wharf" } }),
  ).toEqual(first);
  // To the ship as far as its hatch.
  const ship = shipWayTo(street, "N2", seen)!,
    ownShip = { deck: 2, x: 134, y: 137 };
  expect(chosenLead({ spot: street, way: ship, ownShip })?.label).toBe(
    "To your ship",
  );
  expect(
    chosenLead({ spot: spot(2, 120, 133), way: ship, ownShip }),
  ).toMatchObject({ x: 134, y: 137, label: "Your ship" });
  // It has left: nothing to walk to.
  expect(chosenLead({ spot: street, way: ship })).toBeUndefined();
});
