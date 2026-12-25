/**
 * The parts of the five arena drones (#490). The Blender export
 * (`scripts/art_library/station_drones/export.py`) writes one node per part with
 * its pivot and tags, a `<part>.body` mesh whose UVs point at a paint slot and a
 * `<part>.light` mesh for the light that tells what comes next, and both again for
 * the far view. Until the file has loaded the same parts are plain solids.
 */
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { DroneType } from "@sidereal/sim/drones";

export const PAINT_SLOTS = [
  "primary",
  "secondary",
  "trim",
  "metal",
  "dark",
  "accent",
  "emit_a",
  "emit_b",
] as const;
export type PaintSlot = (typeof PAINT_SLOTS)[number];
type Triple = [number, number, number];

export interface DronePart {
  name: string;
  /** Index of the part it hangs on, always earlier in the list. */
  parent: number;
  /** Against its parent; y up, front is -z. */
  pivot: Triple;
  /** spin | tilt | head | gun | guard | brace | shed | wreck */
  tags: readonly string[];
  body?: VertexData;
  light?: VertexData;
  /** The same part with fewer triangles, for a camera far away. */
  far?: { body?: VertexData; light?: VertexData };
}
export interface DroneModel {
  parts: readonly DronePart[];
  muzzle: { part: number; at: Triple };
}

// ------------------------------------------------------------------ stand-ins

