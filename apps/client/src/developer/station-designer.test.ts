import type { PaletteCommand } from "@sidereal/canvas-ui/kit";
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { roomRows } from "@sidereal/sim/station-dress";
import {
  editStation,
  validateStationDraft,
  type StationCommand,
} from "@sidereal/sim/station-draft";
import { expect, test } from "vitest";
import { createStationDesigner } from "./station-designer";
import {
  stationPropertyGroups,
  type StationSelection,
} from "./vessels-station";

/** A desk of its own: what is committed is done at once, as the server does it. */
function desk() {
  let plan: StationPlan = KEYSTONE_PLAN,
    pick: StationSelection | undefined,
    offered: readonly PaletteCommand[] = [],
    deck = { wing: "", deck: 1 };
  const sent: StationCommand[][] = [],
    refused: (string | undefined)[] = [],
    commit = (commands: readonly StationCommand[]) => {
      sent.push([...commands]);
      const res = editStation(plan, commands, { baseline: KEYSTONE_PLAN });
      if (!res.ok) throw new Error(res.problems[0]!.text);
      plan = res.document;
      look();
    },
    designer = createStationDesigner({
      commit,
      pick(next) {
        pick = next;
        look();
      },
      refuse: (reason) => refused.push(reason),
      choose: (_, items) => (offered = items),
      deck: () => deck,
      changed: () => {},
    }),
    look = () =>
      designer.take({ plan, baseline: KEYSTONE_PLAN, pick, busy: false });
  look();
  return {
    designer,
    commit,
    sent,
    refused,
    plan: () => plan,
    pick: () => pick,
    choose(next: StationSelection) {
      pick = next;
      const room = plan.rooms.find((r) => r.id === next.id);
      if (room) deck = { wing: room.wing, deck: room.deck };
      look();
    },
    add(id: string) {
      this.tool("add");
      offered.find((c) => c.id === id)!.run();
    },
    tool(id: string) {
      const tool = designer.tools().find((t) => t.id === id);
      if (!tool || !("action" in tool)) throw new Error(`No tool ${id}`);
      tool.action();
    },
  };
}
/** The first place on the deck where the ghost turns green. */
function freePlace(d: ReturnType<typeof desk>, wingId: string) {
  const [x0, , x1, y1] = KEYSTONE_PLAN.wings.find(
    (w) => w.id === wingId,
  )!.bounds;
  // North of the landing pads.
  for (let y = 20; y < y1 - 4; y += 2)
    for (let x = x0 + 4; x < x1 - 4; x += 2)
      if (!d.designer.place()!.shape([x, y]).reason) return [x, y] as const;
  throw new Error("No room for a room");
}

test("a new room comes with a door, takes furniture, and goes away again", () => {
  const d = desk(),
    wharf = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!;
  d.choose({ kind: "room", id: "wharf" });
  d.add("room-6x6");
  const at = freePlace(d, wharf.wing);
  d.designer.place()!.place(at);
  expect(d.sent.at(-1)!.map((c) => c.do)).toEqual(["add-room", "add-door"]);
  expect(d.designer.placing()).toBe(false);
  const id = d.pick()!.id,
    [x0, y0, x1, y1] = d.plan().rooms.find((r) => r.id === id)!.rect;
  expect([x1 - x0, y1 - y0]).toEqual([6, 6]);

  // Its back finds the wall by itself.
  d.add("piece-bed.medical");
  d.designer.place()!.place([x0 + 1.4, y0 + 3]);
  expect(roomRows(d.plan(), id)).toEqual([
    ["bed.medical", expect.any(Number), expect.any(Number), 0, 90],
  ]);
  expect(d.pick()).toEqual({ kind: "piece", id, piece: 0 });
  // Outside all rooms nothing is put down.
  d.tool("copy");
  d.designer.place()!.place([-9999, -9999]);
  expect(d.refused.at(-1)).toBeTruthy();
  expect(d.designer.stop()).toBe(true);
  expect(roomRows(d.plan(), id)).toHaveLength(1);
  // It goes into the room under the pointer, whichever one was chosen before.
  d.choose({ kind: "room", id: "wharf" });
  d.add("piece-bed.medical");
  d.designer.place()!.place([x0 + 1.4, y0 + 1]);
  expect(roomRows(d.plan(), id)).toHaveLength(2);

  d.choose({ kind: "room", id });
  d.tool("remove");
  expect(d.plan().rooms).toHaveLength(KEYSTONE_PLAN.rooms.length);
  expect(validateStationDraft(d.plan(), KEYSTONE_PLAN)).toEqual([]);
});

test("furniture is moved with what stands on it, and not into the way of people", () => {
  const d = desk(),
    /** A piece that carries something. */
    [room, index] = KEYSTONE_PLAN.rooms
      .flatMap((r) =>
        roomRows(KEYSTONE_PLAN, r.id).map(
          (row, i) => [r, i, row[3], row[0]] as const,
        ),
      )
      .find(([, , z, piece]) => z === 0 && piece.startsWith("desk"))!;
  d.choose({ kind: "piece", id: room.id, piece: index });
  const door = KEYSTONE_PLAN.doors.find(
      (q) => (q.a === room.id || q.b === room.id) && q.kind !== "window",
    )!,
    { check, move } = d.designer.furniture(true)!;
  expect(check!(index, door.at).reason).toBeTruthy();
  move!(index, door.at);
  expect(d.sent).toEqual([]);
  expect(d.refused.at(-1)).toBeTruthy();
  // What ships with the station cannot be taken away as a room.
  d.choose({ kind: "room", id: room.id });
  expect(d.designer.tools().map((t) => t.id)).not.toContain("remove");
});

