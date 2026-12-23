import { expect, it } from "vitest";
import { stationWaysView, type StationWaysInput } from "./station-ways";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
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
    Pick<StationWaysInput, "doors" | "lifts" | "gates" | "staff">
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
  expect(at(2, ...landing).action).toEqual({
    kind: "lift",
    id: lift.link.id,
    deck: 2,
    label: "Call lift",
  });
  expect(at(2, ...landing).lift).toBeUndefined();
  // Open in front of us: walk in.
  expect(
    at(2, ...landing, { lifts: [{ ...row, phase: "open" }] }).action,
  ).toBeUndefined();
  const inside = at(2, (x0 + x1) / 2, (y0 + y1) / 2, {
    lifts: [{ ...row, phase: "moving", toDeck: 3, calls: 1 << 3 }],
  });
  expect(inside.lift).toMatchObject({
    at: 2,
    to: 3,
    phase: "moving",
    called: [3],
  });
  expect(inside.lift!.stops.map(({ deck }) => deck).sort()).toEqual([1, 2, 3]);
  expect(inside.lift!.stops.every(({ name }) => name)).toBe(true);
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
  expect(at(way.door.deck, p[0]!, p[1]!).action).toMatchObject({
    kind: "door",
    id: way.id,
  });
  expect(at(way.door.deck, p[0]!, p[1]!, rows(true)).action).toBeUndefined();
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
