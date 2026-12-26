/** Exterior studies only. Loaded by tall-hall-capture into a private instance of
 * ship-structure.html. All coordinates below are Albatross plan metres. */
import { createVoxelCrewOutfit } from "../../packages/render/src/crew/voxel-crew-outfit";
import { drawAhead } from "../../packages/render/src/structure/draw";
import { skinOf } from "../../packages/render/src/structure/skin-map";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { CRANE_RAIL_M } from "@sidereal/content/gantry";
import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import { CRANE_CRATE_M } from "@sidereal/sim/crane";
import {
  layerBounds,
  TEXELS,
  type Pt2,
  type StructureSlot,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import type { BuiltStructure } from "@sidereal/sim/structure/build";
import { Pen } from "../../packages/sim/src/structure/pen";
import {
  createShipStructure,
  planShipStructure,
} from "../../packages/render/src/structure/ship";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createStationGeometry } from "../../packages/render/src/station/geometry";
import {
  createStationMaterials,
  stationRoomRow,
} from "../../packages/render/src/station/materials";
import { createStationKit } from "../../packages/render/src/station-kit/kit-file";
import { stationFurnishPiece } from "../../packages/render/src/station-furnish/game-furnish";
import {
  stationFurnishPaintSets,
  stationFurnishRow,
} from "../../packages/render/src/station-furnish/furnish";
import { overheadRows } from "../../packages/render/src/gantry-rows";
import { freighterHall } from "./freighter-hall";

const doc = prefabById("fed.l.albatross-plan")!,
  catalog = defaultPrefabComponentCatalog(),
  [ox, oy] = prefabOrigin(doc);
type Variant = 0 | 1 | 2;
const centre = 5.5;
const units = (n: number) => n * TEXELS;
const pair = ([a, b]: Pt2): [number, number] => [units(a), units(b)];
function plates(built: BuiltStructure) {
  const pen = new Pen(built, "outside", { x: 0, y: 0, turn: 0 });
  function box(
    slot: StructureSlot,
    x: Pt2,
    y: Pt2,
    z: Pt2,
    skin = "plate",
    cut = 0.1,
    axis: StructureLayer["axis"] = "up",
  ) {
    const light = slot.startsWith("emit"),
      glass = slot === "glass";
    const soft = Math.min(0.9, ...[x, y, z].map(([a, b]) => (b - a) * 6));
    pen.box(
      "hall." + skin,
      light ? "light" : glass ? "glass" : "plate",
      slot,
      axis,
      pair(x),
      pair(y),
      pair(z),
      {
        skin,
        cut: units(cut),
        soft: [soft, soft],
        ...(glass ? { skip: "<|" } : {}),
      },
    );
  }
  // Slabs are extruded from their profile, so the shoulder and its applied
  // armour share an incline. The broad edge bevel is the one on roof.curb.
  function slope(
    axis: "along" | "across",
    slot: StructureSlot,
    run: Pt2,
    lo: Pt2,
    hi: Pt2,
    depth: number,
    skin = "plate",
  ) {
    const [a, b] = lo[0] < hi[0] ? [lo, hi] : [hi, lo];
    const points: Pt2[] = [[a[0], a[1] - depth], [b[0], b[1] - depth], b, a];
    pen.prism("hall.armour", "plate", slot, axis, points.map(pair), pair(run), {
      skin,
      soft: [0.87, 0.92],
    });
  }
  return { box, slope };
}

/** Keep the hull, mounts, edge armour and the starboard hatch. Open the old
 * port hatch right through the dark backing sheets, including partial tiles. */
function openHatch(built: BuiltStructure) {
  const { box } = plates(built);
  const old = built.layers;
  built.layers = [];
  for (const layer of old) {
    const { low, high } = layerBounds(layer),
      [x, y] = low.map((n) => n / TEXELS),
      [u, v] = high.map((n) => n / TEXELS);
    if (layer.part === "deck.base" && x < 26 && u > 8 && y < 8 && v > 3) {
      if (y < 3) box("dark", [x, u], [y, 3], [2.5625, 2.6875], "plain", 0);
      if (v > 8) box("dark", [x, u], [8, v], [2.5625, 2.6875], "plain", 0);
      if (u > 26)
        box(
          "dark",
          [26, u],
          [Math.max(y, 3), Math.min(v, 8)],
          [2.5625, 2.6875],
          "plain",
          0,
        );
      continue;
    }
    if (
      [
        "roof.lid",
        "roof.curb",
        "roof.clamp",
        "roof.line",
        "roof.rail",
      ].includes(layer.part) &&
      y >= 3 &&
      v <= 8 &&
      x >= 8 &&
      u <= 26
    )
      continue;
    if (
      layer.part === "roof.crane" ||
      (layer.part === "roof.clamp" && v < 0 && y >= -8 && x > 8 && u < 26)
    )
      continue;
    built.layers.push(layer);
  }
}

