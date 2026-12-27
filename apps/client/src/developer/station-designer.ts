/**
 * Working on the rooms, doors and furniture of a station draft (#876). What somebody does on the
 * floor plan becomes station commands; the server runs the same rules again.
 */
import type {
  StationFurnitureProps,
  StationPlacingProps,
} from "@sidereal/canvas-ui/developer";
import {
  iconPainter,
  nameText,
  type PaletteCommand,
  type PropertyGroup,
  type ToolbarItem,
} from "@sidereal/canvas-ui/kit";
import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import {
  STATION_PIECES,
  stationPieceName,
} from "@sidereal/content/station-furnish-pieces";
import type {
  StationPlan,
  StationFixture,
  StationPoint,
  StationRect,
  StationRoom,
} from "@sidereal/content/station-plan";
import {
  moveWithWalls,
  movePiece,
  roomRows,
  snapPiece,
  standingInRoom,
  stationPieceFootprint,
  withLoad,
} from "@sidereal/sim/station-dress";
import type { CraneKind } from "@sidereal/content/gantry";
import {
  CRANE_NAMES,
  craneAt,
  craneWords,
  roomOverhead,
  walkwayAt,
  type RoomOverhead,
  type WalkwayTool,
} from "@sidereal/sim/overhead-place";
import {
  editStation,
  isServiceFixture,
  stationProtectedIds,
  type StationCommand,
} from "@sidereal/sim/station-draft";
import { doorAt, doorsInto, roomAt } from "@sidereal/sim/station-place";
import {
  isAddedWing,
  PASSAGE_M,
  wingAt,
  type PlacedWing,
} from "@sidereal/sim/station-wings";
import {
  workChoices,
  snapWork,
  type WorkChoice,
} from "@sidereal/sim/station-work";
import {
  stationFixtureSize,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";
import type { StationSelection } from "./vessels-station";

export interface StationWork {
  readonly plan: StationPlan;
  readonly baseline: StationPlan;
  readonly pick?: StationSelection;
  readonly busy: boolean;
}
export interface StationDesignerHost {
  readonly commit: (commands: readonly StationCommand[]) => void;
  readonly pick: (pick: StationSelection | undefined) => void;
  /** Why something does not go, or nothing when it is settled. */
  readonly refuse: (reason: string | undefined) => void;
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  /** The deck on the screen, and how many metres a pointer is off by. */
  readonly deck: () => { wing: string; deck: number; near?: number };
  readonly changed: () => void;
  /** Goes to where people get their places, for one more in this room. */
  readonly addPerson?: (planId: string, room: string) => void;
}

/** Lengths of a gantry walkway. Beside another one it becomes a part of it. */
const WALKWAYS_M = [2, 4, 8, 12, 16] as const;
const ROOM_SIZES = [
  [4, 4],
  [6, 6],
  [8, 6],
  [10, 8],
  [12, 10],
  [16, 12],
] as const;
/** Away from the station, and along its wall. */
const WING_SIZES = [
  [12, 8],
  [16, 12],
  [24, 16],
] as const;
const GROUPS: Readonly<Record<string, string>> = {
  ...{ combat: "Training", control: "Control room", counters: "Counters" },
  ...{ cargo: "Cargo", displays: "Shelves and displays", drones: "Drones" },
  ...{ goods: "Goods", green: "Plants", habitat: "Homes", kitchen: "Kitchen" },
  ...{ living: "Living rooms", medical: "Medical", office: "Office" },
  ...{ power: "Power", public: "Public places", seating: "Seats" },
  ...{ security: "Security", showroom: "Showroom", works: "Workshop" },
  crane: "Gantries and cranes",
};
type WorkTool = {
  what: "work";
  choice: WorkChoice;
  turn: number;
  moves?: string;
  text?: string;
};
type Placing =
  | WorkTool
  | { readonly what: "room"; readonly size: readonly [number, number] }
  | { readonly what: "wing"; readonly size: readonly [number, number] }
  | { readonly what: "door"; readonly moves?: string }
  | { readonly what: "walkway"; tool: WalkwayTool }
  | { readonly what: "crane"; readonly kind: Exclude<CraneKind, "dock"> }
  | {
      readonly what: "piece";
      readonly piece: string;
      /** Left out until somebody turns it: its back goes to the nearest wall. */
      turn?: number;
      readonly paint?: string;
    };

type Point = StationPlacingProps["shape"] extends (at: infer P) => unknown
  ? P
  : never;
const cornersOf = ([x0, y0, x1, y1]: StationRect): StationPoint[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const within = ([x0, y0, x1, y1]: StationRect, [x, y]: StationPoint) =>
  x > x0 && x < x1 && y > y0 && y < y1;
/** Its back to the nearest wall, when there is one near. */
function turnAt([x0, y0, x1, y1]: StationRect, [x, y]: StationPoint): number {
  const walls = [y1 - y, x - x0, y - y0, x1 - x],
    near = Math.min(...walls);
  return near < 1.5 ? walls.indexOf(near) * 90 : 0;
}
/** Small things go on top of what stands there already. */
function heightAt(
  rows: readonly StationFurnishRow[],
  piece: string,
  at: StationPoint,
): number {
  const facts = STATION_PIECES.get(piece);
  if (!facts || facts.boxes.length || facts.group === "green") return 0;
  return rows.reduce((top, row) => {
    const { rect, topM } = stationPieceFootprint(row);
    return STATION_PIECES.get(row[0])?.boxes.length &&
      within(rect, at) &&
      topM < 1.4
      ? Math.max(top, topM)
      : top;
  }, 0);
}

const addWing = (placed: PlacedWing): StationCommand => ({
  ...{ do: "add-wing", ...placed },
});
/** The commands for walls that were moved: what stood at a wall goes with it. */
export function resizeCommands(
  plan: StationPlan,
  roomId: string,
  rect: StationRect,
): StationCommand[] {
  const room = plan.rooms.find((r) => r.id === roomId),
    rows = roomRows(plan, roomId),
    moved = room && moveWithWalls(rows, room.rect, rect);
  return [
    { do: "set-room", id: roomId, patch: { rect } },
    ...(moved && moved.join() !== rows.join()
      ? [{ do: "set-furniture" as const, room: roomId, rows: moved }]
      : []),
  ];
}
const NOTHING: RoomOverhead = { gantries: [], cranes: [] };
const hasOverhead = (plan: StationPlan, room: string) => {
  const { gantries, cranes } = roomOverhead(plan, room);
  return gantries.length + cranes.length > 0;
};
/** A room with everything that is part of it. */
export function removeRoomCommands(
  plan: StationPlan,
  id: string,
): StationCommand[] {
  return [
    ...plan.doors
      .filter((d) => d.a === id || d.b === id)
      .map((d) => ({ do: "remove-door" as const, id: d.id })),
    ...plan.fixtures
      .filter((f) => f.room === id)
      .map((f) => ({ do: "remove-fixture" as const, id: f.id })),
    ...(plan.furnish?.rooms[id]
      ? [{ do: "set-furniture" as const, room: id, rows: null }]
      : []),
    ...(hasOverhead(plan, id)
      ? [{ do: "set-overhead" as const, room: id, overhead: NOTHING }]
      : []),
    { do: "remove-room", id },
  ];
}

/** What hangs over the floor of a room, for the floor plan. */
const aboveIn = (
  plan: StationPlan,
  room: string,
): NonNullable<StationFurnitureProps["above"]> => {
  const { gantries, cranes } = roomOverhead(plan, room);
  return [
    ...gantries.flatMap(({ floors, stairs }) => [
      ...floors.map((r) => ({
        corners: cornersOf(r),
        kind: "walkway" as const,
      })),
      ...stairs.map(({ rect }) => ({
        corners: cornersOf(rect),
        kind: "stair" as const,
      })),
    ]),
    ...cranes.map(({ field, at }) => ({
      corners: cornersOf(
        field ?? [at![0] - 0.5, at![1] - 0.5, at![0] + 0.5, at![1] + 0.5],
      ),
      kind: "crane" as const,
    })),
  ];
};
/** A new wing that begins with this room, with everything that is in it. */
function removeWingCommands(
  plan: StationPlan,
  room: string,
): StationCommand[] | undefined {
  const wing = plan.joints.find((j) => j.b.room === room)?.b.wing;
  if (!wing || !isAddedWing({ id: wing })) return undefined;
  const first = removeRoomCommands(plan, room).slice(0, -1),
    gone = new Set(first.map((c) => ("id" in c ? c.id : "")));
  return [
    ...first,
    ...plan.rooms
      .filter((r) => r.wing === wing && r.id !== room)
      .flatMap((r) => removeRoomCommands(plan, r.id))
      // A door between two of its rooms goes once.
      .filter((c) => {
        if (c.do !== "remove-door") return true;
        const again = gone.has(c.id);
        gone.add(c.id);
        return !again;
      }),
    { do: "remove-wing", id: wing },
  ];
}

export function createStationDesigner(host: StationDesignerHost) {
  let work: StationWork | undefined,
    placing: Placing | undefined,
    /** The answers for one plan: the pointer asks for the same place many times. */
    asked = new Map<string, string | undefined>(),
    about: StationPlan | undefined;

  const refusal = (commands: readonly StationCommand[]) => {
    if (about !== work!.plan) {
      about = work!.plan;
      asked = new Map();
    }
    const key = JSON.stringify(commands);
    if (!asked.has(key)) {
      const res = editStation(work!.plan, commands, {
        baseline: work!.baseline,
      });
      asked.set(
        key,
        res.ok
          ? undefined
          : (res.problems[0]?.text ?? "This does not go together"),
      );
    }
    return asked.get(key);
  };
  const run = (commands: readonly StationCommand[]) => {
    if (!work || work.busy) return false;
    const wrong = refusal(commands);
    host.refuse(wrong);
    if (wrong) return false;
    host.commit(commands);
    return true;
  };
  const stop = () => {
    placing = undefined;
    host.changed();
  };
  const start = (next: Placing) => {
    placing = next;
    host.refuse(undefined);
    host.changed();
  };
  const roomOf = (id: string | undefined) =>
    work?.plan.rooms.find((r) => r.id === id);
  /** The room somebody works in. */
  const openRoom = (): StationRoom | undefined => {
    const pick = work?.pick;
    if (!pick) return undefined;
    if (pick.kind === "room" || pick.kind === "piece") return roomOf(pick.id);
    return pick.kind === "fixture"
      ? roomOf(work!.plan.fixtures.find((f) => f.id === pick.id)?.room)
      : undefined;
  };
  /** The room under the pointer, on the deck that is shown. */
  const roomUnder = (at: StationPoint): StationRoom | undefined => {
    const { wing, deck } = host.deck();
    return work?.plan.rooms.find(
      (r) => r.wing === wing && r.deck === deck && within(r.rect, at),
    );
  };
  const picked = () => {
    const pick = work?.pick;
    if (pick?.kind !== "piece") return undefined;
    const rows = roomRows(work!.plan, pick.id),
      row = rows[pick.piece],
      room = roomOf(pick.id);
    return row && room ? { rows, row, room, index: pick.piece } : undefined;
  };
  const setRows = (room: string, rows: readonly StationFurnishRow[]) =>
    run([{ do: "set-furniture", room, rows }]);

  const newRow = (
    p: Extract<Placing, { what: "piece" }>,
    room: StationRoom,
    at: StationPoint,
  ): StationFurnishRow => {
    const rows = roomRows(work!.plan, room.id),
      turn = p.turn ?? turnAt(room.rect, at),
      z = Math.round(heightAt(rows, p.piece, at) * 1000) / 1000,
      row: StationFurnishRow = [p.piece, 0, 0, z, turn],
      [x, y] = snapPiece(room, row, at),
      placed: StationFurnishRow = [p.piece, x, y, z, turn];
    if (p.paint) placed.push(p.paint);
    return placed;
  };
  const doorFor = (
    p: Extract<Placing, { what: "door" }>,
    at: StationPoint,
  ): {
    commands?: StationCommand[];
    points: StationPoint[];
    wrong?: string;
  } => {
    const { wing, deck, near } = host.deck(),
      old = work!.plan.doors.find((d) => d.id === p.moves),
      plan = old
        ? // Only along the walls between the two rooms it joins.
          {
            ...work!.plan,
            rooms: work!.plan.rooms.filter(
              (r) => r.id === old.a || r.id === old.b,
            ),
            doors: work!.plan.doors.filter((d) => d !== old),
          }
        : work!.plan,
      { door, wrong } = doorAt(plan, wing, deck, at, old?.width, near);
    if (!door)
      return {
        points: [],
        wrong: old ? "Point at the wall that this door is in" : wrong,
      };
    const half = door.width / 2,
      [x, y] = door.at,
      commands: StationCommand[] = old
        ? [
            {
              do: "set-door",
              id: old.id,
              patch: { at: door.at, axis: door.axis },
            },
          ]
        : [{ do: "add-door", door }];
    return {
      commands,
      points:
        door.axis === "x"
          ? [
              [x - half, y],
              [x + half, y],
            ]
          : [
              [x, y - half],
              [x, y + half],
            ],
      wrong: wrong ?? refusal(commands),
    };
  };
  /** Gantries and cranes: what the pointer would put here. */
  const overheadFor = (
    p: Extract<Placing, { what: "walkway" | "crane" }>,
    at: StationPoint,
  ): {
    room?: StationRoom;
    rect?: StationRect;
    commands?: StationCommand[];
    wrong?: string;
  } => {
    const { plan } = work!,
      room = roomUnder(at);
    if (!room) return { wrong: "It goes into a room" };
    const standing = standingInRoom(plan, room.id),
      { rect, overhead, wrong } =
        p.what === "walkway"
          ? walkwayAt(plan, room, at, p.tool, standing)
          : craneAt(plan, room, at, p.kind, standing),
      commands = overhead && [
        { do: "set-overhead" as const, room: room.id, overhead },
      ];
    return {
      ...{ room, rect, commands },
      wrong: wrong ?? (commands && refusal(commands)),
    };
  };
  const wingFor = (size: readonly [number, number], at: StationPoint) => {
    const { wing, deck, near = 2 } = host.deck(),
      { placed, wrong } = wingAt(work!.plan, wing, deck, at, size, near);
    return { placed, wrong: wrong ?? refusal([addWing(placed!)]) };
  };
  const selectedWork = () => {
    const pick = work?.pick;
    if (pick?.kind !== "fixture") return;
    const fixture = work!.plan.fixtures.find(
        (f) => f.id === pick.id && f.connection,
      ),
      room = openRoom();
    if (!fixture || !room) return;
    const choice = workChoices(work!.plan, room).find(
      (c) => c.kind === fixture.kind && c.target === fixture.connection,
    );
    if (!choice) return;
    const tool: WorkTool = {
      what: "work",
      choice,
      turn: fixture.rotationDeg,
      moves: fixture.id,
      text: fixture.text,
    };
    return { tool, fixture };
  };
  const workingAt = (p: WorkTool, at: StationPoint) => {
    const room = roomUnder(at);
    if (!room) return;
    const { plan } = work!,
      { choice } = p;
    let n = 1;
    while (plan.fixtures.some((f) => f.id === "work-" + n)) n++;
    const id = p.moves ?? "work-" + n;
    const fixture: StationFixture = {
      id,
      wing: room.wing,
      deck: room.deck,
      room: room.id,
      rotationDeg: p.turn,
      at,
      kind: choice.kind,
      connection: choice.target,
      ...(p.text && { text: p.text }),
    };
    fixture.at = snapWork(plan, fixture);
    const commands: StationCommand[] = p.moves
      ? [
          {
            do: "set-fixture",
            id,
            patch: {
              room: room.id,
              wing: room.wing,
              deck: room.deck,
              at: fixture.at,
              rotationDeg: p.turn,
            },
          },
        ]
      : [{ do: "add-fixture", fixture }];
    return { fixture, commands };
  };
  const shape = (at: StationPoint) => {
    const p = placing!,
      { plan } = work!;
    if (p.what === "walkway" || p.what === "crane") {
      const { rect, wrong } = overheadFor(p, at);
      return {
        points: rect ? cornersOf(rect) : [],
        text:
          p.what === "walkway"
            ? `${p.tool.longM} m walkway`
            : CRANE_NAMES[p.kind],
        reason: wrong,
      };
    }
    if (p.what === "room") {
      const { wing, deck, near } = host.deck(),
        { room, wrong } = roomAt(plan, wing, deck, at, p.size, near);
      return {
        points: cornersOf(room.rect),
        text: `${p.size[0]} × ${p.size[1]} m`,
        reason: wrong,
      };
    }
    if (p.what === "wing") {
      const { placed, wrong } = wingFor(p.size, at);
      if (!placed) return { points: [], reason: wrong };
      const { wing, room, joint } = placed,
        host = plan.wings.find((w) => w.id === joint.a.wing)!;
      return {
        points: cornersOf(room.rect).map((c) =>
          stationToWing(host, wingToStation(wing, c)),
        ),
        text: `${p.size[0]} × ${p.size[1]} m`,
        reason: wrong,
      };
    }
    if (p.what === "door") {
      const { points, wrong } = doorFor(p, at);
      return { points, reason: wrong };
    }
    if (p.what === "work") {
      const here = workingAt(p, at);
      if (!here) return { points: [], reason: "Choose a room on this deck" };
      const { fixture, commands } = here,
        [x, y] = fixture.at,
        [a, b] = stationFixtureSize(fixture)!,
        [w, d] = p.turn % 180 ? [b, a] : [a, b];
      return {
        points: cornersOf([x - w / 2, y - d / 2, x + w / 2, y + d / 2]),
        text: nameText(p.choice.label),
        reason: refusal(commands),
      };
    }
    const room = roomUnder(at);
    if (!room) return { points: [], reason: "Furniture goes into a room" };
    const row = newRow(p, room, at);
    return {
      points: stationPieceFootprint(row).corners,
      text: stationPieceName(p.piece),
      reason: refusal([
        {
          do: "set-furniture",
          room: room.id,
          rows: [...roomRows(plan, room.id), row],
        },
      ]),
    };
  };
  const place = (at: StationPoint) => {
    const p = placing;
    if (!p || !work || work.busy) return;
    if (p.what === "work") {
      const put = workingAt(p, at);
      if (!put) return host.refuse("Choose a room on this deck");
      if (run(put.commands)) {
        stop();
        host.pick({ kind: "fixture", id: put.fixture.id });
      }
      return;
    }
    if (p.what === "room") {
      const { wing, deck, near } = host.deck(),
        put = roomAt(work.plan, wing, deck, at, p.size, near);
      if (put.wrong) return host.refuse(put.wrong);
      // Its door goes to the first place where the rooms stay usable on both sides.
      const tries = doorsInto(work.plan, put).map((door): StationCommand[] => [
          { do: "add-room", room: put.room },
          { do: "add-door", door },
        ]),
        good = tries.find((commands) => !refusal(commands));
      if (!run(good ?? tries[0]!)) return;
      placing = undefined;
      host.pick({ kind: "room", id: put.room.id });
    } else if (p.what === "wing") {
      const { placed, wrong } = wingFor(p.size, at);
      if (!placed || wrong) return host.refuse(wrong);
      if (!run([addWing(placed)])) return;
      placing = undefined;
      host.pick({ kind: "room", id: placed.room.id });
    } else if (p.what === "door") {
      const { commands, wrong } = doorFor(p, at);
      if (!commands || wrong) return host.refuse(wrong);
      if (!run(commands)) return;
      placing = undefined;
      const [first] = commands;
      if (first?.do === "add-door")
        host.pick({ kind: "door", id: first.door.id });
    } else if (p.what === "walkway" || p.what === "crane") {
      const { room, commands, wrong } = overheadFor(p, at);
      if (!room || !commands || wrong) return host.refuse(wrong);
      if (!run(commands)) return;
      // One walkway follows the other.
      if (p.what === "crane") placing = undefined;
      host.pick({ kind: "room", id: room.id });
    } else {
      const room = roomUnder(at);
      if (!room) return host.refuse("Furniture goes into a room");
      const rows = roomRows(work.plan, room.id);
      if (!setRows(room.id, [...rows, newRow(p, room, at)])) return;
      placing = undefined;
      host.pick({ kind: "piece", id: room.id, piece: rows.length });
    }
    host.changed();
  };

  const turnPicked = () => {
    if (placing?.what === "walkway") {
      const { tool } = placing;
      placing.tool = { ...tool, turned: !tool.turned };
      return host.changed();
    }
    if (placing?.what === "piece" || placing?.what === "work") {
      placing.turn = ((placing.turn ?? 0) + 90) % 360;
      return host.changed();
    }
    const marked = selectedWork();
    if (marked) {
      const { tool, fixture } = marked;
      const here = workingAt(
        { ...tool, turn: (tool.turn + 90) % 360 },
        fixture.at,
      );
      if (here) run(here.commands);
      return;
    }
    const p = picked();
    if (!p) return;
    const [piece, x, y, z, was, ...paint] = p.row,
      turn = (was + 90) % 360,
      to = snapPiece(p.room, [piece, x, y, z, turn, ...paint], [x, y]);
    setRows(p.room.id, movePiece(p.rows, p.index, to, turn));
  };
  /** What can go away: only what this draft or an earlier one of its kind added. */
  const removable = () => {
    const pick = work?.pick;
    if (!pick || !work) return undefined;
    const { plan, baseline } = work,
      kept = stationProtectedIds(plan, baseline);
    if (pick.kind === "piece") {
      const p = picked();
      if (!p) return undefined;
      const load = withLoad(p.rows, p.index);
      return () => {
        if (
          setRows(
            p.room.id,
            p.rows.filter((_, i) => !load.has(i)),
          )
        )
          host.pick({ kind: "room", id: p.room.id });
      };
    }
    const commands: StationCommand[] | undefined =
      pick.kind === "room"
        ? kept.rooms.has(pick.id)
          ? undefined
          : (removeWingCommands(plan, pick.id) ??
            removeRoomCommands(plan, pick.id))
        : pick.kind === "door"
          ? kept.doors.has(pick.id)
            ? undefined
            : [{ do: "remove-door", id: pick.id }]
          : plan.fixtures.some(
                (f) =>
                  f.id === pick.id &&
                  !kept.fixtures.has(f.id) &&
                  !isServiceFixture(f),
              )
            ? [{ do: "remove-fixture", id: pick.id }]
            : undefined;
    return (
      commands &&
      (() => {
        if (run(commands)) host.pick(undefined);
      })
    );
  };

  const addSign = (room: StationRoom) => {
    const { plan } = work!;
    let n = 1;
    while (plan.fixtures.some((f) => f.id === `sign-${room.id}-${n}`)) n++;
    const id = `sign-${room.id}-${n}`,
      [x0, y0, x1, y1] = room.rect;
    if (
      run([
        {
          do: "add-fixture",
          fixture: {
            ...{ id, wing: room.wing, deck: room.deck, room: room.id },
            ...{ kind: "sign", rotationDeg: 0, text: room.name.toUpperCase() },
            at: [Math.floor((x0 + x1) / 2), Math.floor((y0 + y1) / 2)],
          },
        },
      ])
    )
      host.pick({ kind: "fixture", id });
  };
  const askAdd = () => {
    const room = openRoom();
    host.choose(
      room ? `Add to ${room.name}, or to the deck` : "Add to this deck",
      [
        {
          id: "door",
          label: "Door",
          group: "Deck",
          detail: "In a wall between two rooms",
          icon: iconPainter("door"),
          run: () => start({ what: "door" }),
        },
        ...(room
          ? workChoices(work!.plan, room).map((choice): PaletteCommand => {
              const counter =
                choice.kind === "work-counter"
                  ? work!.plan.fixtures.find(
                      (f) =>
                        f.kind === choice.kind &&
                        f.connection === choice.target,
                    )
                  : undefined;
              return {
                id: choice.kind + "-" + choice.target,
                label: (counter ? "Move " : "") + nameText(choice.label),
                detail: nameText(choice.detail),
                keywords:
                  choice.kind.replace("work-", "") + " " + choice.target,
                group: "Working fixtures",
                run: () =>
                  start({
                    what: "work",
                    choice,
                    turn: counter?.rotationDeg ?? 0,
                    moves: counter?.id,
                  }),
              };
            })
          : []),
        ...ROOM_SIZES.map((size): PaletteCommand => ({
          id: `room-${size.join("x")}`,
          label: `Room ${size[0]} × ${size[1]} m`,
          group: "Deck",
          detail: "With a door to the room beside it",
          keywords: "new room",
          icon: iconPainter("station"),
          run: () => start({ what: "room", size }),
        })),
        ...WING_SIZES.map((size): PaletteCommand => ({
          id: `wing-${size.join("x")}`,
          label: `New wing ${size[0]} × ${size[1]} m`,
          group: "Station",
          detail: `At an outer wall, with a passage ${PASSAGE_M} m wide`,
          keywords: "wing hull passage",
          icon: iconPainter("station"),
          run: () => start({ what: "wing", size }),
        })),
        ...(room
          ? [
              {
                id: "sign",
                label: "Sign",
                group: room.name,
                detail: "With the name of the room",
                icon: iconPainter("info"),
                run: () => addSign(room),
              },
              ...(host.addPerson
                ? [
                    {
                      id: "person",
                      label: "Somebody who works here",
                      group: room.name,
                      detail:
                        "In People, on the layout that was published last",
                      keywords: "person guard staff visitor npc",
                      icon: iconPainter("user"),
                      run: () => host.addPerson!(work!.plan.id, room.id),
                    },
                  ]
                : []),
            ]
          : []),
        ...([3, 1.5] as const).flatMap((heightM) =>
          WALKWAYS_M.map((longM): PaletteCommand => ({
            id: `walkway-${heightM}-${longM}`,
            label: `Walkway ${longM} m, ${heightM === 3 ? "above people" : "half height"}`,
            group: "Gantries and cranes",
            detail: "2 m wide, with its stairs and legs",
            keywords: "gantry catwalk platform stairs",
            run: () =>
              start({
                what: "walkway",
                tool: { longM, heightM, turned: false, stair: "stair" },
              }),
          })),
        ),
        ...(["bridge", "jib", "arm"] as const).map((kind): PaletteCommand => ({
          id: `crane-${kind}`,
          label: CRANE_NAMES[kind],
          group: "Gantries and cranes",
          detail:
            kind === "bridge"
              ? `${craneWords(kind)}, over the whole room`
              : craneWords(kind),
          icon: iconPainter("crane"),
          run: () => start({ what: "crane", kind }),
        })),
        ...[...STATION_PIECES]
          // Parts of the ones above.
          .filter(
            ([piece, { group }]) =>
              piece === "crane.desk" || !/^(gantry|crane)$/.test(group),
          )
          .map(([piece, { group, bounds }]): PaletteCommand => ({
            id: `piece-${piece}`,
            label: stationPieceName(piece),
            group: GROUPS[group] ?? group,
            detail: `${(bounds[3] - bounds[0]).toFixed(1)} × ${(bounds[4] - bounds[1]).toFixed(1)} m`,
            keywords: piece,
            run: () => start({ what: "piece", piece }),
          })),
      ],
    );
  };

  return {
    checkResize: (room: string, rect: StationRect) =>
      work && refusal(resizeCommands(work.plan, room, rect)),
    resize(room: string, rect: StationRect) {
      if (work) run(resizeCommands(work.plan, room, rect));
    },
    /** What is on the table in this frame. */
    take(next: StationWork | undefined) {
      if (next?.plan.id !== work?.plan.id) placing = undefined;
      work = next;
    },
    placing: () => !!placing,
    stop() {
      if (!placing) return false;
      stop();
      return true;
    },
    /** R turns, Delete removes, N adds. */
    key(e: Pick<KeyboardEvent, "code" | "repeat">) {
      if (!work || e.repeat) return false;
      if (
        e.code === "KeyR" &&
        (placing?.what === "piece" ||
          placing?.what === "walkway" ||
          placing?.what === "work" ||
          selectedWork() ||
          picked())
      )
        turnPicked();
      else if (e.code === "KeyN") askAdd();
      else if (e.code === "Delete" && !placing) {
        const remove = removable();
        if (!remove) return false;
        remove();
      } else return false;
      return true;
    },
    tools(): ToolbarItem[] {
      if (!work) return [];
      const piece = picked(),
        marked = selectedWork(),
        remove = removable(),
        { pick, plan } = work,
        door =
          pick?.kind === "door"
            ? plan.doors.find((d) => d.id === pick.id)
            : undefined,
        turning =
          piece ??
          marked ??
          (placing?.what === "work" ||
          placing?.what === "piece" ||
          placing?.what === "walkway"
            ? placing
            : undefined),
        room = pick?.kind === "room" ? roomOf(pick.id) : undefined,
        out: ToolbarItem[] = [
          {
            ...{ id: "add", label: "Add…", text: true, shortcut: "N" },
            ...{ icon: iconPainter("add"), priority: 9, action: askAdd },
          },
        ];
      if (turning)
        out.push({
          ...{ id: "turn", label: "Turn", text: true, shortcut: "R" },
          ...{ icon: iconPainter("refresh"), priority: 8, action: turnPicked },
        });
      if (piece && !placing)
        out.push({
          ...{ id: "copy", label: "Copy", text: true, priority: 6 },
          icon: iconPainter("copy"),
          action: () =>
            start({
              ...{ what: "piece", piece: piece.row[0] },
              ...{ turn: piece.row[4], paint: piece.row[5] },
            }),
        });
      if (marked && !placing && marked.fixture.kind !== "work-counter")
        out.push({
          id: "copy-work",
          label: "Copy",
          text: true,
          priority: 6,
          icon: iconPainter("copy"),
          action: () => start({ ...marked.tool, moves: undefined }),
        });
      if (marked && !placing)
        out.push({
          id: "move-work",
          label: "Move",
          text: true,
          priority: 8,
          action: () => start(marked.tool),
        });
      if (door && !placing)
        out.push({
          ...{ id: "move-door", label: "Move", text: true, priority: 8 },
          icon: iconPainter("door"),
          action: () => start({ what: "door", moves: door.id }),
        });
      if (remove && !placing)
        out.push({
          ...{ id: "remove", text: true, shortcut: "Delete" },
          label:
            room && removeWingCommands(plan, room.id)
              ? "Remove wing"
              : "Remove",
          ...{ icon: iconPainter("trash"), danger: true, priority: 7 },
          action: remove,
        });
      if (room && !placing && hasOverhead(plan, room.id)) {
        const { gantries, cranes } = roomOverhead(plan, room.id),
          last = cranes.length ? "crane" : "gantry";
        out.push({
          ...{ id: "remove-overhead", label: `Remove a ${last}`, text: true },
          ...{ icon: iconPainter("trash"), danger: true, priority: 4 },
          action: () =>
            run([
              {
                do: "set-overhead",
                room: room.id,
                // The newest goes first.
                overhead: cranes.length
                  ? { gantries, cranes: cranes.slice(0, -1) }
                  : { gantries: gantries.slice(0, -1), cranes },
              },
            ]),
        });
      }
      if (
        room &&
        plan.furnish?.rooms[room.id] &&
        work.baseline.rooms.some((r) => r.id === room.id) &&
        !placing
      )
        out.push({
          ...{ id: "as-shipped", label: "Furniture as before", text: true },
          ...{ icon: iconPainter("undo"), priority: 5 },
          action: () =>
            run([
              {
                do: "set-furniture",
                room: room.id,
                rows: work!.baseline.furnish?.rooms[room.id] ?? null,
              },
            ]),
        });
      return out;
    },
    furniture(editable: boolean): StationFurnitureProps | undefined {
      const room = openRoom();
      if (!room || !work) return undefined;
      const rows = roomRows(work.plan, room.id),
        { pick } = work,
        moved = (index: number, at: StationPoint) =>
          movePiece(rows, index, snapPiece(room, rows[index]!, at));
      return {
        room: room.id,
        pieces: rows
          .map((row, index) => ({
            index,
            z: row[3],
            label: stationPieceName(row[0]),
            at: [row[1], row[2]] as const,
            corners: stationPieceFootprint(row).corners,
          }))
          .sort((a, b) => a.z - b.z),
        above: aboveIn(work.plan, room.id),
        selected: pick?.kind === "piece" ? pick.piece : undefined,
        ...(editable
          ? {
              check: (index: number, [x, y]: Point) => {
                const next = moved(index, [x, y]),
                  row = next[index]!;
                return {
                  at: [row[1], row[2]] as const,
                  corners: stationPieceFootprint(row).corners,
                  reason: refusal([
                    { do: "set-furniture", room: room.id, rows: next },
                  ]),
                };
              },
              move: (index: number, [x, y]: Point) => {
                setRows(room.id, moved(index, [x, y]));
              },
            }
          : {}),
      };
    },
    place(): StationPlacingProps | undefined {
      if (!placing) return undefined;
      return {
        label:
          placing.what === "room"
            ? "Press where the new room goes, beside another one"
            : placing.what === "wing"
              ? "Press at the outer wall where the new wing begins"
              : placing.what === "door"
                ? "Press on a wall between two rooms"
                : placing.what === "walkway"
                  ? "Press where the walkway goes. Beside another one it becomes a part of it. R turns it"
                  : placing.what === "crane"
                    ? "Press in the room that gets the crane"
                    : "Press in the room where it goes",
        shape: ([x, y]) => shape([x, y]),
        place: ([x, y]) => place([x, y]),
        cancel: stop,
      };
    },
    /** The numbers of the chosen piece, for a place no pointer finds. */
    groups(editable: boolean): PropertyGroup[] {
      const p = picked();
      if (!p) return [];
      const [piece, x, y, z, turn] = p.row,
        { group, bounds } = STATION_PIECES.get(piece)!,
        on = withLoad(p.rows, p.index).size - 1,
        size = `${(bounds[3] - bounds[0]).toFixed(1)} × ${(bounds[4] - bounds[1]).toFixed(1)} m`,
        number = (
          id: string,
          label: string,
          value: number,
          step: number,
          unit: string,
          to: (value: number) => StationFurnishRow[],
        ) =>
          editable
            ? {
                ...{ id, label, value, step, unit },
                kind: "number" as const,
                disabled: work!.busy,
                onChange: (value: number) => {
                  setRows(p.room.id, to(value));
                },
              }
            : { id, label, kind: "fact" as const, value: `${value} ${unit}` };
      return [
        {
          id: "station-piece",
          title: stationPieceName(piece),
          fields: [
            { id: "piece-size", label: "Size", kind: "fact", value: size },
            {
              ...{ id: "piece-kind", label: "Kind", kind: "fact" },
              value: GROUPS[group] ?? group,
            },
            number("piece-x", "X", x, 0.1, "m", (to) =>
              movePiece(p.rows, p.index, [to, y]),
            ),
            number("piece-y", "Y", y, 0.1, "m", (to) =>
              movePiece(p.rows, p.index, [x, to]),
            ),
            number("piece-z", "Height", z, 0.05, "m", (to) => {
              const load = withLoad(p.rows, p.index);
              return p.rows.map((row, i) =>
                load.has(i)
                  ? ([
                      ...row.slice(0, 3),
                      row[3] + to - z,
                      ...row.slice(4),
                    ] as unknown as StationFurnishRow)
                  : row,
              );
            }),
            number("piece-turn", "Turn", turn, 15, "°", (to) =>
              movePiece(p.rows, p.index, [x, y], to),
            ),
            {
              ...{ id: "piece-room", label: "Room", kind: "fact" },
              value: p.room.name,
            },
            ...(on
              ? [
                  {
                    ...{ id: "piece-load", label: "On it" },
                    kind: "fact" as const,
                    value: `${on} piece${on === 1 ? "" : "s"}, moved with it`,
                  },
                ]
              : []),
          ],
        },
      ];
    },
  };
}
