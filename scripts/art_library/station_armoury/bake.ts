/**
 * Everything the armoury shows, as one small file: npx tsx bake.ts [look ...] [--picture x.ppm]
 *
 * Each gun, tool, figure in its set and drone is put together by the game's own
 * loaders, in its own colours, then simplified and written with its colours in
 * the points. The room draws them all in a few meshes, however many there are.
 * Run it again when items are added or their models change; the armoury's test
 * says so, for each model carries a fingerprint of what it was made from.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF/2.0";
import { Logger } from "@babylonjs/core/Misc/logger";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { MeshoptSimplifier } from "meshoptimizer";
import { CREW_STUDY, crewStudyPartFile } from "@sidereal/content/crew-study";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import {
  inventoryDefinition,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import { armouryLooks, type ArmouryLook } from "@sidereal/content/gear-sets";
import { wornModel } from "@sidereal/content/item-models";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import {
  flightlinePaint,
  loadFlightlinePart,
} from "../../../packages/render/src/crew/crew-flightline";
import { studyMaterials } from "../../../packages/render/src/crew/crew-study-materials";
import { createVoxelCrewVisual } from "../../../packages/render/src/crew/voxel-crew";
import { createVoxelCrewOutfit } from "../../../packages/render/src/crew/voxel-crew-outfit";
import { loadWornItem } from "../../../packages/render/src/crew/worn-item-view";
import { studyItemPalette } from "../../../packages/render/src/crew/voxel-held-item";
import { createVoxelItemVisual } from "../../../packages/render/src/equipment/voxel-items";
import { groundItemMeshUrl } from "../../../packages/render/src/ground-items";
import {
  loadDroneModel,
  PAINT_SLOTS,
} from "../../../packages/render/src/station-drones/model";
import { DRONE_PAINT } from "../../../packages/render/src/station-drones/paint";
import { DRONE_ACCENT } from "../../../packages/render/src/station-drones/view";
import { bake } from "../../../packages/render/src/station-shops/bake";
import { outside, picture, type Shape } from "./raster";
import { armourySources } from "./sources";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = {
  near: resolve(ROOT, "assets/runtime/station/armoury-r001/goods.glb"),
  far: resolve(ROOT, "assets/runtime/station/armoury-far-r001/goods.glb"),
};
/** Step of the written points: an eighth of a millimetre. */
const UNIT_M = 1 / 8192;
/** Triangles a thing may have. Near: about what is still seen when the player has
 * zoomed in. Far: what is left of that at the usual height of the camera, where
 * a long gun is 60 dots long and a figure 80 high. */
const BUDGET = {
    near: { long: 800, small: 340, part: 340, figure: 1200, drone: 2200 },
    far: { long: 320, small: 150, part: 150, figure: 620, drone: 900 },
  },
  /** Eight to a rack, a hundred in one look. */
  UNIQUE_BUDGET = { near: 560, far: 280 };

// ------------------------------------------------------ the game's files