// The long face of a pitched sheet carries a full roof plate. The default
// skin for a prism edge is a narrow strip intended for the lip of a hatch.
async function panelSkins(built: BuiltStructure) {
  const drawn = await drawAhead(
    built.layers.filter((l) => l.part === "hall.armour"),
    async () => {},
  );
  for (const [layer, t] of drawn) {
    const {
      low: [x, y],
      high: [u, v],
    } = layerBounds(layer);
    const skin = skinOf({
      ...layer,
      axis: "up",
      points: [
        [x, y],
        [u, y],
        [u, v],
        [x, v],
      ],
    });
    for (let i = 0; i < t.positions.length / 3; i++) {
      if (t.normals[i * 3 + 2] < 0.38) continue;
      const at = t.positions.slice(3 * i, 3 * i + 3).map(units) as [
        number,
        number,
        number,
      ];
      const [a, b] = skin({ kind: "end", side: 0 }, at);
      t.uvs[2 * i] = a;
      t.uvs[2 * i + 1] = b;
    }
  }
  return drawn;
}

function shoulders(built: BuiltStructure, version: Variant) {
  const { box, slope } = plates(built),
    ribbed = version === 2;
  const top = 5.6875,
    half = ribbed ? 2.1 : 1.48,
    rail = ribbed ? 2.45 : 2;
  for (const side of [-1, 1]) {
    const at = (d: number) => centre + side * d;
    const band = (a: number, b: number): Pt2 =>
      side > 0 ? [at(a), at(b)] : [at(b), at(a)];
    const out = side > 0 ? 4.93 : 4.37;
    const sill = side > 0 ? 3.48 : 5.18;
    // A high inboard sill clears the 3 m walkway. The guns stay on the
    // centreline with their sockets clear. No claim about firing arcs.
    if (side < 0) {
      box(
        "secondary",
        [7, 27],
        [1.13, 1.32],
        [2.68, 5.28],
        "bay",
        0.03,
        "across",
      );
      for (let x = 7; x < 27; x += 4) {
        box(
          "primary",
          [x + 0.03, x + 3.97],
          [1.08, 1.14],
          [3.12, 5.13],
          "panel",
          0.12,
          "across",
        );
        box(
          "dark",
          [x + 0.27, x + 3.73],
          [1.04, 1.11],
          [3.6, 4.53],
          "louvre",
          0.07,
          "across",
        );
        box(
          "emit_a",
          [x + 0.63, x + 3.37],
          [1.02, 1.055],
          [4.45, 4.55],
          "plain",
          0.02,
          "across",
        );
      }
    }
    if (side > 0)
      box("secondary", [7, 27], [9.93, 10.41], [3.08, 3.53], "rail", 0.04);
    const foot: Pt2 = [at(out), sill],
      crown: Pt2 = [at(rail), top];
    // A broad skirt rolls down onto the existing rim. The raised line above
    // each runway continues down both ramps past the ends of the hold.
    slope("along", "dark", [7, 27], foot, crown, 0.43);
    for (const [a, b] of [
      [7, 10],
      [10, 14],
      [14, 20],
      [20, 24],
      [24, 27],
    ]) {
      const middle = a === 14;
      slope(
        "along",
        ribbed ? "secondary" : middle ? "accent" : "primary",
        [a + 0.04, b - 0.04],
        [foot[0], foot[1] + 0.19],
        [crown[0], top + 0.19],
        0.23,
        middle ? "panel" : a === 10 || a === 20 ? "vent" : "plate",
      );
      const tab = middle ? 1.55 : 0.68;
      const mid = (a + b) / 2;
      box(
        "dark",
        [mid - tab, mid + tab],
        band(out - 0.46, out + 0.04),
        [sill - 0.25, sill + 0.28],
        "rail",
      );
      box(
        middle ? "emit_b" : "emit_a",
        [mid - tab + 0.16, mid + tab - 0.16],
        band(out - 0.11, out + 0.05),
        [sill + 0.08, sill + 0.19],
        "plain",
        0.02,
      );
    }
    box(
      "secondary",
      [7.15, 26.85],
      band(half, rail + 0.08),
      [5.39, 5.96],
      "rail",
    );
    for (const [a, b] of [
      [7.25, 12],
      [12, 15],
      [15, 19],
      [19, 22],
      [22, 26.75],
    ]) {
      box(
        ribbed ? "primary" : a === 15 ? "accent" : "secondary",
        [a + 0.035, b - 0.035],
        band(half, rail + 0.09),
        [5.89, 6.06],
        "rail",
      );
    }
    box(
      "emit_a",
      [9.3, 24.7],
      band(half - 0.065, half + 0.01),
      [5.62, 5.7],
      "plain",
      0.015,
    );
    for (const end of [-1, 1]) {
      const join = end < 0 ? 8.3 : 25.7;
      const tip = end < 0 ? 4.9 : 30.55;
      const up: Pt2 = [join, 6.02],
        down: Pt2 = [tip, 3.32];
      slope(
        "across",
        "secondary",
        band(half - 0.03, rail + 0.13),
        up,
        down,
        0.47,
      );
      slope(
        "across",
        ribbed ? "primary" : "secondary",
        band(half + 0.045, rail + 0.045),
        [join, 6.12],
        [tip, 3.42],
        0.18,
      );
      const pad: Pt2 = end < 0 ? [4.42, 5.35] : [30.13, 31.03];
      box(
        "secondary",
        pad,
        band(half - 0.09, rail + 0.18),
        [3.05, 3.53],
        "panel",
      );
    }
    // The transverse girders on B carry the full width of each roof bay.
    if (ribbed)
      for (const x of [8.5, 13.15, 20.85, 25.5]) {
        slope(
          "along",
          "primary",
          [x - 0.48, x + 0.48],
          [foot[0], sill + 0.48],
          [crown[0], 6.13],
          0.62,
        );
        box(
          "accent",
          [x - 0.51, x + 0.51],
          band(out - 0.38, out + 0.06),
          [sill - 0.12, sill + 0.56],
          "block",
        );
      }
  }
  // Swept end cheeks and vent cassettes. Stop before the radiator bank
  // aft and the docking jaws forward.
  for (const end of [-1, 1]) {
    const join = end < 0 ? 8.36 : 25.64,
      tip = end < 0 ? 5.33 : 30.02;
    const y = rail;
    slope(
      "across",
      "dark",
      [centre - y, centre + y],
      [tip, 3.34],
      [join, 5.74],
      2.05,
    );
    for (const side of [-1, 1]) {
      const a = side < 0 ? centre - y : centre + 0.04,
        b = side < 0 ? centre - 0.04 : centre + y;
      slope(
        "across",
        ribbed ? "accent" : "primary",
        [a, b],
        [tip, 3.56],
        [join, 5.9],
        0.3,
      );
      for (let k = 0; k < 6; k++) {
        const t = 0.24 + 0.093 * k,
          x = tip + (join - tip) * t,
          z = 3.56 + 2.34 * t;
        box(
          "dark",
          [x - 0.13, x + 0.13],
          [a + 0.22, b - 0.22],
          [z - 0.07, z + 0.15],
          "louvre",
          0.035,
        );
      }
      const d = centre + side * (rail + 0.58);
      slope("across", "secondary", [a, b], [tip, 3.23], [join, 5.67], 0.85);
      slope(
        "across",
        "secondary",
        [d - 0.58, d + 0.58],
        [end < 0 ? 5.8 : 29.4, 3.24],
        [end < 0 ? 7.52 : 26.48, 4.78],
        1.65,
      );
    }
  }
  // Tie the shoulders into the end bulkheads instead of exposing the open upper corners.
  for (const x of [7, 26.78]) {
    box(
      "secondary",
      [x, x + 0.22],
      [1.14, 9.99],
      [2.7, 3.52],
      "bay",
      0.04,
      "along",
    );
    box(
      "secondary",
      [x, x + 0.22],
      [1.14, 8.32],
      [3.49, 4.76],
      "panel",
      0.06,
      "along",
    );
    box(
      "secondary",
      [x, x + 0.22],
      [1.14, 7.8],
      [4.7, 5.18],
      "rail",
      0.06,
      "along",
    );
  }
  // The projector above the side door is carried on a level saddle.
  box(
    "secondary",
    [16.85, 18.15],
    [7.95, 9.05],
    [4.48, 5.56],
    "panel",
    0.12,
    "across",
  );
  box("primary", [16.86, 18.14], [7.95, 9.05], [5.48, 5.64], "rail");
  box(
    "glass",
    [8.29, 25.71],
    [centre - half, centre + half],
    [5.48, 5.53],
    "plain",
    0,
  );
  for (const x of ribbed
    ? [8.54, 13.15, 20.85, 25.46]
    : [8.45, 11.4, 14.4, 19.6, 22.6, 25.55]) {
    const w = ribbed ? 0.47 : 0.105;
    box(
      ribbed ? "primary" : "metal",
      [x - w, x + w],
      [centre - rail, centre + rail],
      [5.4, ribbed ? 6.13 : 5.73],
      "block",
      0.055,
    );
  }
  // Low, armoured cooling bank opposite the hall. Its intake stays below
  // the crane roof. The projector has its own lane along the outside.
  for (const side of [-1, 1]) {
    const y = -centre + side * 2.18;
    slope(
      "along",
      ribbed ? "primary" : "secondary",
      [7.6, 26.4],
      [y + side * 1.04, 3.15],
      [y, 4.17],
      0.52,
    );
    box("secondary", [7.55, 26.45], [y - 0.26, y + 0.26], [3.27, 4.22], "rail");
    for (const x of ribbed ? [8.5, 13.15, 20.85, 25.5] : [9, 17, 25]) {
      box(
        "accent",
        [x - 0.46, x + 0.46],
        [y - 0.37, y + 0.37],
        [3.53, 4.34],
        "block",
      );
    }
  }
  for (const [x, u] of [
    [5.55, 7.65],
    [28, 26.35],
  ]) {
    slope(
      "across",
      "secondary",
      [-7.74, -3.26],
      [x, 3.23],
      [u, 4.08],
      0.64,
      "vent",
    );
  }
  for (const [a, b] of [
    [7.65, 12.6],
    [12.69, 15.15],
    [15.24, 18.76],
    [18.85, 21.31],
    [21.4, 26.35],
  ]) {
    const mid = a === 15.24;
    box("dark", [a, b], [-7.45, -3.55], [3.08, 3.88], "plain");
    box(
      mid ? "accent" : ribbed ? "secondary" : "primary",
      [a, b],
      [-7.46, -3.54],
      [3.78, 4.05],
      mid ? "panel" : "plate",
      0.19,
    );
    if (!mid)
      for (const y of [-6.35, -4.65]) {
        box(
          "dark",
          [a + 0.24, b - 0.24],
          [y - 0.68, y + 0.68],
          [4, 4.12],
          "intake",
          0.12,
        );
        for (let x = a + 0.41; x < b - 0.35; x += 0.36)
          box(
            "metal",
            [x, x + 0.105],
            [y - 0.57, y + 0.57],
            [4.08, 4.18],
            "plain",
            0.025,
          );
      }
  }
}

