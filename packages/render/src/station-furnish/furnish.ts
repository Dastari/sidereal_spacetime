/**
 * Furniture of the station: the fixtures of a plan and the loose pieces of its
 * rooms, stamped from the furnish kit files into the one mesh of a room.
 * No GPU here.
 */
import type {
  StationFixtureSpec,
  StationPiece,
  StationPieceSet,
} from "../station/pieces";
import { STATION_PAINT_SET_ROW, type StationSink } from "../station/geometry";
import type { StationKit } from "../station-kit/kit-file";
import {
  STATION_FIXED_PAINT_ROW,
  type StationKitPaint,
} from "../station-kit/paints";
import { machineKitPiece } from "../machine-kit/pieces";
import { TREE_RING_M } from "@sidereal/content/seating";
import file from "./paints.json";

const FIXED = file.fixed as unknown as Record<string, StationKitPaint>;
/** Paints that are the same for every faction, in the order of their rows. */
export const STATION_FURNISH_PAINTS: readonly string[] = Object.keys(FIXED);
const ROWS = new Map(
  STATION_FURNISH_PAINTS.map((name, i) => [name, STATION_PAINT_SET_ROW + i]),
);
export const stationFurnishRow = (paint: string) =>
  ROWS.get(paint) ??
  STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW];

/** The paints for `paintSets` of a station view, in the order of their rows. */
export const stationFurnishPaintSets = (): StationKitPaint[] =>
  STATION_FURNISH_PAINTS.map((name) =>
    // The red lamps show the way out when the others sag.
    name === "den:red"
      ? { ...FIXED[name]!, steady: true }
      : name === "den:screen"
        ? { ...FIXED[name]!, picture: true }
        : FIXED[name]!,
  );

/**
 * The same sink with a fixed paint for everything that has none of its own.
 * Lamps stay on the row of the room, so they go out with its power.
 */
function painted(sink: StationSink, paint?: string): StationSink {
  const row = paint === undefined ? undefined : ROWS.get(paint);
  if (row === undefined) return sink;
  return {
    ...sink,
    mesh: (part) =>
      sink.mesh({
        ...part,
        palette:
          part.palette ?? (part.slot.startsWith("emit") ? undefined : row),
      }),
    at: (...to) => painted(sink.at(...to), paint),
  };
}
/**
 * Display and work lamps of furniture shine white in every faction's rooms, so
 * goods keep their own colours. Files say `emit_a` for them. They stand close to
 * what they light, so they need less than a wall lamp.
 */
const WHITE = "fit:bright",
  WHITE_SHARE = 0.5;
const lit = (sink: StationSink): StationSink => ({
  ...sink,
  lamp: (at, watts, slot, palette) =>
    slot === "emit_a" && palette === undefined
      ? sink.lamp?.(at, watts * WHITE_SHARE, slot, ROWS.get(WHITE))
      : sink.lamp?.(at, watts, slot, palette),
  glow: (surface, palette) =>
    sink.glow?.(
      surface,
      surface.slot === "emit_a" && palette === undefined
        ? ROWS.get(WHITE)
        : palette,
    ),
  at: (...to) => lit(sink.at(...to)),
});
/** A display with nothing on it: its lamps are dark strips. */
const unlit = (sink: StationSink): StationSink => ({
  ...sink,
  mesh: (part) =>
    sink.mesh(
      part.slot.startsWith("emit")
        ? { ...part, slot: "dark", palette: undefined }
        : part,
    ),
  lamp: undefined,
  at: (...to) => unlit(sink.at(...to)),
});
const RAD = Math.PI / 180;

/** Cups, papers and such: nobody misses them in the next room. */
const SMALL_M = 0.4;
export function stationFurnishSmall(kit: StationKit): (id: string) => boolean {
  const known = new Map<string, boolean>();
  return (id) => {
    let small = known.get(id);
    if (small !== undefined) return small;
    const low = [Infinity, Infinity, Infinity],
      high = [-Infinity, -Infinity, -Infinity];
    for (const { positions } of Object.values(
      kit.piece(id)!.lods[0] ?? {},
    ).flat())
      positions.forEach((v, i) => {
        low[i % 3] = Math.min(low[i % 3]!, v);
        high[i % 3] = Math.max(high[i % 3]!, v);
      });
    known.set(id, (small = high.every((v, i) => v - low[i]! < SMALL_M)));
    return small;
  };
}
/** One loose piece, for `createStationPieces({ dress })`. `pages`: the game draws on
 * the wall screens near the player, so they come without their painted picture. */
export function stationFurnishDress(
  kit: StationKit,
  { pages = false } = {},
): NonNullable<StationPieceSet["dress"]> {
  const small = stationFurnishSmall(kit);
  return (
    solid,
    clear,
    { row: [piece, x, y, z, turn, paint], far, free, underGuide },
  ) => {
    // A file that could not be had.
    if (!kit.has(piece)) return;
    if (far && small(piece)) return;
    const at = [x, y, z, turn * RAD] as const,
      lod = far ? 1 : 0;
    kit.stamp(painted((free ? unlit : lit)(solid), paint), piece, ...at, {
      // Compact crown and trunk below a hanging guide, with every leaf retained.
      stretch:
        underGuide && piece === "tree.small" ? [0.78, 0.78, 0.49] : undefined,
      lod,
    });
    kit.stamp(painted(clear, paint), piece, ...at, { lod, layer: "clear" });
    stampMoving(kit, painted(solid, paint), piece, ...at);
    // The glass of a wall screen is dark. This is on it when nothing else is: a
    // page or a camera picture has its own glass just before it (`stationGlass`).
    const picture = `picture.${piece}`;
    if ((far || !pages) && kit.has(picture))
      kit.stamp(painted((free ? unlit : lit)(solid), paint), picture, ...at, {
        lod,
      });
  };
}
/** Moving parts at rest: a closed lid, a standing target. */
function stampMoving(
  kit: StationKit,
  sink: StationSink,
  piece: string,
  x = 0,
  y = 0,
  z = 0,
  turn = 0,
) {
  const at = sink.at(x, y, z, turn);
  for (const [moving, part] of Object.entries(kit.piece(piece)?.moving ?? {}))
    if (part) kit.stamp(at, piece, ...part.pivot, 0, { moving });
}

