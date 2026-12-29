import { drawnSizeM } from "@sidereal/content/ship-part-sizes";
import { SHIP_PLANS } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { expect, it } from "vitest";
import {
  evaBodyBlocked,
  evaEntryThrough,
  evaMove,
  hullEdgeDistance,
  type P2,
} from "../eva";
import { reachablePanel, shipLogicModel } from "../ship-logic-model";
import { prefabShipObjects } from "../prefab-deck-objects";
import { outsideLayers } from "./button";
import { layerBounds, layerHolds, TEXELS } from "./layers";
import { evaBodyModel, evaBodyModelAhead, hullAtHands } from "./skin";

const catalog = defaultPrefabComponentCatalog(),
  SHUT = new Set<string>();

it("stops a body before the armour that is drawn, close enough to touch it", () => {
  for (const doc of SHIP_PLANS) {
    const model = evaBodyModel(doc, catalog),
      [ox, oy] = prefabOrigin(doc),
      layers = outsideLayers(doc, catalog),
      fittings = prefabShipObjects(doc, catalog)
        .filter((o) => o.attach === "face")
        .map(({ min, max, sourceId }) => {
          const mount = doc.mounts.find((m) => m.id === sourceId);
          const size =
            mount?.normal === "aft" &&
            catalog.get(mount.component)?.category === "propulsion"
              ? drawnSizeM(mount.component)
              : undefined;
          return {
            min: size ? ([max[0] - size[0], min[1], min[2]] as const) : min,
            max,
          };
        }),
      /** From the knee to the head. */
      levels = [13, 17, 21, 25, 29, 33].map((z) => ({
        z,
        // The last layer wins.
        layers: layers
          .filter((layer) => {
            const { low, high } = layerBounds(layer);
            return low[2]! < z && high[2]! > z;
          })
          .reverse(),
      })),
      drawn = ([x, y]: P2) =>
        levels.some(({ z, layers }) => {
          const top = layers.find((layer) =>
            layerHolds(layer, (ox + y) * TEXELS, (oy - x) * TEXELS, z),
          );
          return (
            (!!top && top.role !== "void") ||
            fittings.some(
              ({ min, max }) =>
                ox + y >= min[0] &&
                ox + y <= max[0] &&
                oy - x >= min[1] &&
                oy - x <= max[1] &&
                z / TEXELS >= min[2] &&
                z / TEXELS <= max[2],
            )
          );
        });
    let near = 0,
      deep = 0,
      places = 0;
    for (const { outline } of model.hull)
      outline.outer.forEach(([ax, ay], i) => {
        const [bx, by] = outline.outer[(i + 1) % outline.outer.length]!,
          length = Math.hypot(bx - ax, by - ay);
        for (let s = 0.25; s < length; s += 0.5) {
          const at = [
              ax + ((bx - ax) * s) / length,
              ay + ((by - ay) * s) / length,
            ],
            // The hull lies on one side of its line.
            sides = [1, -1].map((k): P2 => [
              at[0]! + (k * 0.32 * (by - ay)) / length,
              at[1]! - (k * 0.32 * (bx - ax)) / length,
            ]),
            body = sides.find((p) => !evaBodyBlocked(model, p, SHUT));
          if (!body) continue;
          places++;
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4,
              rim: P2 = [
                body[0] + Math.cos(a) * 0.15,
                body[1] + Math.sin(a) * 0.15,
              ];
            if (drawn(rim)) {
              deep++;
              break;
            }
          }
          const { point } = hullEdgeDistance(model, body)!,
            into = [point[0] - body[0], point[1] - body[1]],
            far = Math.hypot(into[0]!, into[1]!);
          for (let d = far; d < far + 0.45; d += 0.05)
            if (
              drawn([
                body[0] + (into[0]! * d) / far,
                body[1] + (into[1]! * d) / far,
              ])
            ) {
              near++;
              break;
            }
        }
      });
    expect(places).toBeGreaterThan(20);
    // At a corner the line may cut a hand's breadth.
    expect(deep / places, `${doc.id}: bodies in plates`).toBeLessThan(0.02);
    expect(near / places, `${doc.id}: plates out of reach`).toBeGreaterThan(
      0.8,
    );
  }
});