const bytes = (url: string) => {
  const path = decodeURIComponent(url.split("?")[0]!);
  return new Uint8Array(
    readFileSync(resolve(ROOT, path.replace(/^\/assets\//, "assets/runtime/"))),
  );
};
const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
SceneLoader.LoadAssetContainerAsync = (root, file, ...rest) =>
  load("", typeof file === "string" ? bytes(`${root}${file}`) : file, ...rest);
globalThis.fetch = (async (url: string) =>
  new Response(bytes(String(url)))) as typeof fetch;

// Without a screen the engine warns about every skeleton.
Logger.LogLevels = Logger.ErrorLogLevel;
const engine = new NullEngine(),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
scene.activeCamera = new FreeCamera("eye", new Vector3(0, 1, -5), scene);
const finishes = {
  lit: new PBRMaterial("lit", scene),
  glow: new PBRMaterial("glow", scene),
};

// -------------------------------------------------------------- the models

type Model = Partial<Record<"lit" | "glow", Shape>>;

const solids = (meshes: readonly unknown[]) =>
  meshes.filter(
    (m): m is Mesh =>
      m instanceof Mesh && m.isEnabled() && m.getTotalVertices() > 0,
  );
/** The baked meshes of a thing, taken out of the scene again. */
function shapes(parts: readonly Mesh[]): Model {
  const out: Model = {};
  for (const mesh of parts) {
    const data = VertexData.ExtractFromMesh(mesh, true, true);
    out[mesh.name.endsWith(":glow") ? "glow" : "lit"] = {
      positions: Float32Array.from(data.positions!),
      normals: Float32Array.from(data.normals!),
      colors: Float32Array.from(data.colors!),
      indices: Uint32Array.from(data.indices!),
    };
    mesh.dispose();
  }
  return out;
}

const BARE = {
  figure: true as const,
  bodyType: "male" as const,
  skin: "#B9BECB",
  hair: "#302329",
  hairStyle: "none" as const,
};
/** The crew body, plain and pale, in a set over plain work clothes. */
async function figure(items: readonly InventoryDefinition[]) {
  const look = {
    ...BARE,
    equippedComponents: {
      uniform: "wardrobe-basic-jumpsuit",
      boots: "wardrobe-basic-deck-boots",
      ...Object.fromEntries(
        items.flatMap((d) => (d.equipSlot ? [[d.equipSlot, d.id]] : [])),
      ),
    } as Record<string, string>,
  };
  const stage = new TransformNode("fitting", scene);
  const crew = await createVoxelCrewVisual(scene, stage, undefined, {
    shared: true,
    mannequin: true,
  });
  crew.customize(look);
  const outfit = createVoxelCrewOutfit(scene, crew);
  outfit.apply(look);
  for (let steady = 0, n = 0; steady < 3; n++) {
    if (n > 3000) throw Error("the clothes never arrived");
    scene.render();
    steady = !outfit.pending && crew.face.ready ? steady + 1 : 0;
    await new Promise((next) => setTimeout(next, 2));
  }
  const textured = (m: Mesh) =>
    m.material instanceof PBRMaterial && !!m.material.albedoTexture;
  const { parts } = bake(
    "figure",
    solids(crew.root.getChildMeshes(false)).filter(
      (m) => m.isVisible && !textured(m),
    ),
    finishes,
    scene,
    // The body looks to -Z, the visitor stands at +Z.
    { origin: Matrix.RotationY(Math.PI) },
  );
  const out = shapes(parts);
  outfit.dispose();
  crew.dispose();
  stage.dispose();
  return out;
}

async function thing(d: InventoryDefinition) {
  const place = new TransformNode("thing", scene);
  const worn = d.wardrobeId
    ? crewWardrobeItem(d.wardrobeId)?.study?.id
    : undefined;
  let done = () => {};
  if (worn && CREW_STUDY.parts[worn]) {
    const { palette = {}, families } = CREW_STUDY.parts[worn]!;
    const asset = await loadFlightlinePart(
      scene,
      crewStudyPartFile(worn, false)!.file,
    );
    for (const mesh of asset.meshes)
      if (mesh instanceof Mesh) flightlinePaint(mesh)?.(palette);
    studyMaterials(asset.materials, palette, families);
    asset.addAllToScene();
    for (const node of asset.rootNodes) node.parent = place;
    done = () => asset.dispose();
  } else if (d.crewItemId) {
    // As in the hand, with the item's own colours.
    const key = `item.${d.crewItemId === "medkit" ? "med_kit" : d.crewItemId.replace(/-/g, "_")}`;
    const visual = await createVoxelItemVisual(scene, place, d.crewItemId);
    visual.setPalette(studyItemPalette({} as never, visual.item));
    done = () => visual.dispose();
  } else if (wornModel(d)) {
    // The field pack: the part that is worn, in the colours it has by itself.
    const { asset, root } = await loadWornItem(scene, d, wornModel(d)!);
    root.parent = place;
    done = () => asset.dispose();
  } else {
    const url = groundItemMeshUrl(d);
    if (!url) return undefined;
    const asset = await SceneLoader.LoadAssetContainerAsync(
      "",
      url,
      scene,
      undefined,
      ".glb",
    );
    asset.addAllToScene();
    for (const node of asset.rootNodes) node.parent = place;
    done = () => asset.dispose();
  }
  const { parts } = bake(
    "thing",
    solids(place.getChildMeshes(false)),
    finishes,
    scene,
    { profile: !d.wardrobeId, turned: !!d.wardrobeId },
  );
  const out = shapes(parts);
  done();
  place.dispose();
  return out;
}

async function drone(type: DroneType): Promise<Model> {
  const file = bytes(`/assets/station/drones-r001/${type}.glb`);
  const { parts } = await loadDroneModel(
    scene,
    `data:model/gltf-binary;base64,${Buffer.from(file).toString("base64")}`,
  );
  const at: Vector3[] = [],
    lit: VertexData[] = [],
    glow: VertexData[] = [];
  const paint = PAINT_SLOTS.map((slot) =>
    Color3.FromHexString(
      slot === "accent" || slot === "emit_b"
        ? DRONE_ACCENT[type]
        : DRONE_PAINT[slot],
    ).toLinearSpace(),
  );
  for (const [i, part] of parts.entries()) {
    const own = Vector3.FromArray(part.pivot);
    at.push(i ? at[part.parent]!.add(own) : own);
    for (const [data, into] of [
      [part.far?.body ?? part.body, lit],
      [part.far?.light ?? part.light, glow],
    ] as const) {
      if (!data?.positions) continue;
      const some = new VertexData();
      some.positions = data.positions.slice() as number[];
      some.normals = data.normals!.slice() as number[];
      some.indices = data.indices!.slice() as number[];
      some.colors = Array.from(
        { length: data.positions.length / 3 },
        (_, v) => {
          const slot = Math.floor(data.uvs![v * 2]! * PAINT_SLOTS.length),
            { r, g, b } = paint[slot] ?? paint[0]!;
          return [r, g, b, 1];
        },
      ).flat();
      // It looks to -Z, the visitor stands at +Z.
      some.transform(
        Matrix.Translation(at[i]!.x, at[i]!.y, at[i]!.z).multiply(
          Matrix.RotationY(Math.PI),
        ),
      );
      into.push(some);
    }
  }
  const whole = (list: VertexData[]): Shape | undefined => {
    const [first, ...rest] = list;
    if (!first) return undefined;
    const all = rest.length ? first.merge(rest, true) : first;
    return {
      positions: Float32Array.from(all.positions!),
      normals: Float32Array.from(all.normals!),
      colors: Float32Array.from(all.colors!),
      indices: Uint32Array.from(all.indices!),
    };
  };
  return { lit: whole(lit), glow: whole(glow) };
}

// ---------------------------------------------------------------- simpler

/** One point for each different place, side and colour; faces turned outwards. */
function tidy({ positions, normals, colors, indices }: Shape): Shape {
  const seen = new Map<string, number>(),
    p: number[] = [],
    n: number[] = [],
    c: number[] = [];
  const to = Array.from({ length: positions.length / 3 }, (_, i) => {
    const row = [
      ...positions.subarray(i * 3, i * 3 + 3),
      ...normals.subarray(i * 3, i * 3 + 3),
      ...colors.subarray(i * 4, i * 4 + 3),
    ];
    const key = row.map((v, k) => Math.round(v * (k < 3 ? 1e4 : 60))).join();
    let at = seen.get(key);
    if (at === undefined) {
      seen.set(key, (at = p.length / 3));
      p.push(...row.slice(0, 3));
      n.push(...row.slice(3, 6));
      c.push(...row.slice(6), 1);
    }
    return at;
  });
  const faces: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) => to[indices[i + k]!]!) as [
      number,
      number,
      number,
    ];
    if (a === b || b === d || a === d) continue;
    const v = (k: number) => Vector3.FromArray(p, k * 3);
    const face = Vector3.Cross(v(b).subtract(v(a)), v(d).subtract(v(a)));
    const out = Vector3.FromArray(n, a * 3)
      .add(Vector3.FromArray(n, b * 3))
      .add(Vector3.FromArray(n, d * 3));
    faces.push(...(Vector3.Dot(face, out) < 0 ? [a, d, b] : [a, b, d]));
  }
  return {
    positions: Float32Array.from(p),
    normals: Float32Array.from(n),
    colors: Float32Array.from(c),
    indices: Uint32Array.from(faces),
  };
}
function simpler(shape: Shape, triangles: number): Shape {
  const count = shape.positions.length / 3;
  const extra = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    extra.set(shape.normals.subarray(i * 3, i * 3 + 3), i * 6);
    extra.set(shape.colors.subarray(i * 4, i * 4 + 3), i * 6 + 3);
  }
  const [kept] = MeshoptSimplifier.simplifyWithAttributes(
    shape.indices,
    shape.positions,
    3,
    extra,
    6,
    [0.15, 0.15, 0.15, 0.6, 0.6, 0.6],
    null,
    Math.min(shape.indices.length, triangles * 3),
    0.08,
    ["Permissive", "Prune"],
  );
  const [remap, unique] = MeshoptSimplifier.compactMesh(kept);
  const take = (from: Float32Array, size: number) => {
    const to = new Float32Array(unique * size);
    remap.forEach((at, i) => {
      if (at < unique)
        to.set(from.subarray(i * size, i * size + size), at * size);
    });
    return to;
  };
  // compactMesh rewrites the indices in place.
  return tidy(
    crisp({
      positions: take(shape.positions, 3),
      normals: take(shape.normals, 3),
      colors: take(shape.colors, 4),
      indices: kept,
    }),
  );
}
/** Where a face no longer lies the way its points say, it gets points of its
 * own: a block stays a block instead of looking torn. */