/** Components of the machine kit that stations have: power, air and shields. */
export const STATION_MACHINES = [
  "reactor.xxl",
  "reactor.xl",
  "battery.lg",
  "fuel-tank.lg",
  "coolant-pump.lg",
  "shield-generator.lg",
  "life-support.lg",
  "computer-core.lg",
  "reactor.lg",
];

/** The model of a machine: the plan says family and size, and two reactors differ only in size. */
export function stationMachine(family: string, widthM?: number) {
  const sizes = STATION_MACHINES.filter((c) => c.split(".")[0] === family);
  return sizes.find((c) => machineKitPiece(c)!.size[0] === widthM) ?? sizes[0]!;
}

/** Paint of an armoury crate by the group of its fixture. */
export const stationCratePaint = (group = "weapon") =>
  `crate:${group === "weapon-legendary" ? "legendary" : group}`;

/**
 * The fixtures of a plan, for `createStationPieces({ fixture })`. A lid that
 * something else opens is left out with `closed: false`.
 */
export function stationFurnishFixtures(
  kit: StationKit,
  { closed = true }: { closed?: boolean } = {},
): StationPieceSet["fixture"] {
  const one =
    (
      id: string,
      paint?: (spec: StationFixtureSpec) => string | undefined,
    ): StationPiece<StationFixtureSpec> =>
    (sink, spec) => {
      const to = painted(lit(sink), paint?.(spec));
      kit.stamp(to, id, 0, 0, 0, 0, { lod: spec.far ? 1 : 0 });
      if (closed && !spec.ownLamps) stampMoving(kit, to, id);
    };
  const machine =
    (family: string): StationPiece<StationFixtureSpec> =>
    (sink, spec) => {
      one(stationMachine(family, spec.size[0]))(sink, spec);
    };
  return {
    ...Object.fromEntries(
      STATION_MACHINES.map((component) => component.split(".")[0]!).map(
        (family) => [`equipment:${family}`, machine(family)],
      ),
    ),
    "power-console": one("console.desk.2"),
    "armoury-crate": one("armoury.crate", ({ group }) =>
      stationCratePaint(group),
    ),
    "kiosk-shop": one("kiosk.shell", () => "fit:warm"),
    "map-kiosk": one("kiosk.info"),
    "work-counter": one("till.mid.2"),
    "work-shelf": one("shelf.wide"),
    "work-lift": one("cabinet.power"),
    // Its factory line supplies the complete moving machine.
    "work-machine"() {},
    "drone-pad": one("pad.drone"),
    // The room brings the console. A second one in its place would flicker (#768).
    "drone-console"() {},
    /** The ring of seats, as wide as the plan says. The rooms bring the tree. */
    tree(sink, { size: [w, d], far }) {
      kit.stamp(lit(sink), "planter.ring", 0, 0, 0, 0, {
        lod: far ? 1 : 0,
        stretch: [w / TREE_RING_M, d / TREE_RING_M, 1],
      });
    },
    cover(sink, { size: [w, d, h], material = "metal", far }) {
      const long = Math.max(w, d),
        count = Math.max(1, Math.round(long)),
        made = h > 1.5 ? 2 : 1,
        id = `cover.${material}.${made}`;
      const run = painted(
        w >= d ? sink : sink.at(0, 0, 0, Math.PI / 2),
        material === "metal" ? "cargo:amber" : undefined,
      );
      for (let i = 0; i < count; i++)
        kit.stamp(run, id, ((i + 0.5) / count - 0.5) * long, 0, 0, 0, {
          lod: far ? 1 : 0,
          // The pieces are made 1 m and 2 m high; low cover is a little higher.
          stretch: [long / count, 1, h / made],
        });
    },
    platform(sink, { size: [w, d, h], far }) {
      const lod = far ? 1 : 0,
        deck = 0.25,
        nx = Math.max(1, Math.round(w / 2)),
        ny = Math.max(1, Math.round(d / 2));
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++)
          kit.stamp(
            sink,
            "deck.test.2",
            ((i + 0.5) / nx - 0.5) * w,
            ((j + 0.5) / ny - 0.5) * d,
            h - deck,
            0,
            { lod, stretch: [w / nx / 2, d / ny / 2, 1] },
          );
      for (const x of [-1, 1])
        for (const y of [-1, 1])
          kit.stamp(
            sink,
            "leg.test",
            x * (w / 2 - 0.25),
            y * (d / 2 - 0.25),
            0,
            0,
            { lod, stretch: [1, 1, h - deck] },
          );
      for (const [length, off, turn] of [
        [w, d / 2, 0],
        [w, d / 2, Math.PI],
        [d, w / 2, Math.PI / 2],
        [d, w / 2, -Math.PI / 2],
      ] as const) {
        const side = sink.at(0, 0, 0, turn),
          count = Math.max(1, Math.round(length / 2));
        for (let i = 0; i < count; i++)
          kit.stamp(
            side,
            "rail.guard.2",
            ((i + 0.5) / count - 0.5) * length,
            off - 0.06,
            h,
            0,
            { lod, stretch: [length / count / 2, 1, 1] },
          );
      }
    },
  };
}