// Cut the same shoulders across the cargo door. The section isolates the
// port hold, so nothing further aft or on the opposite hold can mask it.
function section(built: BuiltStructure, version: Variant) {
  const { box } = plates(built);
  if (version) shoulders(built, version);
  else {
    box("primary", [7, 27], [1, 10], [2.69, 2.98], "plate");
    box("secondary", [8, 26], [3, 8], [2.98, 3.24], "cargo");
  }
  built.layers = built.layers.flatMap((l) => {
    const { low, high } = layerBounds(l),
      cut = units(16);
    if (
      high[0] <= cut ||
      low[0] > units(21) ||
      high[1] <= 0 ||
      (low[1] > units(7.9) && low[2] > units(4.42) && l.axis !== "along")
    )
      return [];
    if (low[0] >= cut) return [l];
    if (l.axis === "along") return [{ ...l, from: cut }];
    return [
      { ...l, points: l.points.map(([x, y]): Pt2 => [Math.max(x, cut), y]) },
    ];
  });
  const wall = version ? 3.41 : 2.72;
  box("secondary", [16, 22], [0.78, 10.22], [-0.51, 0], "rail");
  for (let i = 1; i < 10; i++) {
    box("metal", [16, 22], [i + 0.01, i + 0.99], [0, 0.08], "floor", 0.03);
    box(
      "secondary",
      [16.04, 22],
      [i + 0.05, i + 0.95],
      [-0.85, -0.51],
      "low",
      0.04,
      "along",
    );
  }
  for (const y of [1, 10]) {
    box("secondary", [16, 21.92], [y - 0.17, y + 0.17], [-0.57, wall], "wall");
    box(
      "primary",
      [16, 22],
      [y - 0.19, y + 0.19],
      [0.3, wall - 0.25],
      "panel",
      0.08,
      "along",
    );
    box("accent", [16, 22], [y - 0.21, y + 0.21], [0.65, 0.86], "rail", 0.02);
  }
  for (let i = 0; i < 3; i++) {
    const y = 1 + i * 3;
    box(
      "secondary",
      [21.4, 21.6],
      [y, y + 3],
      [0.08, wall],
      "bay",
      0.08,
      "along",
    );
    box(
      "primary",
      [21.32, 21.41],
      [y + 0.14, y + 2.86],
      [0.65, 2.55],
      "wall",
      0.07,
      "along",
    );
    box(
      "emit_b",
      [21.28, 21.34],
      [y + 0.6, y + 2.4],
      [2.31, 2.4],
      "plain",
      0.02,
    );
  }
  if (version) {
    box("dark", [21.4, 21.59], [1.25, 9.75], [3.2, 4.18], "bay", 0.06, "along");
    box(
      "secondary",
      [21.4, 21.6],
      [1.12, 3.1],
      [4.13, 5.17],
      "bay",
      0.06,
      "along",
    );
    box(
      "emit_a",
      [21.3, 21.42],
      [3.25, 7.75],
      [4.62, 4.71],
      "plain",
      0.02,
      "along",
    );
    box(
      "secondary",
      [21.39, 21.6],
      [2.6, 8.4],
      [4.16, 5.53],
      "bay",
      0.05,
      "along",
    );
  }
}

