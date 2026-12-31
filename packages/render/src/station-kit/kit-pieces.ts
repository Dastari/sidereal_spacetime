/**
 * The station kit in place of core's plain boxes: overrides for
 * `createStationPieces`. Kit pieces look to -Y; core's room lies at +Y, so
 * faces are turned half round and laid from their far end.
 */
import type {
  StationFloorSpec,
  StationGlassPart,
  StationOpeningSpec,
  StationPieceSet,
  StationWallSpec,
} from "../station/pieces";
import { STATION_JOINT } from "@sidereal/sim/station-walls";
import type { Point3, StationSink } from "../station/geometry";
import type { StationRoomStyle } from "../station/layout";
import { finishSteps } from "../steps";
import { cargoBay } from "./cargo-bay";
import { stampFacade, stampFacadeCorner } from "./facade-pieces";
import { litChannel, landingFloor, landingTaken } from "./hangar-floor";
import { arrayNumber, keptFor } from "./kept";
import { stampSteps, type StationKit, type StationKitLayer } from "./kit-file";
import {
  STATION_FIXED_PAINT_ROW,
  stationHasBand,
  stationKitFaction,
  type StationKitFaction,
} from "./paints";
import {
  CHECKER_BAND,
  checkerBand,
  floorBorder,
  floorTiles,
  glassRun,
  hullDecals,
  hullRunWith,
  hullStripe,
  kitRandom,
  leafPanels,
  lowRun,
  hallFloor,
  plainRun,
  portalFor,
  wallRun,
  withLamps,
  type KitRun,
} from "./runs";
import { roofParts } from "./roof-parts";
import { roofTiles } from "./roof-tiles";

/** Optional facts about an outer wall; without them it is still valid. */
export interface StationKitHints {
  /** Starts of 3 m panels that hold a ship component, metres along the wall. */
  emitters?: readonly number[];
}
type Kinds =
  | "floor"
  | "floorSteps"
  | "floorGrate"
  | "landing"
  | "wall"
  | "wallSteps"
  | "wallPost"
  | "windowRib"
  | "opening"
  | "nameHeader"
  | "counter"
  | "pane"
  | "doorLeaf"
  | "railing"
  | "voidEdge"
  | "windowWall"
  | "hull"
  | "hullGlass"
  | "roof"
  | "roofGlass"
  | "roofEdge"
  | "front"
  | "frontSteps"
  | "pylon"
  | "gunPlatform"
  | "roofItem"
  | "cargoBay";

/** The look of each ship component on a roof mount of a station: the piece of
 * the kit, and for one whose origin is a corner its middle and its scale. */
export const KIT_ROOF_ITEMS: Readonly<
  Record<string, { id: string; middle?: [number, number]; scale?: number }>
> = {
  "shield-emitter.lg": { id: "platform.pylon.roof" },
  "radiator.xxl": { id: "roof.equip.radiator.xxl" },
  "solar-array.xxl": { id: "roof.equip.solar.xxl" },
  "radar-array.xxl": { id: "roof.equip.radar.xxl" },
  "relay-beacon.xxl": { id: "roof.equip.beacon.xxl" },
  // A small station wears what the rooftops of a large one have in passing.
  "radiator.lg": { id: "roof.radiator.4x4", middle: [2, 2], scale: 0.78 },
  "fuel-tank.lg": { id: "roof.tanks.4x4", middle: [2, 2], scale: 0.76 },
  "radar-array.lg": { id: "roof.dish.2", middle: [1.12, 0.88], scale: 1.6 },
  "relay-beacon.md": { id: "roof.mast.1", middle: [0.5, 0.5] },
};
/** Platforms that stand off the hull: where the arm leaves them. */
const PLATFORMS = { "platform.pylon": 3, "platform.gun": 5.3 } as const,
  /** Length of one piece of an arm. */
  ARM_STEP_M = 1.8;
/** Walls whose lower plates, bare metal in the kit file, wear the colour of the
 * faction's frames: where the plates stand, and how light the paint is. */
const PAINTED = /^face\.(wall|low|window|glass)\./;
const LOWER_M = [0.11, 1.01] as const;
const LOWER_SHADE = 3.4;
/** Lower and upper edge of the faction's stripe on a wall. */
const STRIPE_M = [1.02, 1.17] as const;
/** Of one metre of the light line in the floor. */
const LINE_WATTS = 1.6;
/** In front of the plates and of the fine joints drawn on them. */
const BAND_Y = -0.17;