function crisp(shape: Shape): Shape {
  const p = [...shape.positions],
    n = [...shape.normals],
    c = [...shape.colors];
  const indices = shape.indices.slice();
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) =>
      Vector3.FromArray(p, indices[i + k]! * 3),
    ) as [Vector3, Vector3, Vector3];
    const face = Vector3.Cross(b.subtract(a), d.subtract(a)).normalize();
    for (let k = 0; k < 3; k++) {
      const v = indices[i + k]!;
      if (Vector3.Dot(face, Vector3.FromArray(n, v * 3)) > 0.8) continue;
      indices[i + k] = p.length / 3;
      p.push(...p.slice(v * 3, v * 3 + 3));
      n.push(face.x, face.y, face.z);
      c.push(...c.slice(v * 4, v * 4 + 4));
    }
  }
  return {
    positions: Float32Array.from(p),
    normals: Float32Array.from(n),
    colors: Float32Array.from(c),
    indices,
  };
}

// --------------------------------------------------------------- the file

function glb(models: ReadonlyMap<string, Model>) {
  const sources = armourySources();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const views: object[] = [],
    accessors: object[] = [],
    meshes: object[] = [],
    nodes: object[] = [];
  const add = (
    data: ArrayBufferView,
    stride: number | undefined,
    accessor: object,
  ) => {
    const raw = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    views.push({
      buffer: 0,
      byteOffset: length,
      byteLength: raw.length,
      ...(stride ? { byteStride: stride } : {}),
    });
    chunks.push(raw);
    length += raw.length;
    const pad = (4 - (length % 4)) % 4;
    if (pad) chunks.push(new Uint8Array(pad));
    length += pad;
    accessors.push({ bufferView: views.length - 1, ...accessor });
    return accessors.length - 1;
  };
  for (const [id, model] of models) {
    const primitives = (["lit", "glow"] as const).flatMap((kind) => {
      const shape = model[kind];
      if (!shape?.indices.length) return [];
      const count = shape.positions.length / 3;
      const places = new Int16Array(count * 4),
        low = [32767, 32767, 32767],
        high = [-32768, -32768, -32768];
      shape.positions.forEach((v, i) => {
        const n = Math.round(v / UNIT_M),
          k = i % 3;
        places[Math.floor(i / 3) * 4 + k] = n;
        low[k] = Math.min(low[k]!, n);
        high[k] = Math.max(high[k]!, n);
      });
      const normals = new Int8Array(count * 4),
        colors = new Uint8Array(count * 4).fill(255);
      for (let i = 0; i < count; i++)
        for (let k = 0; k < 3; k++) {
          normals[i * 4 + k] = Math.round(shape.normals[i * 3 + k]! * 127);
          // The root of the colour, so that dark tones keep their steps.
          colors[i * 4 + k] = Math.round(
            Math.sqrt(Math.min(1, Math.max(0, shape.colors[i * 4 + k]!))) * 255,
          );
        }
      return [
        {
          material: kind === "lit" ? 0 : 1,
          attributes: {
            POSITION: add(places, 8, {
              componentType: 5122,
              count,
              type: "VEC3",
              min: low,
              max: high,
            }),
            NORMAL: add(normals, 4, {
              componentType: 5120,
              normalized: true,
              count,
              type: "VEC3",
            }),
            COLOR_0: add(colors, undefined, {
              componentType: 5121,
              normalized: true,
              count,
              type: "VEC4",
            }),
          },
          indices: add(Uint16Array.from(shape.indices), undefined, {
            componentType: 5123,
            count: shape.indices.length,
            type: "SCALAR",
          }),
        },
      ];
    });
    nodes.push({
      name: id,
      mesh: meshes.length,
      scale: [UNIT_M, UNIT_M, UNIT_M],
      extras: { source: sources[id] },
    });
    meshes.push({ name: id, primitives });
  }
  const head = Buffer.from(
    JSON.stringify({
      asset: { version: "2.0", generator: "station_armoury/bake.ts" },
      extensionsUsed: ["KHR_mesh_quantization"],
      extensionsRequired: ["KHR_mesh_quantization"],
      scene: 0,
      scenes: [{ nodes: nodes.map((_, i) => i) }],
      nodes,
      meshes,
      materials: [{ name: "lit" }, { name: "glow" }],
      accessors,
      bufferViews: views,
      buffers: [{ byteLength: length }],
    }),
  );
  const json = Buffer.concat([
    head,
    Buffer.alloc((4 - (head.length % 4)) % 4, 0x20),
  ]);
  const u32 = (...v: number[]) => Buffer.from(Uint32Array.from(v).buffer);
  return Buffer.concat([
    u32(0x46546c67, 2, 28 + json.length + length),
    u32(json.length, 0x4e4f534a),
    json,
    u32(length, 0x004e4942),
    ...chunks,
  ]);
}

