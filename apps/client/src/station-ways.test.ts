import { expect, it } from "vitest";
import { stationWaysView, type StationWaysInput } from "./station-ways";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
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
    Pick<
      StationWaysInput,
      "doors" | "lifts" | "gates" | "staff" | "sections" | "clock"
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
  expect(view.action).toBeUndefined();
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
  expect(look(3_500_000_000n).action).toBeUndefined();
  expect(look(1n).action).toEqual({ kind: "door", id, label: "Crank open" });
  expect(look(1n).notice).toEqual({ kind: "no-power", way: "door" });
  expect(look(1n, true).action?.label).toBe("Crank shut");
});
it("offers the switch panel in the reactor hall", () => {
  const panel = KEYSTONE_SERVICES.consoles.find((c) => c.room === "plant")!;
  expect(at(panel.deck, panel.at[0], panel.at[1] - 1.6).action).toMatchObject({
    kind: "power-console",
    id: panel.id,
  });
  expect(at(panel.deck, panel.at[0], panel.at[1] - 6).action?.kind).not.toBe(
    "power-console",
  );
});
