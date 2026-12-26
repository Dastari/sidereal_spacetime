import { plainPartId } from "@sidereal/content/technology";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { SHIP_GUN_FOOT_M } from "./gun-kit/pieces";
import { buildWhenQuiet } from "./shader-keeping";
import { setMeshRole } from "./mesh-roles";

/** A launcher of a ship that is not full. */
export type LoadedTubes = {
  shipId: string;
  mountId: string;
  /** The tubes with a missile, the first in the lowest bit. */
  mask: number;
};

// Drawn by scripts/art_library/gun_kit/light.py `missiles`, in tile widths:
// boxes that look up, each with two tubes side by side and two one above the other.
const TILT = 0.56,
  MIDDLE = 0.62,
  /** Just outside the nose of a missile and inside the mouth of its tube. */
  FRONT = 0.3 + 0.0535;
const PODS: Readonly<
  Record<
    string,
    { scale: number; boxes: readonly number[]; half: number; high: number }
  >
> = {
  "missile-pod.sm": { scale: 1, boxes: [0], half: 0.37, high: 0.25 },
  "missile-pod.md": {
    ...{ scale: 2, boxes: [-0.26, 0.26] },
    ...{ half: 0.205, high: 0.275 },
  },
  "missile-pod.lg": {
    ...{ scale: 3, boxes: [-0.325, 0, 0.325] },
    ...{ half: 0.138, high: 0.285 },
  },
};
const known = new Map<string, readonly Matrix[]>();
/** The mouths of a launcher from the foot of its mount, in the order of its places:
 * the upper row from the left, then the lower one. */
export function launcherTubes(component: string): readonly Matrix[] {
  component = plainPartId(component);
  const before = known.get(component);
  if (before) return before;
  const pod = PODS[component],
    tubes: Matrix[] = [];
  if (pod) {
    const { scale, half, high } = pod,
      size = Math.min(half, high) * 0.44 * 0.86 * scale,
      turn = Quaternion.RotationAxis(Vector3.Right(), TILT),
      sin = Math.sin(TILT),
      cos = Math.cos(TILT);
    for (const up of [high / 2, -high / 2])
      for (const box of pod.boxes)
        for (const side of [-half / 2, half / 2])
          tubes.push(
            Matrix.Compose(
              new Vector3(size, size, size),
              turn,
              new Vector3(
                (box + side) * scale,
                (MIDDLE + FRONT * sin + up * cos) * scale + SHIP_GUN_FOOT_M,
                -(FRONT * cos - up * sin) * scale,
              ),
            ),
          );
  }
  known.set(component, tubes);
  return tubes;
}

/** A dark hole that looks along -Z: black in the middle, with a paler edge below. */
function hole(scene: Scene) {
  const mesh = new Mesh("ship.launcher.empty-tubes", scene),
    data = new VertexData(),
    sides = 8,
    positions = [0, 0, 0],
    colors = [0.05, 0.05, 0.05, 1],
    indices: number[] = [];
  for (const [ring, radius] of [0.62, 1].entries())
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2,
        shade = ring ? 0.75 - 0.45 * Math.sin(a) : 0.1;
      positions.push(Math.cos(a) * radius, Math.sin(a) * radius, 0);
      colors.push(shade, shade, shade, 1);
    }
  for (let i = 0; i < sides; i++) {
    const a = 1 + i,
      b = 1 + ((i + 1) % sides);
    indices.push(0, a, b, a, a + sides, b, b, a + sides, b + sides);
  }
  data.positions = positions;
  data.colors = colors;
  data.indices = indices;
  data.applyToMesh(mesh);
  const material = new StandardMaterial(mesh.name, scene);
  material.disableLighting = true;
  material.emissiveColor = new Color3(0.034, 0.038, 0.046);
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  return setMeshRole(mesh, "effect");
}

/** Covers the missile in every tube that has none. A full launcher costs nothing. */
export function createEmptyTubes(scene: Scene) {
  let mesh: Mesh | undefined,
    data = new Float32Array(0),
    count = 0,
    shown = 0;
  const at = new Matrix();
  buildWhenQuiet(scene, () => {
    if (mesh) return [mesh];
    data = Float32Array.from(Matrix.IdentityReadOnly.asArray());
    mesh = hole(scene);
    mesh.thinInstanceSetBuffer("matrix", data, 16, false);
    mesh.setEnabled(false);
    return [mesh];
  });
  return {
    begin() {
      count = 0;
    },
    /** `mount` is the foot of the launcher, turned as it stands. */
    add(component: string, mask: number, mount: Matrix) {
      for (const [i, tube] of launcherTubes(component).entries()) {
        if (mask & (1 << i)) continue;
        if (data.length < (count + 1) * 16) {
          const more = new Float32Array(Math.max(8, count * 2) * 16);
          more.set(data);
          data = more;
          mesh?.thinInstanceSetBuffer("matrix", data, 16, false);
        }
        tube.multiplyToRef(mount, at);
        at.copyToArray(data, 16 * count++);
      }
    },
    /** Whether a mouth was opened or filled. */
    end() {
      const changed = shown !== count;
      shown = count;
      if (count && !mesh) {
        mesh = hole(scene);
        mesh.thinInstanceSetBuffer("matrix", data, 16, false);
      }
      if (!mesh) return changed;
      mesh.setEnabled(count > 0);
      if (!count) return changed;
      mesh.thinInstanceCount = count;
      mesh.thinInstanceBufferUpdated("matrix");
      return changed;
    },
  };
}
