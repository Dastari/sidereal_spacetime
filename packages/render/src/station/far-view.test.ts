import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { compileStation } from "@sidereal/sim/station-structure";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { FAR_ROOF_PLATES, stationFarView, type FarRoof } from "./far-view";
import {
  createStationGeometry,
  STATION_SLOTS,
  type StationSink,
} from "./geometry";
import { createStationMaterials, STATION_OUTSIDE_ROW } from "./materials";

const engine = new NullEngine(),
  scene = new Scene(engine),
  station = compileStation(KEYSTONE_PLAN),
  materials = createStationMaterials(scene, KEYSTONE_PLAN),
  slot = (name: (typeof STATION_SLOTS)[number]) => STATION_SLOTS.indexOf(name);
/** Far below the station, so that its own walls find nothing there. */
const LOW = -50,
  ROOF: FarRoof = {
    rect: [40, 40, 60, 50],
    origin: [0, 0],
    angle: 0,
    z: LOW + 4,
  };

function far(
  draw: (near: StationSink) => void,
  roofs = [ROOF],
  standIns?: Parameters<typeof stationFarView>[1],
) {
  const near = createStationGeometry(STATION_OUTSIDE_ROW);
  draw(near.at(0, 0, LOW));
  const mesh = near.build("near", scene)!,
    work = stationFarView(
      {
        station,
        meshes: [{ mesh, at: Matrix.Identity() }],
        roofs,
        paint: materials.paint,
      },
      standIns,
    );
  for (;;) {
    const { done, value } = work.next();
    if (!done) continue;
    mesh.dispose();
    const { positions, indices, paints } = value.raw(),
      shades = value.shades();
    // Each plate of the roof: its corners, paint and what one sees.
    const plates = [];
    for (let k = 0; k < indices.length; k += 6) {
      const v = [0, 1, 2, 4, 5].map((n) => indices[k + n]!),
        xs = v.map((i) => positions[i * 3]!),
        ys = v.map((i) => -positions[i * 3 + 2]!),
        zs = v.map((i) => positions[i * 3 + 1]!),
        first = v[0]!,
        own = paints[first * 2]!,
        base = materials.paint(own, paints[first * 2 + 1]!);
      if (Math.max(...zs) - Math.min(...zs) > 1e-3) continue;
      plates.push({
        rect: [
          Math.min(...xs),
          Math.min(...ys),
          Math.max(...xs),
          Math.max(...ys),
        ].map((n) => Math.round(n * 100) / 100),
        z: zs[0]!,
        slot: STATION_SLOTS[own]!,
        color: base.map((n, i) => n * shades[first * 4 + i]!),
      });
    }
    return { plates, triangles: value.triangles };
  }
}
const at = ({ plates }: ReturnType<typeof far>, x: number, y: number) =>
  plates
    .filter(
      ({ rect: [x0, y0, x1, y1] }) => x > x0! && x < x1! && y > y0! && y < y1!,
    )
    .sort((a, b) => b.z - a.z)[0]!;

it("keeps the colour fields and stripes of a roof, and joins what is alike", () => {
  const view = far((near) => {
    near.box("primary", [40, 40, 0], [60, 50, 4]);
    near.box("secondary", [40, 40, 4], [50, 50, 4.2]);
    near.box("accent", [54, 40, 4], [56, 50, 4.2]);
    // Under the roof: nobody sees it.
    near.box("accent", [57, 41, 1], [59, 49, 2]);
  });
  expect(view.plates).toHaveLength(4);
  const like = (x: number, name: Parameters<typeof slot>[0]) =>
    at(view, x, 45).color.forEach((v, i) =>
      expect(v).toBeCloseTo(
        materials.paint(slot(name), STATION_OUTSIDE_ROW)[i]!,
        2,
      ),
    );
  like(45, "secondary");
  like(52, "primary");
  like(55, "accent");
  like(58, "primary");
});

it("shows half of two paints as their mean", () => {
  const view = far((near) => {
      near.box("primary", [40, 40, 0], [60, 50, 4]);
      for (let x = 40; x < 60; x += 2)
        near.box("secondary", [x, 40, 4], [x + 1, 50, 4.2]);
    }),
    [a, b] = ["primary", "secondary"].map((name) =>
      materials.paint(slot(name as "primary"), STATION_OUTSIDE_ROW),
    );
  expect(view.plates).toHaveLength(1);
  view.plates[0]!.color.forEach((v, i) =>
    expect(v).toBeCloseTo((a![i]! + b![i]!) / 2, 2),
  );
});

it("draws a row of lamps as one strip, and leaves out covered ones", () => {
  const view = far((near) => {
      near.box("primary", [40, 40, 0], [60, 50, 4]);
      for (let x = 40.5; x < 60; x++)
        near.box("emit_b", [x, 42.9, 4], [x + 0.3, 43.1, 4.2]);
      near.box("emit_a", [50, 47, 1], [55, 49, 2]);
    }),
    lit = view.plates.filter(({ slot }) => slot.startsWith("emit"));
  expect(lit).toHaveLength(1);
  const [x0, y0, x1, y1] = lit[0]!.rect as [number, number, number, number];
  expect([x0, x1]).toEqual([40, 60]);
  expect((y0 + y1) / 2).toBeCloseTo(43, 1);
  expect(lit[0]!.slot).toMatch(/^emit_b/);
  // Never above the letters on the roof.
  expect(lit[0]!.z).toBeLessThan(ROOF.z + 0.5);
});

it("stays within its triangles on a roof with a different paint in every square", () => {
  const roof: FarRoof = { ...ROOF, rect: [20, 20, 140, 120] };
  let next = 7;
  const view = far(
    (near) => {
      for (let x = 20; x < 140; x += 2)
        for (let y = 20; y < 120; y += 2) {
          next = (next * 48271) % 2147483647;
          near.plate(
            "primary",
            [
              [x, y],
              [x + 2, y],
              [x + 2, y + 2],
              [x, y + 2],
            ],
            4,
            (next % 1000) / 1000,
          );
        }
    },
    [roof],
  );
  expect(view.plates.length).toBeGreaterThan(FAR_ROOF_PLATES / 3);
  expect(view.plates.length).toBeLessThanOrEqual(FAR_ROOF_PLATES);
});

it("turns with a wing", () => {
  const angle = Math.PI / 6,
    roof: FarRoof = {
      rect: [0, 0, 20, 10],
      origin: [60, 60],
      angle,
      z: LOW + 4,
    },
    view = far(
      (near) => near.at(60, 60, 0, angle).box("accent", [0, 0, 0], [20, 10, 4]),
      [roof],
    );
  const xs = view.plates.flatMap(({ rect }) => [rect[0]!, rect[2]!]);
  expect(Math.min(...xs)).toBeCloseTo(60 - 10 * Math.sin(angle), 1);
  expect(Math.max(...xs)).toBeCloseTo(60 + 20 * Math.cos(angle), 1);
});

it("has a place for stand-ins of guns and pylons", () => {
  const draw = (near: StationSink) =>
      near.box("primary", [40, 40, 0], [60, 50, 4]),
    plain = far(draw).triangles;
  const more = far(draw, [ROOF], (sink, plan) => {
    expect(plan).toBe(KEYSTONE_PLAN);
    sink.box("metal", [0, 0, 0], [2, 2, 2], { skip: "d" });
  });
  expect(more.triangles).toBe(plain + 10);
});
