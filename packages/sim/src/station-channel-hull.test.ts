import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { prefabEvaModel } from "./eva";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  STATION_CHANNEL as C,
  channelGaps,
  stationChannel,
} from "./station-channel";
import { berthFrame, fitBerth, shipDockProfile } from "./station-docking";
import { shipToStation } from "./station-berth-floor";
import { buildStructure } from "./structure/build";
import { structureOfShip } from "./structure/from-ship";
import { TEXELS, corner, endAt, toPlan } from "./structure/layers";

/**
 * The outside of a ship is made from its plan, so its height and its width under the deck are asked
 * here from the ship itself (#903). A new outside that is too high or too deep for a hangar fails here.
 */
const catalog = defaultPrefabComponentCatalog(),
  { pieces } = JSON.parse(
    readFileSync(
      new URL(
        "../../../scripts/art_library/station_kit/pieces.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { pieces: { id: string; bounds: [number[], number[]] }[] },
  bounds = (id: string) => pieces.find((piece) => piece.id === id)!.bounds,
  BEAM_M = bounds("dock.mouth.beam.4")[0][2]!,
  FLOOR_M = Math.max(
    ...pieces
      .filter(({ id }) => /^dock\.channel\.(floor|rail)\./.test(id))
      .map(({ bounds }) => bounds[1][2]!),
  ),
  /** Air that has to be left over and under a hull, metres. */
  AIR = { over: 0.3, under: 0.08 };

type Point = readonly [number, number, number];
/** The edges of every solid part of the outside, metres in the frame of the ship. */
const edgesOf = (doc: (typeof PREFAB_SHIPS)[number]) => {
  const [ox, oy] = prefabOrigin(doc);
  return buildStructure(structureOfShip(doc, catalog, 0)).layers.flatMap(
    (layer) => {
      if (layer.role === "void") return [];
      const [near, far] = ([0, 1] as const).map((end) =>
        layer.points.map((p): Point => {
          const [a, b, z] = corner(layer.axis, p, endAt(layer, end, p));
          const [x, y] = toPlan(layer.frame, a, b);
          // The bow is +Y in the plan and +X of the ship.
          return [oy - y, x - ox, z / TEXELS];
        }),
      ) as [Point[], Point[]];
      return near.flatMap((p, i): [Point, Point][] => {
        const next = (i + 1) % near.length;
        return [
          [p, near[next]!],
          [far[i]!, far[next]!],
          [p, far[i]!],
        ];
      });
    },
  );
};

describe.each(PREFAB_SHIPS.map((doc) => [doc.id, doc] as const))(
  "%s in a hangar",
  (_, doc) => {
    const edges = edgesOf(doc),
      heights = edges.flat().map((p) => p[2]),
      low = heights.reduce((a, b) => Math.min(a, b)),
      high = heights.reduce((a, b) => Math.max(a, b)),
      model = prefabEvaModel(doc, catalog),
      profile = shipDockProfile(model, doc.sizeClass);

    it("has air over its roof and under its keel", () => {
      expect(BEAM_M - high).toBeGreaterThan(AIR.over);
      expect(low - FLOOR_M).toBeGreaterThan(AIR.under);
    });

    it("touches no cover with its lower hull", () => {
      const under = edges.filter(([p, q]) => Math.min(p[2], q[2]) < 0);
      for (const berth of plan.berths) {
        const channel = stationChannel(plan, berth),
          fit = channel && fitBerth(plan, berth.id, profile);
        if (!channel || !fit?.ok) continue;
        const f = berthFrame(plan, berth),
          pose = fit.fit.pose,
          gaps = channelGaps(plan, berth, channel, { pose, model, ahead: 0 }),
          touched = new Set<string>();
        for (const edge of under) {
          const [p, q] = edge.map(([x, y]) => {
            const at = shipToStation(pose, [x, y]),
              dx = at[0] - f.at[0],
              dy = at[1] - f.at[1];
            return [
              dx * f.along[0] + dy * f.along[1],
              -(dx * f.out[0] + dy * f.out[1]),
            ] as const;
          }) as [readonly [number, number], readonly [number, number]];
          const row = (v: number) => Math.floor(v / C.rowM) + C.sillRows,
            first = Math.max(0, row(Math.min(p[1], q[1]))),
            last = Math.min(gaps.length - 1, row(Math.max(p[1], q[1])));
          for (let i = first; i <= last; i++) {
            const from = (i - C.sillRows) * C.rowM;
            for (const v of [p[1], q[1], from, from + C.rowM]) {
              if (v < from - 1e-9 || v > from + C.rowM + 1e-9) continue;
              const span = q[1] - p[1],
                t = Math.abs(span) < 1e-9 ? 0 : (v - p[1]) / span;
              if (t < 0 || t > 1) continue;
              const u = p[0] + (q[0] - p[0]) * t,
                [a, b] = gaps[i]!;
              if (u < a || u > b)
                touched.add(`row ${i}: ${Math.max(a - u, u - b).toFixed(2)} m`);
            }
          }
        }
        expect([...touched], berth.id).toEqual([]);
      }
    });
  },
);