async function equipment(scene: Scene, raised: boolean, cut = true) {
  const plan = freighterHall(),
    geometry = createStationGeometry(
      stationRoomRow(
        plan,
        plan.rooms.find((r) => r.id === "hp")!,
      ),
    );
  const rows: StationFurnishRow[] = [
    ["crate.store", 17, 17.76, 0.08, 0],
    ["crate.store", 18.6, 17.76, 0.08, 0],
  ];
  const hook = 2.04,
    rail = CRANE_RAIL_M,
    trolley = rail + 0.54;
  if (raised) {
    if (!cut)
      for (const x of [10, 11.1, 13.6, 20.3, 21.4, 23.6, 24.7]) {
        rows.push(
          ["crate.store", x, 14.7, 0.08, 0],
          ["crate.store", x, 15.85, 0.08, 0],
        );
        if (x > 20) rows.push(["crate.store", x, 14.7, 0.93, 0]);
      }
    rows.push(
      ...overheadRows(plan, "hp").filter(([, x]) => !cut || x >= 16),
      ["crane.truck", 17, 13, rail, 0],
      ["crane.truck", 17, 19, rail, 0],
      ["crane.trolley", 17, 15.55, trolley, 90],
      ["crane.grab", 17, 15.55, hook, 0],
      ["crane.rope", 17, 15.55, hook + 0.4, 0],
      ["crate.store", 17, 15.55, hook - CRANE_CRATE_M.high, 0],
    );
    for (let i = 0; i < 6; i++)
      rows.push(["crane.girder.1", 17, 13.5 + i, rail, 90]);
  }
  const kit = createStationKit(
    await Promise.all(
      [...new Set(rows.map(([id]) => id))].map(async (id) => {
        const piece = await stationFurnishPiece(id);
        if (!piece) throw Error(id);
        return piece;
      }),
    ),
    stationFurnishRow,
  );
  for (const [id, x, y, z, deg] of rows) {
    const sink = geometry.at(
      x,
      y - 10 + (id.startsWith("gantry.") ? 0.38 : 0),
      z,
      (deg * Math.PI) / 180,
    );
    const painted = {
      ...sink,
      mesh: (part: Parameters<typeof sink.mesh>[0]) =>
        sink.mesh({
          ...part,
          palette:
            part.palette ??
            stationFurnishRow(z > 1 ? "cargo:amber" : "cargo:white"),
        }),
    };
    kit.stamp(
      id === "crate.store" ? { ...sink, at: () => painted } : sink,
      id,
      0,
      0,
      0,
      0,
      id === "crane.rope"
        ? { stretch: [1, 1, trolley + 0.1 - hook - 0.4] }
        : {},
    );
  }
  geometry.light([], 0.83);
  const mesh = geometry.build("load", scene)!;
  mesh.material = createStationMaterials(
    scene,
    plan,
    stationFurnishPaintSets(),
    "federation",
  ).solid;
  mesh.position.set(oy, 0, ox);
  mesh.rotation.y = Math.PI / 2;
  return mesh;
}