// ------------------------------------------------------------------ all of it

async function model(look: ArmouryLook) {
  const items = look.entries[0]!.items.map((id) => inventoryDefinition(id)!);
  return look.as === "figure" ? figure(items) : thing(items[0]!);
}
await MeshoptSimplifier.ready;
const args = process.argv.slice(2);
/** --picture FILE.ppm: also draw what was made. */
const at = args.indexOf("--picture"),
  paint = at < 0 ? undefined : args.splice(at, 2)[1];
const only = args;
type Far = "near" | "far";
const BOTH: readonly Far[] = ["near", "far"];
const jobs: [string, Record<Far, number>, () => Promise<Model | undefined>][] =
  [
    ...armouryLooks().map((look): (typeof jobs)[number] => [
      look.id,
      look.faction
        ? UNIQUE_BUDGET
        : { near: BUDGET.near[look.as], far: BUDGET.far[look.as] },
      () => model(look),
    ]),
    ...(Object.keys(DRONES) as DroneType[]).map(
      (type): (typeof jobs)[number] => [
        `drone:${type}`,
        { near: BUDGET.near.drone, far: BUDGET.far.drone },
        () => drone(type),
      ],
    ),
  ];
const made = {
  near: new Map<string, Model>(),
  far: new Map<string, Model>(),
};
const total = { near: 0, far: 0 };
for (const [id, budget, make] of jobs) {
  if (only.length && !only.some((o) => id.includes(o))) continue;
  const raw = await make();
  if (!raw?.lit && !raw?.glow) {
    console.log(`${id}: no model`);
    continue;
  }
  const kinds = (["lit", "glow"] as const).filter((kind) => raw[kind]);
  const seen = outside(kinds.map((kind) => tidy(raw[kind]!)));
  const count = (list: readonly Shape[]) =>
    list.reduce((n, { indices }) => n + indices.length / 3, 0);
  const full = count(kinds.map((kind) => raw[kind]!)),
    open = count(seen);
  const now = BOTH.map((far) => {
    const small: Model = {};
    kinds.forEach((kind, i) => {
      const share = Math.max(12, (budget[far] * count([seen[i]!])) / open);
      small[kind] = simpler(seen[i]!, Math.round(share));
    });
    const n = count(Object.values(small));
    total[far] += n;
    made[far].set(id, small);
    return n;
  });
  console.log(
    `${id}: ${full} -> ${open} seen -> ${now.join(" near, ")} far triangles`,
  );
}
if (paint)
  writeFileSync(
    paint,
    picture(
      BOTH.flatMap((far) =>
        [...made[far].values()].map((m) => Object.values(m) as Shape[]),
      ),
    ),
  );
for (const far of BOTH) {
  const file = glb(made[far]);
  if (only.length) console.log("nothing written: only some were asked for");
  else {
    mkdirSync(dirname(OUT[far]), { recursive: true });
    writeFileSync(OUT[far], file);
  }
  console.log(
    `${far}: ${made[far].size} models, ${total[far]} triangles, ${file.length} bytes`,
  );
}
process.exit(0);