it("leaves every door open to a body, and every button within its reach", () => {
  for (const doc of SHIP_PLANS) {
    const model = evaBodyModel(doc, catalog),
      logic = shipLogicModel(doc, catalog);
    for (const { id, hatch, normal, along } of model.entries)
      for (const aside of [-0.3, 0, 0.3]) {
        const open = new Set([id]);
        let p: P2 = [
          hatch[0] + normal[0] * 3 + along[0] * aside,
          hatch[1] + normal[1] * 3 + along[1] * aside,
        ];
        const v: P2 = [-normal[0], -normal[1]],
          float = (doors: ReadonlySet<string>) => {
            for (let i = 0; i < 300 && !evaEntryThrough(model, p, doors); i++)
              p = evaMove(model, p, [v[0] / 60, v[1] / 60], v, doors).point;
            return evaEntryThrough(model, p, doors)?.id;
          };
        expect(float(SHUT), `${doc.id} ${id} is shut`).toBeUndefined();
        expect(float(open), `${doc.id} ${id} is open`).toBe(id);
      }
    for (const panel of logic?.panels ?? []) {
      if (panel.side !== "exterior") continue;
      const { surface, normal } = panel;
      let off = 0;
      while (
        evaBodyBlocked(
          model,
          [surface[0] + normal[0] * off, surface[1] + normal[1] * off],
          SHUT,
        )
      )
        off += 0.05;
      for (const aside of [-0.4, 0, 0.4])
        expect(
          reachablePanel(
            logic!,
            [
              surface[0] + normal[0] * off - normal[1] * aside,
              surface[1] + normal[1] * off + normal[0] * aside,
            ],
            "exterior",
          )?.deviceId,
          `${doc.id} ${panel.deviceId}, ${off.toFixed(2)} m from the wall`,
        ).toBe(panel.deviceId);
    }
  }
});

it("gives hands a plate that is there, or the line of the hull", () => {
  const doc = SHIP_PLANS.find(({ id }) => id === "fed.m.wayfarer-plan")!;
  // Beside the button of the cargo door, and beside the bare wall of that door.
  for (const [x, y, plate] of [
    [6.94, -3, 6.55],
    [6.56, -5.5, 6.25],
  ] as const) {
    const { point, distance } = hullAtHands(doc, catalog, [x, y])!;
    expect(point[0]).toBeCloseTo(plate, 1);
    expect(point[1]).toBeCloseTo(y, 1);
    expect(distance).toBeCloseTo(x - plate, 1);
  }
});

it("works the same hull out a little at a time, so that no picture waits for it (#1904)", () => {
  const plan = SHIP_PLANS.find(({ id }) => id === "fed.m.wayfarer-plan")!,
    ahead = { ...plan };
  let calls = 1;
  while (!evaBodyModelAhead(ahead, catalog, () => true)) calls++;
  expect(calls).toBeGreaterThan(50);
  expect(evaBodyModel(ahead, catalog)).toEqual(
    evaBodyModel({ ...plan }, catalog),
  );
});

it("stops a suit at the ends of the installed engines, including those beyond the old hull radius", () => {
  for (const doc of SHIP_PLANS) {
    const model = evaBodyModel(doc, catalog);
    const drives = doc.mounts.filter(
      (m) =>
        m.attach === "face" &&
        m.normal === "aft" &&
        catalog.get(m.component)?.category === "propulsion",
    );
    expect(model.engines).toHaveLength(drives.length);
    for (const [i, drive] of drives.entries()) {
      const {
        at: [x, y],
        lengthM: envelope,
      } = model.engines![i]!;
      const lengthM = drawnSizeM(drive.component)?.[0] ?? envelope;
      if (doc.id === "fed.s.shuttle-plan")
        expect(evaBodyBlocked(model, [x, y - lengthM - 0.45], SHUT)).toBe(
          false,
        );
      expect(evaBodyBlocked(model, [x, y - lengthM], SHUT), doc.id).toBe(true);
      expect(model.radiusM).toBeGreaterThanOrEqual(
        Math.hypot(x, y - lengthM) - 0.125,
      );
    }
  }
});
