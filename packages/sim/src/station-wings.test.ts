import { expect, test } from "vitest";
import {
  KEYSTONE_PLAN,
  STATION_PLANS,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  editStation,
  readStationCommands,
  stationComparison,
  type StationCommand,
} from "./station-draft";
import { doorsInto, roomAt } from "./station-place";
import { compileStation, wingToStation } from "./station-structure";
import { crossedWings, passageFaults, wingAt, wingTurn } from "./station-wings";

const PLAN = KEYSTONE_PLAN,
  edit = (commands: readonly StationCommand[], plan: StationPlan = PLAN) =>
    editStation(plan, commands, { baseline: PLAN }),
  done = (commands: readonly StationCommand[], plan?: StationPlan) => {
    const res = edit(commands, plan);
    if (!res.ok) throw Error(res.problems[0]!.text);
    return res;
  },
  refused = (commands: readonly StationCommand[], plan?: StationPlan) => {
    const res = edit(commands, plan);
    return res.ok ? "" : res.problems[0]!.text;
  };
/** Every wing of this size that finds a wall, and what the station says to it. */
function* spots(size: readonly [number, number]) {
  for (const wing of PLAN.wings) {
    const [x0, y0, x1, y1] = wing.bounds;
    for (const deck of wing.decks)
      for (let x = x0; x <= x1; x += 5)
        for (let y = y0; y <= y1; y += 5) {
          const { placed } = wingAt(PLAN, wing.id, deck, [x, y], size, 5);
          if (placed) yield { do: "add-wing", ...placed } as const;
        }
  }
}
type NewWing = ReturnType<typeof spots> extends Generator<infer A> ? A : never;
let free: NewWing | undefined;
/** A small wing the station takes; looked for once, because every try builds the station. */
function placed() {
  if (free) return free;
  for (const add of spots([12, 8])) if (edit([add]).ok) return (free = add);
  throw Error("nowhere");
}

test("the wings that ship with a station break none of the rules", () => {
  for (const plan of STATION_PLANS) {
    expect(passageFaults(plan)).toEqual([]);
    expect(plan.rooms.flatMap((r) => crossedWings(plan, r))).toEqual([]);
  }
});

test("a new wing is reached through its passage, grows, turns, and goes again", () => {
  const add = placed(),
    { wing, room, joint } = add;
  // What the browser sends is what the server reads.
  expect(readStationCommands(JSON.parse(JSON.stringify([add])))).toEqual([add]);
  const built = done([add]),
    station = compileStation(built.document),
    at = (local: StationPoint, plan = built.document) =>
      wingToStation(
        plan.wings.find((w) => w.id === wing.id)!,
        local,
      );
  // Floor all the way from the old room into the new one.
  const host = PLAN.wings.find((w) => w.id === joint.a.wing)!,
    from = wingToStation(host, joint.a.at),
    to = at([2, joint.b.at[1]]);
  for (let i = 1; i <= 20; i++) {
    const [x, y] = [0, 1].map((k) => from[k]! + ((to[k]! - from[k]!) * i) / 20);
    expect(station.roomAt(joint.deck, x!, y!)).toBeDefined();
  }

  const turned = done(
      [{ do: "turn-wing", id: wing.id, turnDeg: 5 }],
      built.document,
    ),
    [x0, y0, x1, y1] = room.rect,
    larger = done(
      [
        {
          do: "set-room",
          id: room.id,
          patch: { rect: [x0, y0, x1 + 2, y1] },
        },
      ],
      turned.document,
    );
  expect(wingTurn(larger.document, wing.id)!.turnDeg).toBe(5);
  expect(larger.document.wings.find((w) => w.id === wing.id)!.bounds).toEqual([
    ...[x0, y0, x1 + 2, y1],
  ]);
  const more = roomAt(
      larger.document,
      wing.id,
      room.deck,
      [x1 + 5, (y0 + y1) / 2],
      [4, 4],
    ),
    [door] = doorsInto(larger.document, more);
  expect(more.wrong).toBeUndefined();
  const two = done(
    [
      { do: "add-room", room: more.room },
      { do: "add-door", door: door! },
    ],
    larger.document,
  );
  compileStation(two.document);
  expect(refused([{ do: "remove-wing", id: wing.id }], two.document)).toMatch(
    /other rooms/,
  );
  expect(stationComparison(PLAN, two.document).lines.join()).toContain(
    "a wing at the end of a passage",
  );
  const back = [two, larger, turned, built].reduce(
    (plan, { undo }) => done(undo, plan).document,
    two.document,
  );
  expect(back).toEqual(PLAN);
});

test("a new wing stands in nobody's way", () => {
  const missing = new Set([/in another wing/, /berth|lane|parked/]);
  // All over the station, not wall by wall: both reasons turn up within a few tries.
  const tries = [...spots([24, 16])];
  let step = 37;
  while (tries.length % step === 0) step += 2;
  for (let i = 0; i < tries.length; i++) {
    const said = refused([tries[(i * step) % tries.length]!]);
    for (const what of missing) if (what.test(said)) missing.delete(what);
    if (!missing.size) break;
  }
  expect([...missing]).toEqual([]);
  const add = placed();
  // A wing beside the station without a passage is no part of it.
  expect(
    refused([
      {
        ...add,
        wing: { ...add.wing, origin: [add.wing.origin[0] + 400, 0] },
      },
    ]),
  ).toMatch(/passage/);
  expect(refused([{ do: "remove-wing", id: PLAN.wings[0]!.id }])).toMatch(
    /stays/,
  );
});
