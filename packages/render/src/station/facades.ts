/**
 * Reads the outer walls of a station as whole fronts: which walls stand in one
 * line, which decks lie behind the same line and are shown as one, what is
 * behind each stretch and how the fronts meet. No GPU here.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import type {
  CompiledStation,
  CompiledStationRoom,
  StationWall,
} from "@sidereal/sim/station-structure";
import { stationChannel } from "@sidereal/sim/station-channel";
import { berthFrame } from "@sidereal/sim/station-docking";
import {
  composeFacade,
  type Facade,
  type FacadeBehind,
  type FacadeEnd,
  type FacadeStretch,
} from "../station-kit/facade";
import { stationRoomStyle } from "./layout";

/** Small figures behind the glass of the stage sets; the real room, shown close
 * up, has none of them. */
export const FACADE_PEOPLE = false;

export interface StationFrontCorner {
  /** cap: only the roof edge goes round, over the mouth of a bay or where one
   * of the fronts reaches further down.
   * wedge: a pylon where two fronts meet at another angle than a square one. */
  kind: "glass" | "blade" | "wedge" | "cap";
  decks: 1 | 2;
  /** Metres above the floor of this front. */
  z: number;
  /** Nothing lies below the corner. */
  keel: boolean;
  /** Radians from this front to the next one. */
  bend: number;
  room?: string;
}
export interface StationFront {
  /** Where it starts, station frame; it runs along +X and looks to -Y. */
  at: StationPoint;
  turn: number;
  elevationM: number;
  length: number;
  /** One, or two that are shown as one tall front. */
  decks: 1 | 2;
  facade: Facade;
  /** The piece that closes the corner at its end. `room` is behind it. */
  corner?: StationFrontCorner;
  walls: StationWall[];
}

interface Segment extends Omit<FacadeStretch, "from" | "to"> {
  deck: number;
  from: StationPoint;
  to: StationPoint;
  void: boolean;
  wall?: StationWall;
}
/** Metres to each side of the middle of a door in the outer wall where nothing
 * stands out: a collar slides 5 m along the wall and has its clamps beside it,
 * a liner's gate stays where it is, people step out on a porch 4 m wide. */