/** Boxes of one paint slot each, joined into one mesh. */
function boxes(
  list: readonly { at: Triple; size: Triple; slot: PaintSlot }[],
): VertexData {
  const out = new VertexData(),
    positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (const { at, size, slot } of list) {
    const u = (PAINT_SLOTS.indexOf(slot) + 0.5) / PAINT_SLOTS.length;
    for (let axis = 0; axis < 3; axis++)
      for (const side of [-1, 1]) {
        const base = positions.length / 3;
        for (const [a, b] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          const corner: Triple = [0, 0, 0],
            normal: Triple = [0, 0, 0];
          corner[axis] = side;
          normal[axis] = side;
          corner[(axis + 1) % 3] = a! * side;
          corner[(axis + 2) % 3] = b!;
          for (let k = 0; k < 3; k++)
            positions.push(at[k]! + (corner[k]! * size[k]!) / 2);
          normals.push(...normal);
          uvs.push(u, 0.5);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
  }
  Object.assign(out, { positions, normals, uvs, indices });
  return out;
}
const solid = (at: Triple, size: Triple, slot: PaintSlot = "trim") =>
  boxes([{ at, size, slot }]);

/** A lift ring: four beams around a fan. */
function ring(name: string, at: Triple, r: number, light = true) {
  const t = r * 0.28,
    w = 2 * r;
  return [
    {
      name: `pod.${name}`,
      parent: 0,
      pivot: at,
      tags: ["tilt"],
      body: boxes([
        { at: [0, 0, -r], size: [w, 0.1, t], slot: "metal" },
        { at: [0, 0, r], size: [w, 0.1, t], slot: "metal" },
        { at: [-r, 0, 0], size: [t, 0.1, w], slot: "metal" },
        { at: [r, 0, 0], size: [t, 0.1, w], slot: "metal" },
      ]),
      light: light
        ? solid([0, -0.06, 0], [r * 0.7, 0.02, r * 0.7], "emit_b")
        : undefined,
    },
    {
      name: `fan.${name}`,
      parent: -1,
      pivot: [0, 0, 0] as Triple,
      tags: ["spin"],
      body: solid([0, 0, 0], [w * 0.86, 0.02, 0.05], "dark"),
    },
  ];
}
const HEAD = ["head"],
  GUN = ["gun"],
  SHED = ["shed"];
function standIn(type: DroneType): DroneModel {
  const parts: DronePart[] = [];
  const add = (part: DronePart) => parts.push(part) - 1;
  const rings = (r: number, places: Record<string, Triple>) => {
    for (const [name, at] of Object.entries(places)) {
      const [pod, fan] = ring(name, at, r);
      const parent = add(pod as DronePart);
      add({ ...(fan as DronePart), parent });
    }
  };
  const core = (size: Triple) =>
    add({
      name: "body",
      parent: 0,
      pivot: [0, 0, 0],
      tags: [],
      body: solid([0, 0, 0], size),
    });
  const part = (
    name: string,
    pivot: Triple,
    tags: readonly string[],
    body: VertexData,
    light?: VertexData,
  ) => add({ name, parent: 0, pivot, tags, body, light });
  const eye = (at: Triple, size: Triple) => solid(at, size, "emit_b");
  let gun = 0,
    tip: Triple = [0, 0, -0.5];
  switch (type) {
    case "scout":
      core([0.2, 0.14, 0.5]);
      part(
        "shell",
        [0, 0, 0],
        SHED,
        solid([0, 0.1, 0.02], [0.24, 0.08, 0.5], "metal"),
      );
      part(
        "head",
        [0, -0.02, -0.24],
        HEAD,
        solid([0, 0, -0.05], [0.16, 0.14, 0.12], "dark"),
        eye([0, 0, -0.12], [0.1, 0.08, 0.02]),
      );
      gun = part(
        "gun",
        [0, -0.13, -0.02],
        GUN,
        solid([0, 0, -0.16], [0.05, 0.05, 0.34], "dark"),
      );
      tip = [0, 0, -0.33];
      rings(0.15, { l: [-0.4, 0, 0.09], r: [0.4, 0, 0.09] });
      break;
    case "trooper":
      core([0.34, 0.42, 0.26]);
      part(
        "chest",
        [0, 0, 0],
        SHED,
        solid([0, 0.02, -0.16], [0.38, 0.3, 0.06], "metal"),
      );
      part(
        "head",
        [0, 0.24, -0.06],
        HEAD,
        solid([0, 0.07, 0], [0.24, 0.16, 0.24], "metal"),
        eye([0, 0.07, -0.13], [0.18, 0.05, 0.02]),
      );
      gun = part(
        "gun",
        [0, -0.19, -0.1],
        GUN,
        solid([0, 0, -0.28], [0.08, 0.09, 0.64], "dark"),
      );
      tip = [0, 0, -0.61];
      rings(0.17, { l: [-0.46, 0.06, 0.02], r: [0.46, 0.06, 0.02] });
      break;
    case "shield":
      core([0.3, 0.36, 0.3]);
      part(
        "top",
        [0, 0, 0],
        SHED,
        solid([0, 0.2, 0], [0.32, 0.06, 0.32], "metal"),
      );
      part(
        "guard.c",
        [0, 0, -0.24],
        ["guard"],
        solid([0, 0, -0.04], [0.52, 0.94, 0.08], "metal"),
        eye([0, 0.2, -0.09], [0.2, 0.05, 0.02]),
      );
      part(
        "guard.l",
        [-0.27, 0, -0.23],
        ["guard"],
        solid([-0.18, 0, 0], [0.34, 0.84, 0.08], "metal"),
        eye([-0.3, 0, -0.05], [0.03, 0.4, 0.02]),
      );
      part(
        "guard.r",
        [0.27, 0, -0.23],
        ["guard"],
        solid([0.18, 0, 0], [0.34, 0.84, 0.08], "metal"),
        eye([0.3, 0, -0.05], [0.03, 0.4, 0.02]),
      );
      gun = part(
        "gun",
        [0.2, 0.27, -0.04],
        GUN,
        solid([0, 0, -0.16], [0.06, 0.06, 0.38], "dark"),
      );
      tip = [0, 0, -0.36];
      rings(0.16, { l: [-0.3, 0, 0.26], r: [0.3, 0, 0.26] });
      break;
    case "sniper":
      core([0.2, 0.16, 0.8]);
      part(
        "shell",
        [0, 0, 0],
        SHED,
        solid([0, 0.1, 0.05], [0.24, 0.06, 0.6], "metal"),
      );
      part(
        "head",
        [0, 0.19, -0.02],
        HEAD,
        solid([0, 0, 0], [0.11, 0.11, 0.3], "dark"),
        eye([0, 0, -0.16], [0.09, 0.09, 0.02]),
      );
      gun = part(
        "gun",
        [0, -0.03, -0.1],
        GUN,
        solid([0, 0, -0.58], [0.07, 0.08, 1.16], "metal"),
        eye([0, 0.045, -0.6], [0.03, 0.01, 0.8]),
      );
      tip = [0, 0, -1.17];
      part(
        "brace.l",
        [-0.08, -0.07, -0.2],
        ["brace"],
        solid([-0.06, -0.17, 0], [0.04, 0.34, 0.04]),
      );
      part(
        "brace.r",
        [0.08, -0.07, -0.2],
        ["brace"],
        solid([0.06, -0.17, 0], [0.04, 0.34, 0.04]),
      );
      rings(0.13, { l: [-0.3, 0, 0.45], r: [0.3, 0, 0.45], t: [0, 0, 0.8] });
      break;
    case "brute":
      core([0.9, 0.34, 0.8]);
      part(
        "plate.front",
        [0, 0, 0],
        SHED,
        solid([0, -0.04, -0.46], [0.7, 0.28, 0.1], "metal"),
      );
      part(
        "plate.roof",
        [0, 0, 0],
        ["wreck"],
        solid([0, 0.22, 0.04], [0.78, 0.12, 0.7], "metal"),
      );
      part(
        "head",
        [0, 0.27, -0.27],
        HEAD,
        solid([0, 0.04, -0.1], [0.24, 0.12, 0.2], "metal"),
        eye([0, 0.04, -0.21], [0.18, 0.04, 0.02]),
      );
      gun = part(
        "gun",
        [0.3, -0.21, -0.24],
        GUN,
        solid([0, 0, -0.26], [0.13, 0.13, 0.58], "dark"),
      );
      part(
        "gun.l",
        [-0.3, -0.21, -0.24],
        GUN,
        solid([0, 0, -0.26], [0.13, 0.13, 0.58], "dark"),
      );
      tip = [0, 0, -0.56];
      rings(0.25, {
        bl: [-0.58, 0, 0.56],
        br: [0.58, 0, 0.56],
        fl: [-0.58, 0, -0.56],
        fr: [0.58, 0, -0.56],
      });
      break;
  }
  return { parts, muzzle: { part: gun, at: tip } };
}
const made = new Map<DroneType, DroneModel>();
export function standInModel(type: DroneType) {
  let model = made.get(type);
  if (!model) made.set(type, (model = standIn(type)));
  return model;
}

// --------------------------------------------------------------------- export

/** Reads one exported drone and lets go of the file's own nodes. */
export async function loadDroneModel(
  scene: Scene,
  url: string,
): Promise<DroneModel> {
  const file = await LoadAssetContainerAsync(url, scene);
  try {
    const parts: DronePart[] = [];
    const indexOf = new Map<unknown, number>();
    let muzzle: DroneModel["muzzle"] | undefined;
    // Parents come before their children, in whatever order the file has them.
    const walk = (node: (typeof file.transformNodes)[number]) => {
      const tags = (
        node.metadata as { gltf?: { extras?: { tags?: string } } } | null
      )?.gltf?.extras?.tags;
      const pivot = node.position.asArray() as Triple,
        parent = indexOf.get(node.parent) ?? 0;
      if (node.name === "muzzle") muzzle = { part: parent, at: pivot };
      else if (tags !== undefined) {
        indexOf.set(node, parts.length);
        const mesh = (kind: string) => {
          const m = node
            .getChildMeshes(true)
            .find((c) => c.name === `${node.name}.${kind}`) as Mesh | undefined;
          return m && VertexData.ExtractFromMesh(m, true, true);
        };
        parts.push({
          name: node.name,
          parent,
          pivot,
          tags: tags.split(" ").filter(Boolean),
          body: mesh("body"),
          light: mesh("light"),
          far: { body: mesh("body1"), light: mesh("light1") },
        });
      }
      // The body is the first part: what hangs on nothing else moves with it, not with an arm.
      for (const child of node
        .getChildTransformNodes(true)
        .sort((a, b) => +(b.name === "body") - +(a.name === "body")))
        walk(child);
    };
    for (const node of file.rootNodes) walk(node as never);
    if (!parts.length || !muzzle) throw Error(`${url} is not a drone model`);
    return { parts, muzzle };
  } finally {
    file.dispose();
  }
}
