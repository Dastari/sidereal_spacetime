import { expect, test } from "vitest";
import {
  KEYSTONE_PLAN,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  editStation,
  stationComparison,
  type StationCommand,
} from "./station-draft";
import { roomRows } from "./station-dress";
import { doorAt, doorsInto, outsideFaults, roomAt } from "./station-place";
import { furnishOf } from "./station-structure";

const WING = KEYSTONE_PLAN.wings[0]!,
  [X0, Y0, X1, Y1] = WING.bounds,
  edit = (commands: readonly StationCommand[], plan = KEYSTONE_PLAN) =>
    editStation(plan, commands, { baseline: KEYSTONE_PLAN });
/** The first place on a deck where a room of 4 x 4 m can stand and open. */
function placed() {
  for (const deck of WING.decks)
    for (let x = X0 + 4; x < X1; x += 6)
      for (let y = Y0 + 4; y < Y1; y += 6) {
        const spot = roomAt(KEYSTONE_PLAN, WING.id, deck, [x, y], [4, 4]);
        if (spot.wrong) continue;
        for (const door of doorsInto(KEYSTONE_PLAN, spot)) {
          const commands: StationCommand[] = [
              { do: "add-room", room: spot.room },
              { do: "add-door", door },
            ],
            done = edit(commands);
          if (done.ok) return { spot, door, commands, done };
        }
      }
  throw Error("nowhere");
}

test("a new room comes with a door, can be furnished, and goes again", () => {
  const { spot, done } = placed(),
    { room } = spot,
    [x0, y0, x1, y1] = room.rect,
    middle: StationPoint = [(x0 + x1) / 2, (y0 + y1) / 2],
    dressed = edit(
      [
        {
          do: "set-furniture",
          room: room.id,
          rows: [["table.low", ...middle, 0, 0]],
        },
      ],
      done.document,
    );
  if (!dressed.ok) throw Error(dressed.problems[0]!.text);
  expect(furnishOf(dressed.document)!.blockers[room.id]).toHaveLength(1);
  expect(
    stationComparison(KEYSTONE_PLAN, dressed.document).lines.join(),
  ).toContain("Furniture in New room: 1 added");
  const back = [dressed, done].reduce((plan, { undo }) => {
    const taken = edit(undo, plan);
    if (!taken.ok) throw Error(taken.problems[0]!.text);
    return taken.document;
  }, dressed.document);
  expect(back).toEqual(KEYSTONE_PLAN);
});

test("a door goes into the nearest wall, never onto another one", () => {
  const door = KEYSTONE_PLAN.doors.find(
      (d) => d.width === 2 && d.wing === WING.id,
    )!,
    again = doorAt(KEYSTONE_PLAN, WING.id, door.deck, door.at);
  expect(again.wrong).toBe("There is a door already");
  expect(
    doorAt(KEYSTONE_PLAN, WING.id, door.deck, [X0 - 50, Y0 - 50]).wrong,
  ).toMatch(/Point at a wall/);
});

test("no room stands before a berth", () => {
  const berth = KEYSTONE_PLAN.berths.find((b) => b.kind === "collar")!,
    room = KEYSTONE_PLAN.rooms.find((r) => r.id === berth.room)!,
    [x, y] = [
      berth.at[0] + 8 * berth.normal[0],
      berth.at[1] + 8 * berth.normal[1],
    ].map(Math.round) as StationPoint;
  expect(
    outsideFaults(KEYSTONE_PLAN, {
      ...room,
      ...{ id: "new", rect: [x - 2, y - 2, x + 2, y + 2] },
    }).map((f) => f.key),
  ).toContain(`outside:new:berth:${berth.id}`);
});

test("furniture that blocks a door is refused, and so is taking a seat somebody sits on", () => {
  const rows = roomRows(KEYSTONE_PLAN, "guns"),
    door = KEYSTONE_PLAN.doors.find((d) => d.a === "guns" || d.b === "guns")!,
    into = door.at[1] < 95 ? 1 : -1,
    said = (room: string, next: typeof rows) => {
      const done = edit([{ do: "set-furniture", room, rows: next }]);
      return done.ok ? "" : done.problems[0]!.text;
    };
  expect(
    said("guns", [...rows, ["shelf", door.at[0], door.at[1] + into, 0, 0]]),
  ).toMatch(/is blocked/);
  expect(
    said(
      "guns",
      rows.filter(([p]) => !p.startsWith("till")),
    ),
  ).toMatch(/needs its counter/);
  const seats = roomRows(KEYSTONE_PLAN, "arrivals"),
    first = seats.findIndex(([p]) => p === "seat.row.3");
  expect(
    said(
      "arrivals",
      seats.filter((_, i) => i !== first),
    ),
  ).toMatch(/sits on this kind/);
});