const CLEAR_M = {
  collar: 9,
  gate: 4,
  eva: 2.5,
  bay: 0,
  cargo: 0,
  pad: 0,
} as const;
interface Mass {
  key: string;
  base: number;
  decks: 1 | 2;
  dir: StationPoint;
  /** Metres along the line. */
  from: number;
  to: number;
  origin: StationPoint;
  stretches: (FacadeStretch & { void: boolean; wall?: StationWall })[][];
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
const same = (a: StationPoint, b: StationPoint) =>
  near(a[0], b[0]) && near(a[1], b[1]);

function behind(room: CompiledStationRoom, glass: boolean): FacadeBehind {
  const style = stationRoomStyle(room);
  if (glass) return "hall";
  if (room.kind === "bay" || room.district === "freight") return "freight";
  if (style === "works") return "plant";
  // Nobody shows windows to a range or a strong room.
  return room.kind === "void" || room.district === "proving"
    ? "freight"
    : "cabins";
}

function segments(
  station: CompiledStation,
  sections: ReadonlyMap<StationWall, string>,
  skip: ReadonlySet<string>,
) {
  const out: Segment[] = [],
    berths = new Map(station.plan.berths.map((berth) => [berth.id, berth])),
    // The bay two storeys high that is open to space below this wall.
    openBelow = (wall: StationWall, id: string) =>
      station.rooms.get(id)!.kind === "void"
        ? station.decks
            .get(station.rooms.get(id)!.deck - 1)
            ?.walls.find(
              (below) =>
                below.kind === "curtain" &&
                same(below.a, wall.a) &&
                same(below.b, wall.b),
            )
        : undefined;
  for (const { deck, walls, openings } of station.decks.values()) {
    for (const wall of walls) {
      if (wall.kind !== "hull" && wall.kind !== "curtain") continue;
      const id = (wall.rooms[0] ?? wall.rooms[1])!,
        room = station.rooms.get(id)!;
      if (wall.kind === "curtain" && skip.has(id)) continue;
      const outside = wall.rooms[0] === undefined,
        [from, to] = outside ? [wall.b, wall.a] : [wall.a, wall.b],
        own = wall.kind === "curtain" && channelIn(station, id, from, to);
      if (own)
        for (const [a, b, channel] of [
          [from, own[0], undefined],
          [...own, true],
          [own[1], to, undefined],
        ] as const)
          out.push({
            ...{ deck, from: a, to: b, behind: "mouth", channel },
            ...{ room: id, tall: room.storeys > 1, void: false },
            wall,
          });
      if (own) continue;
      const low = openBelow(wall, id),
        bay = low && (low.rooms[0] ?? low.rooms[1]);
      if (bay) {
        for (const under of out) if (under.wall === low) under.half = "low";
        out.push({
          ...{ deck, from, to, behind: "mouth", half: "high" },
          ...{ room: bay, void: false },
          wall,
        });
        continue;
      }
      out.push({
        deck,
        from,
        to,
        behind: wall.kind === "curtain" ? "mouth" : behind(room, !!wall.glass),
        room: id,
        glass: wall.glass,
        tall: room.storeys > 1,
        void: room.kind === "void",
        code: sections.get(wall),
        wall,
      });
    }
    for (const { id, kind, a, b, rooms } of openings) {
      if (kind !== "berth") continue;
      // Turned like the wall it stands in.
      const line = out.find(
        (s) =>
          s.deck === deck &&
          (same(s.to, a) ||
            same(s.to, b) ||
            same(s.from, a) ||
            same(s.from, b)),
      );
      if (!line) continue;
      const along =
        (b[0] - a[0]) * (line.to[0] - line.from[0]) +
          (b[1] - a[1]) * (line.to[1] - line.from[1]) >
        0;
      out.push({
        deck,
        from: along ? a : b,
        to: along ? b : a,
        behind: "gate",
        room: rooms[0],
        clearM: CLEAR_M[berths.get(id)?.kind ?? "collar"],
        void: false,
      });
    }
  }
  return out;
}

/** Where the channel of a bay goes through its mouth, a wall from `from` to `to`. */
function channelIn(
  { plan }: CompiledStation,
  room: string,
  from: StationPoint,
  to: StationPoint,
): readonly [StationPoint, StationPoint] | undefined {
  const berth = plan.berths.find((b) => b.room === room && b.kind === "bay"),
    channel = berth && stationChannel(plan, berth);
  if (!channel) return undefined;
  const { at, along } = berthFrame(plan, berth),
    [a, b] = channel.sides.map((u): StationPoint => [
      at[0] + along[0] * u,
      at[1] + along[1] * u,
    ]) as [StationPoint, StationPoint],
    ahead =
      (b[0] - a[0]) * (to[0] - from[0]) + (b[1] - a[1]) * (to[1] - from[1]);
  return ahead > 0 ? [a, b] : [b, a];
}

/** Walls in one line with the same decks behind it. */
function masses(all: readonly Segment[]): Mass[] {
  const lines = new Map<string, Segment[]>();
  const heading = ({ from, to }: Segment): StationPoint => {
    const n = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [(to[0] - from[0]) / n, (to[1] - from[1]) / n];
  };
  for (const segment of all) {
    const [x, y] = heading(segment),
      offset = segment.from[0] * y - segment.from[1] * x,
      key = [Math.round(Math.atan2(y, x) * 573), Math.round(offset * 20)]
        // -180 and 180 degrees are one direction.
        .map((n, i) => (i === 0 && n <= -1800 ? n + 3600 : n) || 0)
        .join("|");
    const line = lines.get(key);
    if (line) line.push(segment);
    else lines.set(key, [segment]);
  }
  const out: Mass[] = [];
  for (const [key, line] of [...lines].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const dir = heading(line[0]!),
      along = (p: StationPoint) => p[0] * dir[0] + p[1] * dir[1],
      placed = line.map((segment) => ({
        segment,
        from: along(segment.from),
        to: along(segment.to),
      })),
      first = placed[0]!,
      cuts = placed
        .flatMap(({ from, to }) => [from, to])
        .sort((a, b) => a - b)
        .filter((s, i, list) => i === 0 || !near(s, list[i - 1]!)),
      open = new Map<string, Mass>();
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [from, to] = [cuts[i]!, cuts[i + 1]!],
        here = placed.filter((p) => p.from < to - 0.01 && p.to > from + 0.01),
        decks = [...new Set(here.map(({ segment }) => segment.deck))].sort(
          (a, b) => b - a,
        ),
        now = new Set<string>();
      // Two decks make one tall front, from the top down.
      for (let d = 0; d < decks.length; d++) {
        const top = decks[d]!,
          // The mouth of a bay stands by itself.
          isMouth = (deck: number) =>
            here.some(
              ({ segment }) =>
                segment.deck === deck && segment.behind === "mouth",
            ),
          two = decks[d + 1] === top - 1 && !isMouth(top) && !isMouth(top - 1);
        if (two) d++;
        const base = two ? top - 1 : top,
          id = `${base}/${two ? 2 : 1}`;
        now.add(id);
        let mass = open.get(id);
        if (!mass || !near(mass.to, from)) {
          mass = {
            key,
            base,
            decks: two ? 2 : 1,
            dir,
            from,
            to,
            origin: [
              first.segment.from[0] + (from - first.from) * dir[0],
              first.segment.from[1] + (from - first.from) * dir[1],
            ],
            stretches: two ? [[], []] : [[]],
          };
          open.set(id, mass);
          out.push(mass);
        }
        mass.to = to;
        for (const { segment } of here) {
          const row = mass.stretches[segment.deck - base];
          if (!row) continue;
          const last = row.at(-1),
            at = from - mass.from,
            // The storey under the channel of a bay stays below the ships in it.
            under = here.some(
              ({ segment: s }) => s.channel && s.deck === segment.deck + 1,
            );
          if (
            last &&
            last.wall === segment.wall &&
            segment.wall &&
            last.channel === segment.channel &&
            (last.behind === "channel") === under
          )
            last.to = to - mass.from;
          else
            row.push({
              ...segment,
              ...(under && { behind: "channel", glass: undefined }),
              from: at,
              to: to - mass.from,
            });
        }
      }
      for (const id of [...open.keys()]) if (!now.has(id)) open.delete(id);
    }
  }
  return out;
}