/** So much two surfaces must lie apart, or they flicker in one plane. */
const BACK_M = 0.003;
/** Depth and height of a desk that stands inside of another one. */
const INNER = [0.965, 0.965] as const,
  ONE = [1, 1] as const;
/** Of the height of a cut jamb: its cap ends over that of the low wall. */
const JAMB_OVER = 1.006;
/** The jambs of a door frame stand so far into the opening. */
const JAMB_IN_M = 0.09;
/** Of the height of a door frame that goes under another one. */
const UNDER = 0.985;

type Part = Parameters<StationSink["mesh"]>[0];
interface LowerSplit {
  used: Uint32Array;
  indices: Uint32Array;
}
/** Triangles of a part on the lower plates and the others, with compacted corner
 * lookup tables cached once per kit part so stamping avoids per-panel Set/Map churn. */
const splits = new WeakMap<object, [lower: LowerSplit, rest: LowerSplit]>();
function buildSplit(indices: readonly number[]): LowerSplit {
  if (!indices.length)
    return { used: new Uint32Array(0), indices: new Uint32Array(0) };
  let maxCorner = 0;
  for (let i = 0; i < indices.length; i++) {
    const c = indices[i]!;
    if (c > maxCorner) maxCorner = c;
  }
  const remap = new Uint32Array(maxCorner + 1);
  const usedList: number[] = [];
  const out = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const corner = indices[i]!;
    let place = remap[corner]!;
    if (!place) {
      usedList.push(corner);
      place = usedList.length;
      remap[corner] = place;
    }
    out[i] = place - 1;
  }
  return { used: new Uint32Array(usedList), indices: out };
}
function split({ indices, positions }: Part) {
  let found = splits.get(indices);
  if (!found) {
    const lowerIdx: number[] = [],
      restIdx: number[] = [];
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]!,
        b = indices[i + 1]!,
        c = indices[i + 2]!,
        za = positions[a * 3 + 2]!,
        zb = positions[b * 3 + 2]!,
        zc = positions[c * 3 + 2]!,
        lower =
          za >= LOWER_M[0] &&
          za <= LOWER_M[1] &&
          zb >= LOWER_M[0] &&
          zb <= LOWER_M[1] &&
          zc >= LOWER_M[0] &&
          zc <= LOWER_M[1];
      (lower ? lowerIdx : restIdx).push(a, b, c);
    }
    found = [buildSplit(lowerIdx), buildSplit(restIdx)];
    splits.set(indices, found);
  }
  return found;
}
const plates = keptFor<Omit<Part, "slot">>(48);
/** Paints the lower plates of what is stamped into it. */
const lowerPainted = (sink: StationSink): StationSink => ({
  ...sink,
  at: (...move) => lowerPainted(sink.at(...move)),
  mesh(part) {
    if (part.slot !== "metal" || part.palette !== undefined)
      return sink.mesh(part);
    const [lower, rest] = split(part),
      { positions, normals, shades, indices } = part,
      piece = (
        slot: Part["slot"],
        { used, indices: corners }: LowerSplit,
        light: number,
      ) => {
        const count = used.length;
        if (!count) return;
        const shape = plates(
          positions,
          [light, ...[normals, shades, indices].map(arrayNumber)].join(),
          () => {
            const made = {
              positions: new Float32Array(count * 3),
              normals: new Float32Array(count * 3),
              shades: new Float32Array(count),
              indices: corners,
            };
            for (let i = 0, to = 0; i < count; i++) {
              const corner = used[i]!;
              for (let k = 0; k < 3; k++, to++) {
                made.positions[to] = positions[corner * 3 + k]!;
                made.normals[to] = normals[corner * 3 + k]!;
              }
              made.shades[i] = (shades?.[corner] ?? 1) * light;
            }
            return made;
          },
        );
        sink.mesh({ slot, ...shape });
      };
    piece("metal", rest, 1);
    piece("secondary", lower, LOWER_SHADE);
  },
});

const backs = keptFor<[kept: number[], back: number[]]>(4);
/** A corner post whose back is all of one paint. In the kit file the backs of its plates lie
 * in one plane with the back of the post itself; a low post has nothing else there. */
const withOneBack = (sink: StationSink, low: boolean): StationSink => ({
  ...sink,
  at: (...move) => withOneBack(sink.at(...move), low),
  mesh(part) {
    if (part.slot === "secondary") return sink.mesh(part);
    const { indices, positions } = part,
      [kept, back] = backs(positions, arrayNumber(indices), () => {
        const kept: number[] = [],
          back: number[] = [];
        for (let i = 0; i < indices.length; i += 3) {
          const corners = [indices[i]!, indices[i + 1]!, indices[i + 2]!],
            behind = [0, 1].some((axis) =>
              corners.every((c) => Math.abs(positions[c * 3 + axis]!) < 1e-4),
            );
          (behind ? back : kept).push(...corners);
        }
        return [kept, back];
      });
    sink.mesh({ ...part, indices: kept });
    if (low && back.length)
      sink.mesh({ ...part, slot: "secondary", indices: back });
  },
});