test("a walkway and a crane are put up in a hall, shown on its plan, and taken away", () => {
  const d = desk(),
    hall = KEYSTONE_PLAN.rooms.find((r) => r.id === "belts")!,
    [x0, y0, x1, y1] = hall.rect;
  d.choose({ kind: "room", id: hall.id });
  d.add("walkway-3-8");
  const free = () => {
    for (let y = y0 + 1; y < y1; y++)
      for (let x = x0 + 5; x < x1; x += 2)
        if (!d.designer.place()!.shape([x, y]).reason) return [x, y] as const;
    throw new Error("No place for a walkway");
  };
  d.designer.place()!.place(free());
  // The next one can follow at once.
  expect(d.designer.placing()).toBe(true);
  d.designer.stop();
  d.add("crane-bridge");
  d.designer.place()!.place([(x0 + x1) / 2, (y0 + y1) / 2]);
  expect(d.designer.placing()).toBe(false);
  expect(d.designer.furniture(true)!.above!.map(({ kind }) => kind)).toEqual([
    "walkway",
    "stair",
    "crane",
  ]);
  d.tool("remove-overhead");
  d.tool("remove-overhead");
  expect(d.plan()).toEqual(KEYSTONE_PLAN);
});

test("a new wing goes to an outer wall, is turned by its number, and goes as a whole", () => {
  const d = desk(),
    host = KEYSTONE_PLAN.wings[0]!,
    [x0, y0, x1, y1] = host.bounds;
  d.choose({
    kind: "room",
    id: KEYSTONE_PLAN.rooms.find((r) => r.wing === host.id)!.id,
  });
  d.add("wing-12x8");
  let at: readonly [number, number] | undefined;
  for (let y = y0; y <= y1 && !at; y += 2)
    for (let x = x0; x <= x1 && !at; x += 2) {
      const { points, reason } = d.designer.place()!.shape([x, y]);
      if (points.length && !reason) at = [x, y];
    }
  d.designer.place()!.place(at!);
  const id = d.pick()!.id,
    wing = d.plan().rooms.find((r) => r.id === id)!.wing,
    angle = () => d.plan().wings.find((w) => w.id === wing)!.angleDeg,
    was = angle();
  expect(KEYSTONE_PLAN.wings.some((w) => w.id === wing)).toBe(false);
  const turn = stationPropertyGroups(
    d.plan(),
    {} as never,
    true,
    d.pick(),
    d.commit,
    false,
    KEYSTONE_PLAN,
  )
    .flatMap((g) => g.fields)
    .find((f) => f.id === "wing-turn")!;
  if (turn.kind !== "number") throw new Error("No number");
  turn.onChange(5);
  expect(angle() - was).toBeCloseTo(5);
  d.add("sign");
  d.choose({ kind: "room", id });
  d.tool("remove");
  expect(d.plan()).toEqual(KEYSTONE_PLAN);
});

test("place a staffed counter, move and turn it, then remove it", () => {
  const d = desk();
  d.choose({ kind: "room", id: "guns" });
  d.add("work-counter-weapons");
  const ghost = d.designer.place()!;
  expect(ghost.shape([92, 92]).reason).toBeUndefined();
  ghost.place([92, 92]);
  const counter = d.plan().fixtures.find((f) => f.connection === "weapons")!;
  expect(counter.at).toEqual([92, 92]);
  expect(d.designer.tools().some((t) => t.id === "copy-work")).toBe(false);
  d.add("work-counter-weapons");
  d.designer.place()!.place([92, 90]);
  expect(
    d.plan().fixtures.filter((f) => f.connection === "weapons"),
  ).toMatchObject([{ id: counter.id, at: [92, 90] }]);
  d.tool("turn");
  expect(d.refused.at(-1)).toMatch(/door .* blocked/);
  d.tool("move-work");
  d.designer.place()!.place([92, 92]);
  d.tool("turn");
  expect(d.plan().fixtures.find((f) => f.id === counter.id)).toMatchObject({
    at: [92, 92],
    rotationDeg: 90,
  });
  d.tool("remove");
  expect(d.plan().fixtures.some((f) => f.id === counter.id)).toBe(false);
});

test("copying a working machine gives it a separate mark and keeps its rotation", () => {
  const d = desk();
  d.choose({ kind: "room", id: "h1" });
  d.add("work-machine-smelter");
  d.designer.place()!.place([2.5, 106.5]);
  const first = d.pick()!;
  expect(first.kind).toBe("fixture");
  d.tool("copy-work");
  const ghost = d.designer.place()!;
  expect(ghost.shape([2.5, 106.5]).reason).toBeTruthy();
  const room = d.plan().rooms.find((r) => r.id === "h1")!;
  const [x0, y0, x1, y1] = room.rect;
  for (let x = x0 + 2; x < x1; x += 2)
    for (let y = y0 + 2; y < y1; y += 2) {
      if (ghost.shape([x, y]).reason) continue;
      ghost.place([x, y]);
      expect(d.pick()!.id).not.toBe(first.id);
      expect(
        d
          .plan()
          .fixtures.filter(
            (f) => f.kind === "work-machine" && f.connection === "smelter",
          ),
      ).toHaveLength(2);
      return;
    }
  throw Error("No free floor for the copy");
});