const inside = ([x, y]: StationPoint, polygon: readonly StationPoint[]) =>
  polygon.every(([ax, ay], i) => {
    const [bx, by] = polygon[(i + 1) % polygon.length]!;
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
  });
/** For every metre of a front: whether nothing lies below it. */
function hanging(station: CompiledStation, mass: Mass): boolean[] {
  const below = station.decks.get(mass.base - 1)?.rooms ?? [],
    [dx, dy] = mass.dir;
  return Array.from(
    { length: Math.max(1, Math.round(mass.to - mass.from)) },
    (_, i) => {
      // Half a metre behind the wall.
      const at: StationPoint = [
        mass.origin[0] + (i + 0.5) * dx - 0.5 * dy,
        mass.origin[1] + (i + 0.5) * dy + 0.5 * dx,
      ];
      return !below.some(({ polygon }) => inside(at, polygon));
    },
  );
}
/** A wall under the floor of a room that goes on on both sides of it. Nobody sees it, and
 * its top would come up through that floor, which a hangar shows when its roof opens. */
function buried(station: CompiledStation, mass: Mass, along: number): boolean {
  const above = station.decks.get(mass.base + mass.decks)?.rooms ?? [],
    [dx, dy] = mass.dir;
  return [-0.5, 0.5].every((out) =>
    above.some(({ polygon }) =>
      inside(
        [
          mass.origin[0] + along * dx - out * dy,
          mass.origin[1] + along * dy + out * dx,
        ],
        polygon,
      ),
    ),
  );
}
/** The front of a hangar below a landing bay: a box on it would stand in the shaft or the mouth. */
function underPad(station: CompiledStation, mass: Mass, along: number) {
  const [dx, dy] = mass.dir;
  return station.plan.berths.some(({ kind, room }) => {
    const bay = kind === "pad" ? station.rooms.get(room) : undefined;
    return (
      bay?.deck === mass.base + mass.decks &&
      inside(
        [
          mass.origin[0] + along * dx - 2.5 * dy,
          mass.origin[1] + along * dy + 2.5 * dx,
        ],
        bay.polygon,
      )
    );
  });
}
function spans(metres: readonly boolean[], length: number) {
  const out: [number, number][] = [];
  metres.forEach((hangs, i) => {
    const last = out.at(-1),
      to = i === metres.length - 1 ? length : i + 1;
    if (!hangs) return;
    if (last?.[1] === i) last[1] = to;
    else out.push([i, to]);
  });
  return out;
}