const leant = keptFor<number[]>(8);
/** Leans what is made for a right corner into one of another angle, so that each of its
 * legs lies along a wall. */
function leaning(sink: StationSink, angle: number): StationSink {
  const [c, s] = [Math.cos(angle), Math.sin(angle)],
    place = ([x, y, z]: Point3): Point3 => [x + y * c, y * s, z],
    facing = ([x, y, z]: Point3): Point3 => {
      const v: Point3 = [x, (y - x * c) / s, z],
        long = Math.hypot(...v) || 1;
      return [v[0] / long, v[1] / long, v[2] / long];
    },
    all = (from: ArrayLike<number>, to: (p: Point3) => Point3) =>
      leant(from, angle, () =>
        Array.from({ length: from.length / 3 }, (_, i) =>
          to([from[i * 3]!, from[i * 3 + 1]!, from[i * 3 + 2]!]),
        ).flat(),
      );
  return {
    ...sink,
    at: (...move) => leaning(sink.at(...move), angle),
    mesh: (part, steps) =>
      sink.mesh(
        {
          ...part,
          positions: all(part.positions, place),
          normals: all(part.normals, facing),
        },
        steps,
      ),
    lamp: (at, ...rest) => sink.lamp?.(place(at), ...rest),
    glow:
      sink.glow &&
      ((card, row) =>
        sink.glow!(
          {
            ...card,
            at: place(card.at),
            u: place(card.u),
            v: place(card.v),
          },
          row,
        )),
  };
}

const checkShapes = keptFor<ReturnType<typeof checkShape>[]>(64);
/** All dark or all light squares of a band in one. */
function checkShape(
  band: ReturnType<typeof checkerBand>,
  stretch: number,
  dark: boolean,
) {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [];
  for (const check of band) {
    if (check.dark !== dark) continue;
    const n = positions.length / 3,
      [x0, x1] = [check.x * stretch, (check.x + check.w) * stretch],
      z0 = CHECKER_BAND.from + check.row * CHECKER_BAND.cell,
      z1 = z0 + CHECKER_BAND.cell;
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ] as const) {
      positions.push(x, BAND_Y, z);
      normals.push(0, -1, 0);
    }
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  return { positions, normals, indices };
}

