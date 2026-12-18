import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { AIRLOCK_FLIGHT_HEIGHT_M, DOOR_FLOOR_M } from "../prefab-ship/doors";

/** Only accepted docked pairs with both hatch centres in the viewer's frame. */
export interface EvaCollarSceneState {
  id: string;
  a: { localX: number; localY: number };
  b: { localX: number; localY: number };
  pressurized: boolean;
  widthM: number;
}

const gasket = 0x242840;
const steel = 0x67748e;
const rim = 0xbac7d9;
const hazard = 0xffb241;

/** Sweep an open passage around the clear hatch. Z runs from 0 to 1 so
 * extension, rotation and translation change only the placement transform.
 * Baked facet shading and seal strips keep the whole sleeve in one draw. */
function sleeve(width: number, pressurized: boolean) {
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [];
  const half = width / 2;
  const height = AIRLOCK_FLIGHT_HEIGHT_M;
  const light = pressurized ? 0x69faff : 0xff7136;
  function ring(r: number) {
    const x = half + r,
      top = height + r,
      cut = 0.12 + 0.45 * r;
    return [
      [-x + cut, top],
      [x - cut, top],
      [x, top - cut],
      [x, cut - r],
      [x - cut, -r],
      [-x + cut, -r],
      [-x, cut - r],
      [-x, top - cut],
    ];
  }
  const shade = [1, 0.87, 0.67, 0.5, 0.41, 0.55, 0.73, 0.95];
  let z = 0,
    previous = ring(0);
  function band(next: number, radius: number, paint: number, striped = false) {
    const current = ring(radius);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      const parts = striped && i % 2 === 0 ? 9 : 1;
      for (let k = 0; k < parts; k++) {
        const first = positions.length / 3;
        const tint = k % 2 ? gasket : paint;
        const gain = (tint === light ? 1 : shade[i]) / 255;
        const vertex = (row: number[][], t: number, depth: number) => {
          const a = row[i],
            b = row[j];
          positions.push(
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
            depth,
          );
          colors.push(
            (tint >> 16) * gain,
            ((tint >> 8) & 255) * gain,
            (tint & 255) * gain,
            1,
          );
        };
        vertex(previous, k / parts, z);
        vertex(previous, (k + 1) / parts, z);
        vertex(current, (k + 1) / parts, next);
        vertex(current, k / parts, next);
        indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
    }
    z = next;
    previous = current;
  }

  // Opposed flanges, ribbed bellows and a latched centre seal.
  const flange: [number, number, number, boolean?][] = [];
  const step = (t: number, r: number, color: number, stripes = false) =>
    flange.push([t, r, color, stripes]);
  step(0, 0.24, steel);
  step(0.045, 0.24, gasket);
  step(0.06, 0.27, rim);
  step(0.097, 0.27, hazard, true);
  step(0.11, 0.24, steel);
  step(0.125, 0.24, gasket);
  step(0.15, 0.24, light);
  step(0.164, 0.24, gasket);
  step(0.18, 0.14, steel);
  for (let i = 0; i < 3; i++) {
    const base = 0.18 + i * 0.088;
    step(base + 0.025, 0.14, gasket);
    step(base + 0.04, 0.19, rim);
    step(base + 0.073, 0.19, steel);
    step(base + 0.088, 0.14, 0x424d65);
  }
  step(0.46, 0.14, gasket);
  step(0.475, 0.21, rim);
  step(0.5, 0.21, 0x46536d);
  for (const row of flange) band(...row);
  for (let i = flange.length - 1; i > 0; i--) {
    const [t, r] = flange[i - 1];
    const [, , color, stripes] = flange[i];
    band(1 - t, r, color, stripes);
  }
  band(1, 0, steel);
  band(0, 0, 0x393e50);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  return data;
}

export function createEvaCollars(scene: Scene, shipRoot: TransformNode) {
  const active = new Map<
    string,
    { mesh: Mesh; width: number; pressurized: boolean; seen: number }
  >();
  let material: StandardMaterial | undefined;
  let frame = 0;
  return {
    update(states: readonly EvaCollarSceneState[]) {
      if (!states.length && !active.size) return;
      frame++;
      for (const { id, a, b, widthM, pressurized } of states) {
        const dx = b.localX - a.localX,
          dz = a.localY - b.localY;
        const length = Math.hypot(dx, dz);
        if (
          !Number.isFinite(length) ||
          length < 0.01 ||
          !Number.isFinite(widthM) ||
          widthM <= 0
        )
          continue;
        let instance = active.get(id);
        if (!instance) {
          if (!material) {
            material = new StandardMaterial("eva-collar", scene);
            material.disableLighting = true;
            material.backFaceCulling = false;
            material.emissiveColor = Color3.White();
          }
          const mesh = setMeshRole(new Mesh("eva-collar", scene), "effect");
          mesh.parent = shipRoot;
          mesh.material = material;
          mesh.isPickable = false;
          instance = { mesh, width: 0, pressurized, seen: frame };
          active.set(id, instance);
        }
        const { mesh } = instance;
        if (instance.width !== widthM || instance.pressurized !== pressurized) {
          sleeve(widthM, pressurized).applyToMesh(mesh);
          instance.width = widthM;
          instance.pressurized = pressurized;
        }
        instance.seen = frame;
        mesh.position.set(a.localX, DOOR_FLOOR_M, -a.localY);
        mesh.rotation.y = Math.atan2(dx, dz);
        mesh.scaling.z = length;
      }
      for (const [id, instance] of active) {
        if (instance.seen === frame) continue;
        instance.mesh.dispose();
        active.delete(id);
      }
    },
    dispose() {
      for (const { mesh } of active.values()) mesh.dispose();
      active.clear();
      material?.dispose();
    },
  };
}