/** Fronts of a station. Walls that are in none of them keep their own look. */
export function stationFronts(
  station: CompiledStation,
  sections: ReadonlyMap<StationWall, string>,
  /** Rooms whose open side has a frame of its own. */
  skip: ReadonlySet<string>,
  people = FACADE_PEOPLE,
): StationFront[] {
  const all = masses(segments(station, sections, skip)),
    end = ({ origin, dir, from, to }: Mass): StationPoint => [
      origin[0] + (to - from) * dir[0],
      origin[1] + (to - from) * dir[1],
    ];
  const last = (mass: Mass) => mass.stretches.map((row) => row.at(-1)),
    begin = (mass: Mass) => mass.stretches.map((row) => row[0]),
    mouth = (list: (FacadeStretch | undefined)[]) =>
      list.some((s) => s?.behind === "mouth" || s?.behind === "gate"),
    glazed = (list: (FacadeStretch | undefined)[]) =>
      list.every((s) => s?.glass);
  const keels = new Map(all.map((mass) => [mass, hanging(station, mass)]));
  const ends = new Map<Mass, [FacadeEnd, FacadeEnd]>(
      all.map((mass) => [mass, ["free", "free"]]),
    ),
    corners = new Map<Mass, StationFrontCorner>();
  for (const mass of all) {
    const p = end(mass),
      after = all.filter(
        (other) =>
          other !== mass &&
          same(other.origin, p) &&
          (other.base === mass.base ||
            other.base + other.decks === mass.base + mass.decks),
      );
    for (const other of after) {
      const cross = mass.dir[0] * other.dir[1] - mass.dir[1] * other.dir[0],
        level = other.decks === mass.decks;
      const roofs = other.base + other.decks === mass.base + mass.decks,
        keel =
          other.base === mass.base &&
          !!keels.get(mass)!.at(-1) &&
          !!keels.get(other)![0];
      if (other.key === mass.key) {
        if (other.base !== mass.base) continue;
        // In line: the taller one has the pylon.
        if (mass.decks > other.decks) ends.get(other)![0] = "joined";
        else ends.get(mass)![1] = "joined";
      } else if (cross > 0.05) {
        const square = near(cross, 1);
        // A ship may pass here: nothing stands in the mouth.
        if (
          other.base !== mass.base ||
          mouth(last(mass)) ||
          mouth(begin(other))
        ) {
          if (!square || !roofs) continue;
          ends.get(mass)![1] = "cap";
          ends.get(other)![0] = "cap";
          corners.set(mass, {
            kind: "cap",
            decks: 1,
            z: (mass.decks - 1) * station.plan.deckPitchM,
            keel,
            bend: Math.PI / 2,
          });
          continue;
        }
        const how: FacadeEnd = square ? "corner" : "joined";
        ends.get(mass)![1] = how;
        ends.get(other)![0] = how;
        corners.set(mass, {
          kind: !square
            ? "wedge"
            : level && glazed(last(mass)) && glazed(begin(other))
              ? "glass"
              : "blade",
          decks: Math.max(mass.decks, other.decks) as 1 | 2,
          z: 0,
          keel,
          bend: Math.asin(Math.min(1, cross)),
          room: last(mass)[0]?.room,
        });
      } else if (cross < -0.05) {
        ends.get(mass)![1] = near(cross, -1) && level ? "inner" : "joined";
        ends.get(other)![0] = "joined";
      }
    }
  }
  const before = (mass: Mass) =>
    all.find(
      (other) =>
        corners.has(other) &&
        other.base === mass.base &&
        same(end(other), mass.origin),
    );
  return all.map((mass) => {
    const length = mass.to - mass.from,
      [low, high] = mass.stretches,
      // A hall of two storeys: the space above it is the same room.
      decks =
        high && low
          ? [
              low,
              high.map((s) => {
                const under = low.find(
                  (l) => l.tall && l.from < s.to - 0.01 && l.to > s.from + 0.01,
                );
                return s.void && under?.glass
                  ? { ...s, glass: true as const, room: under.room }
                  : s;
              }),
            ]
          : mass.stretches,
      halls = decks.map((row, d) =>
        row.map((s) => ({
          ...s,
          // Only where nothing else lies above it.
          tall:
            d === 0 &&
            s.tall &&
            !!high?.some((h) => h.void && h.from <= s.from && h.to >= s.to),
        })),
      ),
      previous = before(mass),
      corner = buried(station, mass, length - 0.5)
        ? undefined
        : corners.get(mass),
      facade = composeFacade({
        length,
        decks: halls,
        ends: ends.get(mass)!,
        keel: spans(
          keels
            .get(mass)!
            .map(
              (hangs, i, all) =>
                hangs &&
                !(i === 0 && previous && corners.get(previous)!.keel) &&
                !(i === all.length - 1 && corner?.keel),
            ),
          length,
        ),
        people,
        glassCorners: [
          !!previous && corners.get(previous)!.kind === "glass",
          corner?.kind === "glass",
        ],
      });
    return {
      at: mass.origin,
      turn: Math.atan2(mass.dir[1], mass.dir[0]),
      elevationM: station.decks.get(mass.base)!.elevationM,
      length,
      decks: mass.decks,
      facade: {
        ...facade,
        parts: facade.parts.filter(
          ({ id, at, length }) =>
            /^facade\.(base|keel)\./.test(id) ||
            !(
              buried(station, mass, at + length / 2) ||
              (id.startsWith("facade.crest") &&
                underPad(station, mass, at + length / 2))
            ),
        ),
      },
      ...(corner && { corner }),
      walls: mass.stretches.flatMap((row) =>
        row.flatMap(({ wall }) => (wall ? [wall] : [])),
      ),
    };
  });
}