export function stationKitPieces(
  kit: StationKit,
  /** 1 draws the outside with its far version. */
  options: {
    hullLod?: 0 | 1;
    /** Whose station it is, for marks that only one faction wears. */
    faction?: StationKitFaction;
  } = {},
): Pick<StationPieceSet, Kinds> {
  function drawFront(
    active: StationKit,
    sink: StationSink,
    { front, part, room }: Parameters<NonNullable<StationPieceSet["front"]>>[1],
  ) {
    const layer = FRONT_LAYER[part],
      own = { lod: options.hullLod, room };
    stampFacade(active, sink, front.facade, layer, own);
    if (layer === "beam") return;
    stampFacadeCorner(active, sink, front, layer, own);
  }
  const lampsOn = (run: readonly KitRun[]) =>
      run.reduce((n, { id }) => n + (kit.piece(id)?.lamps?.length ?? 0), 0),
    /** With as many lamps as the whole wall of the plan would have. */
    asPlanned = (
      run: KitRun[],
      planned: readonly KitRun[] = [],
      taken?: Parameters<typeof withLamps>[2],
    ) => withLamps(run, lampsOn(planned) - lampsOn(run), taken);
  /** A run of faces that look to +Y, from `start` along +X, yielding between runs. */
  function* facesSteps(
    sink: StationSink,
    runs: KitRun[],
    start = 0,
    layer: StationKitLayer = "solid",
    faction = options.faction,
    far = false,
  ) {
    const painted = stationHasBand(faction) ? sink : lowerPainted(sink);
    const lod = far ? 1 : 0;
    let stamped = 0;
    for (const { id, at, length, stretch } of runs) {
      kit.stamp(
        PAINTED.test(id) ? painted : sink,
        id,
        start + at + length,
        0,
        0,
        Math.PI,
        { stretch: [stretch, 1, 1], layer, lod },
      );
      if (++stamped % 4 === 0 && stamped < runs.length) yield;
    }
  }
  /** A run of faces that look to +Y, from `start` along +X. */
  const faces = (
    sink: StationSink,
    runs: KitRun[],
    start = 0,
    layer: StationKitLayer = "solid",
    faction = options.faction,
    far = false,
  ) => finishSteps(facesSteps(sink, runs, start, layer, faction, far));
  /** The faction's stripe under the plates, as far out as they are: in the kit
   * file it lies deep below their edge, where the deck camera hardly sees it. */
  const stripe = (sink: StationSink, runs: KitRun[]) => {
    for (const { id, at, length } of runs)
      if (/^face\.wall\./.test(id))
        sink.box(
          "accent",
          [at, 0.08, STRIPE_M[0]],
          [at + length, 0.162, STRIPE_M[1]],
          { skip: "dflr" },
        );
  };
  /** Two rows of squares on the pale plates of a wall, part of the same mesh. */
  const checks = (sink: StationSink, runs: KitRun[]) => {
    let column = 0;
    for (const { id, at, length, stretch } of runs) {
      const band = checkerBand(id, column),
        plate = sink.at(at + length, 0, 0, Math.PI),
        // Every second column begins alike.
        key = `${id}:${column % 2}:${stretch}`,
        shapes = checkShapes(CHECKER_BAND, key, () =>
          [false, true].map((dark) => checkShape(band, stretch, dark)),
        );
      column += band.length / CHECKER_BAND.rows;
      for (const [dark, shape] of shapes.entries())
        if (shape.indices.length)
          plate.mesh({
            slot: dark ? "secondary" : "primary",
            palette: STATION_FIXED_PAINT_ROW.checker,
            ...shape,
          });
    }
  };
  /** Letters up to 3.1 m high, their middle at the origin of the sink. */
  const sectionNumber = (sink: StationSink, section: string) => {
    const gap = 0.22,
      text = [...section],
      width = (letter: string) => (LETTER_WIDTH[letter] ?? 1.42) + gap,
      total = text.reduce((sum, letter) => sum + width(letter), 0) - gap,
      size = Math.min(1.35, 5.2 / total);
    let x = -total / 2;
    for (const letter of text) {
      kit.stamp(
        sink,
        `decal.char.${letter.toLowerCase()}`,
        x * size,
        0,
        2.45 - 2 * size,
        0,
        {
          stretch: [size, 1, size],
          lod: options.hullLod,
        },
      );
      x += width(letter);
    }
  };
  function platform(
    sink: StationSink,
    id: keyof typeof PLATFORMS,
    armM: number,
  ) {
    const lod = options.hullLod,
      from = PLATFORMS[id],
      // From under the rim to a little way into the wall.
      length = armM - from + 0.3,
      count = Math.max(1, Math.round(length / ARM_STEP_M)),
      step = length / count;
    kit.stamp(sink, id, 0, 0, 0, 0, { lod });
    for (let i = 0; i < count; i++)
      kit.stamp(sink, `${id}.arm`, 0, from + i * step, 0, 0, {
        lod,
        stretch: [1, step / ARM_STEP_M, 1],
      });
  }

  function* floorSteps(sink: StationSink, spec: StationFloorSpec) {
    const {
        w,
        d,
        bay,
        seed,
        style,
        walls = [],
        street,
        hole: open,
        landing,
        hall: divided,
      } = spec,
      columns = Math.max(1, Math.round(w)),
      rows = Math.max(1, Math.round(d)),
      look = style ?? (bay ? "bay" : "public"),
      from = seed ?? columns * 31 + rows,
      shade = FLOOR_LIGHT[look],
      kind =
        Math.min(columns, rows) < 6
          ? undefined
          : look === "works" || look === "bay"
            ? "works"
            : look === "public"
              ? street && Math.min(columns, rows) >= 8
                ? "street"
                : "shop"
              : undefined,
      border = kind && floorBorder(columns, rows, kind, walls, from),
      pit = (x: number, y: number) =>
        !!open &&
        x + 0.99 > open[0] &&
        x + 0.01 < open[2] &&
        y + 0.99 > open[1] &&
        y + 0.01 < open[3],
      under = landing && landingTaken(landing),
      hall = divided && !open && !landing ? hallFloor(columns, rows) : null;
    yield;
    if (landing) yield* landingFloor(kit, sink, landing, spec.far);
    // Keep the kit and its lamp order intact across frame boundaries.
    let stamped = 0;
    for (const { id, at, y, length, stretch, turn } of border?.parts ?? []) {
      // The rim of a landing pad has marks of its own.
      if (open) {
        const [dx, dy] = QUARTERS[turn]!,
          [mx, my] = [at + (dx * length) / 2, y + (dy * length) / 2];
        if (
          mx > open[0] - 0.6 &&
          mx < open[2] + 0.6 &&
          my > open[1] - 0.6 &&
          my < open[3] + 0.6
        )
          continue;
      }
      if (id.startsWith("floor.grate."))
        spec.mark?.("grating", at, y, (turn * Math.PI) / 2, length);
      // The light line lights the kerb and the foot of the wall beside it.
      if (/^floor\.edge\.\d$/.test(id)) {
        const line = sink.at(at, y, 0, (turn * Math.PI) / 2);
        for (let x = 0.5; x < length; x++)
          line.lamp?.([x, 0.73, 0.3], LINE_WATTS, "emit_a");
      }
      kit.stamp(sink, id, at, y, 0, (turn * Math.PI) / 2, {
        stretch: [stretch, 1, 1],
        shade,
      });
      if (++stamped % 8 === 0) yield;
    }
    for (const [i, { x, y, length, turn }] of (
      hall?.channels ?? []
    ).entries()) {
      litChannel(
        kit,
        sink.at(x, y, 0, (turn * Math.PI) / 2),
        length,
        CHANNEL_WATTS,
        i,
        0,
        (at, len, lit) =>
          spec.mark?.(
            lit ? "glass" : "grating",
            x + (turn ? 0 : at),
            y + (turn ? at : 0),
            (turn * Math.PI) / 2,
            len,
          ),
      );
      yield;
    }
    yield;
    const tone = kitRandom(from + 23),
      // Whole plates on a floor of no whole metres: they fill it and end with
      // it, or they would lie on the floor beside it.
      [sx, sy] = border ? [1, 1] : [w / columns, d / rows];
    for (const tile of floorTiles(
      columns,
      rows,
      look,
      from,
      (x, y) =>
        pit(x, y) ||
        !!under?.(x, y) ||
        !!hall?.channel(x, y) ||
        !!border?.taken(x, y),
      kind === "street" ? 2 : kind === "shop" ? 1 : 0,
      look === "works" ? border?.tread : undefined,
      hall?.field,
    )) {
      kit.stamp(sink, tile.id, tile.x * sx, tile.y * sy, 0, 0, {
        stretch: sx === 1 && sy === 1 ? undefined : [sx, sy, 1],
        // Here and there a dark field, so that a street is no plain sheet.
        shade:
          kind === "street" && tile.size === 4 && tone() < 0.14
            ? shade * 0.72
            : tile.id.startsWith("floor.works")
              ? TREAD_LIGHT
              : hall && tile.id.startsWith("floor.hangar")
                ? tone() < 0.3
                  ? FIELD_LIGHT * 0.86
                  : FIELD_LIGHT
                : hall
                  ? look === "works"
                    ? AISLE_LIGHT
                    : shade
                  : shade,
      });
      if (++stamped % 8 === 0) yield;
    }
  }
  function* wallSteps(sink: StationSink, spec: StationWallSpec) {
    const { length, low, seed, style, factionId, far } = spec,
      faction = stationKitFaction(factionId) ?? options.faction,
      from = seed ?? Math.round(length * 8),
      pattern = (
        {
          length,
          plain,
          behind,
        }: Pick<StationWallSpec, "length" | "plain" | "behind">,
        metres?: number,
      ) =>
        low
          ? lowRun(length, from, metres)
          : wallRun(length, from, style, plain, behind, metres),
      runs = asPlanned(
        pattern(spec, spec.metres),
        spec.planned && pattern(spec.planned),
        low ? [] : [...(spec.plain ?? []), ...(spec.behind ?? [])],
      );
    yield;
    yield* facesSteps(sink, runs, 0, "solid", faction, far);
    if (!low) {
      if (stationHasBand(faction)) checks(sink, runs);
      else stripe(sink, runs);
    }
  }
  return {
    landing: (sink, { landing, far }) => landingFloor(kit, sink, landing, far),
    floor: (sink, spec) => finishSteps(floorSteps(sink, spec)),
    floorSteps,
    floorGrate(sink, { w, d }) {
      const along = w >= d ? sink : sink.at(w, 0, 0, Math.PI / 2);
      for (const { id, at, stretch } of plainRun(
        "floor.grate.run",
        Math.max(w, d),
      ))
        kit.stamp(along, id, at, 0, 0, 0, { stretch: [stretch, 1, 1] });
    },
    wall: (sink, spec) => finishSteps(wallSteps(sink, spec)),
    wallSteps,
    wallPost(sink, { low, far, angle = Math.PI / 2 }) {
      const square = Math.abs(angle - Math.PI / 2) < 0.01;
      // Its back stays a little inside, behind the backs of the two walls.
      kit.stamp(
        withOneBack(square ? sink : leaning(sink, angle), low),
        low ? "post.corner.low" : "post.corner",
        BACK_M,
        BACK_M,
        0,
        Math.PI,
        { lod: far ? 1 : 0 },
      );
    },
    windowRib(sink, { low, far }) {
      if (!low)
        kit.stamp(sink, "face.rib.1", 0.5, 0, 0, Math.PI, { lod: far ? 1 : 0 });
    },
    opening(sink, { width, kind, low, far, under }: StationOpeningSpec) {
      const half = width / 2;
      const lod = far ? 1 : 0,
        rise = under ? UNDER : 1,
        // The file has no backs of the jambs, and the walls stop beside them. A post in the
        // corner beside a door has its own back in front of these.
        backs = (top: number) => {
          for (const from of [-half - STATION_JOINT.frameM, half - JAMB_IN_M])
            sink.box(
              "secondary",
              [from, 2 * BACK_M, 0.004],
              [from + STATION_JOINT.frameM + JAMB_IN_M, 3 * BACK_M, top],
              { skip: "tdblr" },
            );
        };
      if (kind === "window") {
        faces(
          sink,
          low ? lowRun(width, Math.round(width * 8)) : plainWindow(width),
          -half,
          "solid",
          options.faction,
          far,
        );
        return;
      }
      if (low) {
        // Turned round, the left jamb of the piece stands at the far end.
        const over = { stretch: [1, 1, JAMB_OVER * rise], lod } as const;
        kit.stamp(sink, "face.jamb.low.l", half, 0, 0, Math.PI, over);
        kit.stamp(sink, "face.jamb.low.r", -half, 0, 0, Math.PI, over);
        backs(1.1 * rise);
        return;
      }
      const portal = portalFor(kit, kind, width);
      if (portal)
        for (const layer of ["solid", "signal"] as const)
          kit.stamp(sink, portal.id, half, 0, 0, Math.PI, {
            stretch: [portal.stretch, 1, rise],
            layer,
            lod,
          });
      backs(4 * rise);
    },
    // The board is part of the frame; its socket is `sign.header`.
    nameHeader() {},
    counter(sink, { width, inner }) {
      const free = inner ? 0.004 : 0,
        length = width / 2 - 0.14 - 0.9 - 2 * free;
      if (length < 0.4) return;
      const count = Math.max(1, Math.round(length));
      for (const start of [-width / 2 + 0.14, 0.9])
        for (let i = 0; i < count; i++)
          kit.stamp(
            sink,
            "desk.front.1",
            start + free + (i * length) / count,
            0,
            0,
            0,
            {
              stretch: [length / count, ...(inner ? INNER : ONE)],
            },
          );
    },
    /** A window has a sill at 1.1 m, a glass wall starts lower. */
    pane(sink, { width, from, metres }) {
      faces(
        sink,
        from < 1 ? glassFaces(width, metres) : plainWindow(width),
        -width / 2,
        "clear",
      );
    },
    /** Inside of an outer wall of glass. */
    windowWall(sink, { length, low, factionId, far, metres, planned }) {
      const { length: whole } = planned ?? { length },
        seed = Math.round(whole * 8);
      faces(
        sink,
        low
          ? asPlanned(lowRun(length, seed, metres), lowRun(whole, seed))
          : glassFaces(length, metres),
        0,
        "solid",
        stationKitFaction(factionId) ?? options.faction,
        far,
      );
    },
    /** One half, closed: from the jamb at 0 to the meeting edge at `width`. */
    doorLeaf(sink, { width, kind }) {
      for (const panel of leafPanels(kit, kind, width * 2))
        kit.stamp(sink, panel.id, width - panel.from, panel.y, 0, Math.PI, {
          stretch: [panel.width / kit.piece(panel.id)!.cells[0], 1, 1],
        });
    },
    railing(sink, { length, clear }) {
      const layer = clear ? "clear" : "solid";
      for (const { id, at, stretch } of plainRun("rail", length))
        kit.stamp(sink, id, at, 0, 0, 0, { layer, stretch: [stretch, 1, 1] });
    },
    /** Hull pieces look to -Y like core's hull: outside is outside. */
    hull(sink, spec) {
      const {
        length,
        seed,
        glass,
        emitters = [],
      } = spec as typeof spec & StationKitHints;
      const from = seed ?? Math.round(length * 8),
        run = hullRunWith(
          length,
          from,
          emitters.map((at) => ({ id: "hull.emitter.3", at, width: 3 })),
          glass,
          spec.section !== undefined,
        );
      for (const { id, at, stretch } of [
        ...run,
        ...hullDecals(run, from),
        ...(spec.stripe ? hullStripe(run) : []),
      ]) {
        // Windows show a lit room; pieces without glass have no such layer.
        for (const layer of ["solid", "glow"] as const)
          kit.stamp(sink, id, at, 0, 0, 0, {
            stretch: [stretch, 1, 1],
            lod: options.hullLod,
            layer,
          });
        if (id === "hull.number.8" && spec.section)
          sectionNumber(sink.at(at + 5 * stretch, 0), spec.section);
      }
    },
    /** Several walls as one front, composed from large blocks. */
    front: (sink, spec) => drawFront(kit, sink, spec),
    frontSteps: (sink, spec) =>
      stampSteps(kit, (pieces) => drawFront(pieces, sink, spec)),
    roofItem(sink, { component }) {
      const item = KIT_ROOF_ITEMS[component];
      if (!item) return;
      const { id, middle: [x, y] = [0, 0], scale = 1 } = item;
      kit.stamp(sink, id, -x * scale, -y * scale, 0, 0, {
        stretch: [scale, scale, scale],
        lod: options.hullLod,
      });
    },
    pylon: (sink, { armM }) => platform(sink, "platform.pylon", armM),
    gunPlatform: (sink, { armM }) => platform(sink, "platform.gun", armM),
    /** Outside of a glass wall: tall panes, a rib where two groups meet. */
    hullGlass(sink, { length, part, seed }) {
      for (const { id, at, stretch } of glassRun(length, seed))
        kit.stamp(sink, id, at, 0, 0, 0, {
          stretch: [stretch, 1, 1],
          lod: options.hullLod,
          layer: GLASS_LAYER[part],
        });
    },
    /** Heads and strobes are drawn at rest; code that runs the beams lights them. */
    cargoBay(sink, { length, depth, beams, landing: zone, part, clear }) {
      // Piers of 3 m stand on both sides of a mouth of whole fours.
      const width = Math.floor((length - 6) / 4) * 4,
        x = (length - width) / 2,
        bay = cargoBay(kit, width, depth, {
          bars: 0,
          arms: false,
          booth: false,
          yokes: beams.map((at) => at - x),
          landing: [zone[0] - x, zone[1], zone[2] - x, zone[3]],
        });
      for (const { id, at, turn } of bay.pieces) {
        const floor = /\.(sill|pad)\./.test(id);
        if (floor !== (part === "floor")) continue;
        const lamps = floor || id === "dock.strobe" || /\.head$/.test(id);
        for (const layer of clear
          ? (["clear"] as const)
          : lamps
            ? (["solid", "signal"] as const)
            : (["solid"] as const))
          kit.stamp(sink, id, at[0] + x, at[1], at[2], turn, {
            lod: options.hullLod,
            layer,
            ...(layer === "signal" && !floor && { shade: UNLIT }),
          });
      }
    },
    roof(sink, { w, d, room, bay, clear, taken, plain, busy }) {
      let seed = w * 31 + d;
      for (const c of room) seed = (seed * 33 + c.charCodeAt(0)) >>> 0;
      // A slab closes the roof and shows as seams between sheets of 4 m, small
      // enough for lamp light to fade over them. The plates lie on those.
      sink.box("metal", [0, 0, -0.5], [w, d, -0.03], {
        skip: "d",
        shade: ROOF_DECK * 0.35,
      });
      const tone = kitRandom(seed + 17),
        columns = Math.max(1, Math.round(w / 4)),
        rows = Math.max(1, Math.round(d / 4));
      for (let i = 0; i < columns; i++)
        for (let j = 0; j < rows; j++) {
          const x = (i * w) / columns,
            y = (j * d) / rows;
          sink.plate(
            "metal",
            [
              [x + 0.03, y + 0.03],
              [x + w / columns - 0.03, y + 0.03],
              [x + w / columns - 0.03, y + d / rows - 0.03],
              [x + 0.03, y + d / rows - 0.03],
            ],
            0,
            ROOF_DECK * (0.85 + 0.3 * tone()),
          );
        }
      const tiles = roofTiles(w, d, seed, bay, clear, taken),
        small = busy && roofParts(w, d, seed, tiles, bay, clear, taken, plain);
      for (const [x0, y0, x1, y1, z] of small ? small.stripes : [])
        sink.plate(
          "accent",
          [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ],
          z,
        );
      for (const { id, x, y, z, stretch, shade = 1 } of small
        ? [...tiles, ...small.parts]
        : tiles)
        for (const layer of ["solid", "glow"] as const)
          kit.stamp(sink, id, x, y, z, 0, {
            stretch,
            lod: options.hullLod,
            layer,
            shade: id.startsWith("roof.armour")
              ? shade * (0.98 + 0.08 * tone())
              : undefined,
          });
      if (bay && Math.min(w, d) >= 6)
        for (const [x, y, turn, length] of [
          [1, 1, 0, w - 2],
          [w - 1, d - 1, Math.PI, w - 2],
        ] as const)
          for (const run of plainRun("roof.bay.rail", length, [4, 2]))
            kit.stamp(sink.at(x, y, 0, turn), run.id, run.at, -1, 0, 0, {
              stretch: [run.stretch, 1, 1],
              lod: options.hullLod,
            });
    },
    /** A dome over a large square, else a grid of roof lights in a curb. */
    roofGlass(sink, { w, d, part }) {
      const layer = GLASS_LAYER[part],
        lod = options.hullLod;
      if (Math.min(w, d) >= 18) {
        const [a, b] = [w / 36, d / 36],
          height = Math.min(a, b);
        for (const [turn, x, y] of [
          [0, a, b],
          [Math.PI / 2, b, a],
          [Math.PI, a, b],
          [-Math.PI / 2, b, a],
        ] as const)
          kit.stamp(sink, "roof.dome.quarter", w / 2, d / 2, 0, turn, {
            stretch: [x, y, height],
            lod,
            layer,
          });
        return;
      }
      const columns = Math.max(1, Math.round(w / 4)),
        rows = Math.max(1, Math.round(d / 4)),
        [x, y] = [w / columns, d / rows];
      for (let i = 0; i < columns; i++)
        for (let j = 0; j < rows; j++)
          kit.stamp(sink, "roof.glass.4x4", i * x, j * y, 0, 0, {
            stretch: [x / 4, y / 4, 1],
            lod,
            layer,
          });
    },
    roofEdge(sink, { length }) {
      for (const { id, at, stretch } of plainRun("hull.lip", length))
        kit.stamp(sink, id, at, 0, 0, 0, {
          stretch: [stretch, 1, 1],
          lod: options.hullLod,
        });
    },
    voidEdge(sink, { length }) {
      for (const { id, at, stretch } of plainRun("edge.deck", length))
        kit.stamp(sink, id, at, 0, 0, 0, { stretch: [stretch, 1, 1] });
    },
  };
}
const QUARTERS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
/** How light the floors lie under the deck's soft light. */
const FLOOR_LIGHT = {
  public: 1.25,
  medical: 1.4,
  garden: 1.6,
  bay: 1.15,
  // The plates of the halls, darker: a floor for work.
  works: 0.85,
} as const satisfies Record<StationRoomStyle, number>;
const TREAD_LIGHT = 1.4;
/** The heavy plates between the channels of a hall, and the aisle round them. */
const FIELD_LIGHT = 0.78,
  AISLE_LIGHT = 1.05,
  CHANNEL_WATTS = 12;
