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
import {
  STATION_PAINT_SET_ROW,
  type StationSink,
  type StationSlot,
} from "../station/geometry";
import type { StationPaintSet } from "../station/materials";
import type { StationKit } from "../station-kit/kit-file";
import file from "./paints.json";

type Fixed = Record<
  string,
  {
    surface: Record<StationSlot, { color: number[] }>;
    lamps: Record<"normal", Partial<Record<StationSlot, number[]>>>;
  }
>;
const FIXED = file.fixed as unknown as Fixed;
/** Paints that are the same for every faction, in the order of their rows. */
export const STATION_FURNISH_PAINTS: readonly string[] = Object.keys(FIXED);
const ROWS = new Map(
  STATION_FURNISH_PAINTS.map((name, i) => [name, STATION_PAINT_SET_ROW + i]),
);
export const stationFurnishRow = (paint: string) => ROWS.get(paint);

/** Lamps in the table are bytes; this is the light of a full one. */
const FULL = 3.2;
const byte = (linear: number) => {
  const v = Math.min(1, Math.max(0, linear));
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
};
/** The colours for `paintSets` of a station view. */
export const stationFurnishPaintSets = (): StationPaintSet[] =>
  STATION_FURNISH_PAINTS.map((name) => {
    const { surface, lamps } = FIXED[name]!;
    return Object.fromEntries(
      (Object.keys(surface) as StationSlot[]).map((slot) => {
        const lamp = lamps.normal[slot];
        return [
          slot,
          (lamp ? lamp.map((v) => v / FULL) : surface[slot].color).map(byte),
        ];
      }),
    ) as StationPaintSet;
  });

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
const RAD = Math.PI / 180;

export interface StationFurnishOptions {
  /** 1 draws the far version. */
  lod?: 0 | 1;
}
/** The loose furniture of a room, for `createStationPieces({ dress })`. */
export const stationFurnishDress =
  (
    kit: StationKit,
    { lod = 0 }: StationFurnishOptions = {},
  ): NonNullable<StationPieceSet["dress"]> =>
  (solid, clear, { room, furnish }) => {
    for (const [piece, x, y, z, turn, paint] of furnish.rooms[room] ?? []) {
      const at = [x, y, z, turn * RAD] as const;
      kit.stamp(painted(solid, paint), piece, ...at, { lod });
      kit.stamp(painted(clear, paint), piece, ...at, { lod, layer: "clear" });
      stampMoving(kit, painted(solid, paint), piece, ...at);
    }
  };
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

/** Paint of an armoury crate by the group of its fixture. */
export const stationCratePaint = (group = "weapon") =>
  `crate:${group === "weapon-legendary" ? "legendary" : group}`;

/**
 * The fixtures of a plan, for `createStationPieces({ fixture })`. A lid that
 * something else opens is left out with `closed: false`.
 */
export function stationFurnishFixtures(
  kit: StationKit,
  { lod = 0, closed = true }: StationFurnishOptions & { closed?: boolean } = {},
): StationPieceSet["fixture"] {
  const one =
    (
      id: string,
      paint?: (spec: StationFixtureSpec) => string | undefined,
    ): StationPiece<StationFixtureSpec> =>
    (sink, spec) => {
      const to = painted(sink, paint?.(spec));
      kit.stamp(to, id, 0, 0, 0, 0, { lod });
      if (closed) stampMoving(kit, to, id);
    };
  return {
    "armoury-crate": one("armoury.crate", ({ group }) =>
      stationCratePaint(group),
    ),
    "kiosk-shop": one("kiosk.shell", () => "fit:warm"),
    "map-kiosk": one("kiosk.info"),
    "drone-pad": one("pad.drone"),
    cover(sink, { size: [w, d, h], material = "metal" }) {
      const long = Math.max(w, d),
        count = Math.max(1, Math.round(long)),
        id = `cover.${material}.${h > 1.5 ? 2 : 1}`;
      const run = painted(
        w >= d ? sink : sink.at(0, 0, 0, Math.PI / 2),
        material === "metal" ? "cargo:amber" : undefined,
      );
      for (let i = 0; i < count; i++)
        kit.stamp(run, id, ((i + 0.5) / count - 0.5) * long, 0, 0, 0, {
          lod,
          stretch: [long / count, 1, 1],
        });
    },
    platform(sink, { size: [w, d, h] }) {
      const deck = 0.25,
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
