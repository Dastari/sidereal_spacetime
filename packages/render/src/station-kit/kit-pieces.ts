/**
 * The station kit in place of core's plain boxes: overrides for
 * `createStationPieces`. Kit pieces look to -Y; core's room lies at +Y, so
 * faces are turned half round and laid from their far end.
 */
import type {
  StationOpeningSpec,
  StationPieceSet,
  StationWallSpec,
} from "../station/pieces";
import type { StationSink } from "../station/geometry";
import type { StationKit, StationKitLayer } from "./kit-file";
import {
  floorTiles,
  hullRun,
  leafPanels,
  plainRun,
  portalFor,
  wallRun,
  type KitRun,
  type StationRoomStyle,
} from "./runs";

/** Optional facts core can add to a spec; without them a wall is still valid. */
export interface StationKitHints {
  seed?: number;
  style?: StationRoomStyle;
  /** Outer wall of a lounge or gallery: more window than plate. */
  glass?: boolean;
}
type Kinds =
  | "floor"
  | "floorGrate"
  | "wall"
  | "wallPost"
  | "windowRib"
  | "opening"
  | "nameHeader"
  | "counter"
  | "pane"
  | "doorLeaf"
  | "railing"
  | "voidEdge"
  | "hull"
  | "roofEdge";

export function stationKitPieces(
  kit: StationKit,
  /** 1 draws the outside with its far version. */
  options: { hullLod?: 0 | 1 } = {},
): Pick<StationPieceSet, Kinds> {
  /** A run of faces that look to +Y, from `start` along +X. */
  const faces = (
    sink: StationSink,
    runs: KitRun[],
    start = 0,
    layer: StationKitLayer = "solid",
  ) => {
    for (const { id, at, length, stretch } of runs)
      kit.stamp(sink, id, start + at + length, 0, 0, Math.PI, {
        stretch: [stretch, 1, 1],
        layer,
      });
  };
  return {
    floor(sink, spec) {
      const { w, d, bay, seed, style } = spec as typeof spec & StationKitHints,
        columns = Math.max(1, Math.round(w)),
        rows = Math.max(1, Math.round(d));
      for (const tile of floorTiles(
        columns,
        rows,
        style ?? (bay ? "bay" : "public"),
        seed ?? columns * 31 + rows,
      ))
        kit.stamp(sink, tile.id, tile.x, tile.y);
    },
    floorGrate(sink, { w, d }) {
      const along = w >= d ? sink : sink.at(w, 0, 0, Math.PI / 2);
      for (const { id, at, stretch } of plainRun(
        "floor.grate.run",
        Math.max(w, d),
      ))
        kit.stamp(along, id, at, 0, 0, 0, { stretch: [stretch, 1, 1] });
    },
    wall(sink, spec) {
      const { length, low, seed, style } = spec as StationWallSpec &
        StationKitHints;
      faces(
        sink,
        low
          ? plainRun("face.low", length)
          : wallRun(length, seed ?? Math.round(length * 8), style),
      );
    },
    wallPost(sink, { low }) {
      kit.stamp(
        sink,
        low ? "post.corner.low" : "post.corner",
        0,
        0,
        0,
        Math.PI,
      );
    },
    windowRib(sink, { low }) {
      if (!low) kit.stamp(sink, "face.rib.1", 0.5, 0, 0, Math.PI);
    },
    opening(sink, { width, kind, low }: StationOpeningSpec) {
      const half = width / 2;
      if (kind === "window") {
        faces(
          sink,
          low ? plainRun("face.low", width) : plainWindow(width),
          -half,
        );
        return;
      }
      if (low) {
        // Turned round, the left jamb of the piece stands at the far end.
        kit.stamp(sink, "face.jamb.low.l", half, 0, 0, Math.PI);
        kit.stamp(sink, "face.jamb.low.r", -half, 0, 0, Math.PI);
        return;
      }
      const portal = portalFor(kit, kind, width);
      if (portal)
        for (const layer of ["solid", "signal"] as const)
          kit.stamp(sink, portal.id, half, 0, 0, Math.PI, {
            stretch: [portal.stretch, 1, 1],
            layer,
          });
    },
    // The board is part of the frame; its socket is `sign.header`.
    nameHeader() {},
    counter(sink, { width }) {
      const length = width / 2 - 0.14 - 0.9;
      if (length < 0.4) return;
      const count = Math.max(1, Math.round(length));
      for (const start of [-width / 2 + 0.14, 0.9])
        for (let i = 0; i < count; i++)
          kit.stamp(
            sink,
            "desk.front.1",
            start + (i * length) / count,
            0,
            0,
            0,
            {
              stretch: [length / count, 1, 1],
            },
          );
    },
    pane(sink, { width }) {
      faces(sink, plainWindow(width), -width / 2, "clear");
    },
    /** One half, closed: from the jamb at 0 to the meeting edge at `width`. */
    doorLeaf(sink, { width, kind }) {
      for (const panel of leafPanels(kit, kind, width * 2))
        kit.stamp(sink, panel.id, width - panel.from, panel.y, 0, Math.PI, {
          stretch: [panel.width / kit.piece(panel.id)!.cells[0], 1, 1],
        });
    },
    railing(sink, { length }) {
      for (const { id, at, stretch } of plainRun("rail", length))
        kit.stamp(sink, id, at, 0, 0, 0, { stretch: [stretch, 1, 1] });
    },
    /** Hull pieces look to -Y like core's hull: outside is outside. */
    hull(sink, spec) {
      const { length, seed, glass } = spec as typeof spec & StationKitHints;
      for (const { id, at, stretch } of hullRun(
        length,
        seed ?? Math.round(length * 8),
        glass,
      ))
        kit.stamp(sink, id, at, 0, 0, 0, {
          stretch: [stretch, 1, 1],
          lod: options.hullLod,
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
/** Windows come up to 4 m wide; wider ones are laid side by side. */
function plainWindow(width: number): KitRun[] {
  const whole = Math.max(1, Math.round(width)),
    parts: number[] = [];
  for (let left = whole; left > 0;) {
    const n = left > 4 ? (left === 5 ? 3 : 4) : left;
    parts.push(n);
    left -= n;
  }
  const stretch = width / whole;
  let at = 0;
  return parts.map((n) => {
    const run = {
      id: `face.window.${n}`,
      at,
      length: n * stretch,
      stretch,
    };
    at += n * stretch;
    return run;
  });
}