/** Shade of a lamp that waits for its work. */
const UNLIT = 0.12;
/** Shade of the bare roof between the plates: dark grey, never black. */
const ROOF_DECK = 0.3;
const LETTER_WIDTH: Record<string, number> = {
  1: 0.95,
  I: 0.62,
  M: 2.05,
  W: 2.45,
};
const FRONT_LAYER = {
  frame: "solid",
  glow: "stage",
  clear: "clear",
  beam: "beam",
} as const satisfies Record<StationGlassPart | "beam", string>;
const GLASS_LAYER = {
  frame: "solid",
  glow: "glow",
  clear: "clear",
} as const satisfies Record<StationGlassPart, StationKitLayer>;
const glassFaces = (length: number, metres?: number) =>
  plainWindow(length, "face.glass", metres);
/** Windows come up to 4 m wide; wider ones are laid side by side. */
function plainWindow(
  width: number,
  name = "face.window",
  whole = Math.max(1, Math.round(width)),
): KitRun[] {
  const parts: number[] = [];
  for (let left = whole; left > 0;) {
    const n = left > 4 ? (left === 5 ? 3 : 4) : left;
    parts.push(n);
    left -= n;
  }
  const stretch = width / whole;
  let at = 0;
  return parts.map((n) => {
    const run = {
      id: `${name}.${n}`,
      at,
      length: n * stretch,
      stretch,
    };
    at += n * stretch;
    return run;
  });
}