export async function study(scene: Scene) {
  const original = scene.meshes.filter((m) => m.isEnabled());
  const hull = original.filter((m) => m.name.startsWith("ship-structure:"));
  // The static projector and its rotating lens are batched with other
  // equipment. Lift only their vertices, in this disposable review scene.
  const liftProjector = () => {
    for (const m of original) {
      if (!m.name.startsWith("authored-study") && m.name !== "helm-finishes")
        continue;
      const p = m.getVerticesData("position")?.slice();
      if (!p) continue;
      let changed = false;
      for (let i = 0; i < p.length; i += 3) {
        if (
          Math.abs(p[i] + 8.5) > 0.53 ||
          Math.abs(p[i + 2] - 4) > 0.53 ||
          p[i + 1] < 2.6
        )
          continue;
        p[i + 1] += 2.94;
        changed = true;
      }
      if (changed) m.setVerticesData("position", p);
    }
  };
  let lifted = false;
  const root = new TransformNode("study", scene);
  const feet = new TransformNode("scale", scene);
  feet.position.set(oy - 3.96, 0.08, ox - 17);
  feet.rotation.y = 2.33;
  const body = await createVoxelCrewVisual(scene, feet, undefined, {
    mannequin: true,
  });
  const outfit = createVoxelCrewOutfit(scene, body);
  const worn = {
    hairStyle: "hair.bun" as const,
    hair: "#302329",
    equippedComponents: {
      uniform: "wardrobe-basic-jumpsuit",
      boots: "wardrobe-basic-deck-boots",
    },
  };
  body.customize(worn);
  outfit.apply(worn);
  while (outfit.pending || !body.face.ready)
    await new Promise((done) => setTimeout(done, 50));
  const crane = await equipment(scene, true),
    cargo = await equipment(scene, false),
    full = await equipment(scene, true, false);
  let current: ReturnType<typeof createShipStructure> | undefined;
  let glass: typeof current;
  return async (version: Variant, cut: boolean) => {
    glass?.dispose();
    current?.dispose();
    for (const m of original) m.setEnabled(!cut);
    for (const m of hull) m.setEnabled(!cut && !version);
    feet.setEnabled(cut);
    crane.setEnabled(!!version && cut);
    full.setEnabled(!!version && !cut);
    cargo.setEnabled(!version && cut);
    if (!version && !cut) return;
    if (version && !lifted) {
      liftProjector();
      lifted = true;
    }
    const built = planShipStructure(scene, doc, catalog, "flight", {}).build();
    if (cut) {
      built.layers = [];
      section(built, version);
    } else {
      openHatch(built);
      shoulders(built, version);
      const { box } = plates(built);
      for (let x = 7; x < 27; x += 2) {
        box("dark", [x, x + 1.98], [1, 10], [-0.16, 0.08], "deck", 0.04);
        for (const y of [4, 6.95])
          box(
            "accent",
            [x + 0.1, x + 1.9],
            [y, y + 0.075],
            [0.08, 0.11],
            "plain",
            0.01,
          );
      }
    }
    const controls = { state: "running", paused: true } as const;
    const panes = built.layers.filter(
      (l) => l.part === "hall.plain" && l.role === "glass",
    );
    built.layers = built.layers.filter((l) => !panes.includes(l));
    current = createShipStructure(scene, root, doc, catalog, "flight", {
      built,
      controls,
      drawn: await panelSkins(built),
    });
    if (panes.length) {
      glass = createShipStructure(scene, root, doc, catalog, "flight", {
        built: { ...built, layers: panes },
        controls,
      });
      for (const mesh of glass.meshes) mesh.material!.alpha = 0.29;
    }
  };
}
