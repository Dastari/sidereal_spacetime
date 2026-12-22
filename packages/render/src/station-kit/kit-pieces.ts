/**
 * The station kit in place of core's plain boxes: overrides for
 * `createStationPieces`. Kit pieces look to -Y; core's room lies at +Y, so
 * faces are turned half round and laid from their far end.
 */
import type {
  StationGlassPart,
  StationOpeningSpec,
  StationPieceSet,
  StationWallSpec,
} from "../station/pieces";
import type { StationSink } from "../station/geometry";
import type { StationRoomStyle } from "../station/layout";
import type { StationKit, StationKitLayer } from "./kit-file";
import {
  floorTiles,
  glassRun,
  hullDecals,
  hullRunWith,
  hullStripe,
  leafPanels,
  lowRun,
  plainRun,
  portalFor,
  roofTiles,
  wallRun,
  type KitRun,
} from "./runs";

/** Optional facts about an outer wall; without them it is still valid. */
export interface StationKitHints {
  /** Outer wall of a lounge or gallery: more window than plate. */
  glass?: boolean;
  /** Starts of 3 m panels that hold a ship component, metres along the wall. */
  emitters?: readonly number[];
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
  | "windowWall"
  | "hull"
  | "hullGlass"
  | "roof"
  | "roofGlass"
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
  /** Digits 3.1 m high, their middle at the origin of the sink. */
  const sectionNumber = (sink: StationSink, section: number) => {
    const size = 1.35,
      gap = 0.22,
      text = [...String(section)],
      width = (digit: string) => (digit === "1" ? 0.95 : 1.42) + gap;
    let x = (gap - text.reduce((sum, digit) => sum + width(digit), 0)) / 2;
    for (const digit of text) {
      kit.stamp(
        sink,
        `decal.char.${digit}`,
        x * size,
        0,
        0.45 - 0.86 * size,
        0,
        {
          stretch: [size, 1, size],
          lod: options.hullLod,
        },
      );
      x += width(digit);
    }
  };
  return {
    floor(sink, spec) {
      const { w, d, bay, seed, style } = spec,
        columns = Math.max(1, Math.round(w)),
        rows = Math.max(1, Math.round(d));
      for (const tile of floorTiles(
        columns,
        rows,
        style ?? (bay ? "bay" : "public"),
        seed ?? columns * 31 + rows,
      ))
        kit.stamp(sink, tile.id, tile.x, tile.y, 0, 0, {
          shade: FLOOR_LIGHT[style ?? (bay ? "bay" : "public")],
        });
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
      const { length, low, seed, style, plain } = spec;
      faces(
        sink,
        low
          ? lowRun(length, seed ?? Math.round(length * 8))
          : wallRun(length, seed ?? Math.round(length * 8), style, plain),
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
          low ? lowRun(width, Math.round(width * 8)) : plainWindow(width),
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
    /** A window has a sill at 1.1 m, a glass wall starts lower. */
    pane(sink, { width, from }) {
      faces(
        sink,
        from < 1 ? glassFaces(width) : plainWindow(width),
        -width / 2,
        "clear",
      );
    },
    /** Inside of an outer wall of glass. */
    windowWall(sink, { length, low }) {
      faces(
        sink,
        low ? lowRun(length, Math.round(length * 8)) : glassFaces(length),
      );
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
        );
      for (const { id, at, stretch } of [
        ...run,
        ...hullDecals(run, from),
        ...(spec.stripe ? hullStripe(run) : []),
      ]) {
        kit.stamp(sink, id, at, 0, 0, 0, {
          stretch: [stretch, 1, 1],
          lod: options.hullLod,
        });
        if (id === "hull.number.8")
          sectionNumber(sink.at(at + 5 * stretch, 0), spec.section ?? 11);
      }
    },
    /** Outside of a glass wall: tall panes, a rib where two groups meet. */
    hullGlass(sink, { length, part }) {
      for (const { id, at, stretch } of glassRun(length))
        kit.stamp(sink, id, at, 0, 0, 0, {
          stretch: [stretch, 1, 1],
          lod: options.hullLod,
          layer: GLASS_LAYER[part],
        });
    },
    roof(sink, { w, d, room, bay, clear }) {
      // One dark slab closes the roof; the plates lie on it.
      sink.box("metal", [0, 0, -0.5], [w, d, 0], { skip: "d", shade: 0.17 });
      let seed = w * 31 + d;
      for (const c of room) seed = (seed * 33 + c.charCodeAt(0)) >>> 0;
      for (const { id, x, y, z, stretch } of roofTiles(w, d, seed, bay, clear))
        kit.stamp(sink, id, x, y, z, 0, { stretch, lod: options.hullLod });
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
/** Floors are dark metal, which the deck's soft light hardly shows. */
const FLOOR_LIGHT = {
  public: 4,
  medical: 1.4,
  garden: 1.6,
  bay: 2.8,
  works: 2.8,
} as const satisfies Record<StationRoomStyle, number>;
const GLASS_LAYER = {
  frame: "solid",
  glow: "glow",
  clear: "clear",
} as const satisfies Record<StationGlassPart, StationKitLayer>;
const glassFaces = (length: number) => plainWindow(length, "face.glass");
/** Windows come up to 4 m wide; wider ones are laid side by side. */
function plainWindow(width: number, name = "face.window"): KitRun[] {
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
      id: `${name}.${n}`,
      at,
      length: n * stretch,
      stretch,
    };
    at += n * stretch;
    return run;
  });
}
