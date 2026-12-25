/** What the skills of Exploration leave and show in space (#1465): tanks of air
 * (`visible_air_caches`) and the trails of ships that jumped (`visible_ship_wakes`). */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { buildWhenQuiet } from "./shader-keeping";
import { setMeshRole } from "./mesh-roles";

export interface AirCacheState {
  id: string;
  /** World metres. */
  x: number;
  y: number;
  /** How many more people can use it. */
  left: number;
}
export interface ShipWakeState {
  id: string;
  x: number;
  y: number;
  /** Like the heading of a ship. */
  heading: number;
  hull: string;
  jumpedMicros: bigint;
}

const AIR = "#1fe08a",
  TRAIL = "#ff8a1f",
  SHELL = "#24457d";
/** At the height of a body in a suit. */
const HEIGHT_M = 0.9;
/** The light of a cache is never smaller than this on the screen, so that a pilot finds it. */
const LIGHT_PX = 7;
/** How wide the trail of each hull is, in metres. */
export const WAKE_WIDTH_M: Readonly<Record<string, number>> = {
  S: 10,
  M: 18,
  L: 30,
  XL: 48,
};
const ARROWS = 7;

/** How strong a trail still is, from 1 to 0. */
export const wakeStrength = (jumpedMicros: bigint, nowMicros: number) =>
  Math.max(
    0,
    Math.min(
      1,
      1 - (nowMicros - Number(jumpedMicros)) / (ABILITY_RULES.wakeMs * 1000),
    ),
  );

/** Arrows one behind the other, the way the ship went, fainter with the distance. Each is a wave of light:
 * brightest close behind its front and without a hard edge, or it looks painted from close by. */
function trail(scene: Scene, widthM: number) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const thick = widthM * 0.28,
    tone = Color3.FromHexString(TRAIL).toLinearSpace();
  for (let n = 0; n < ARROWS; n++) {
    const half = (widthM / 2) * (1 - n * 0.09),
      tip = n * widthM * 0.62 + half,
      shine = 1 - n / ARROWS;
    for (const side of [-1, 1]) {
      const first = positions.length / 3;
      // From the front to the back, at the point of the arrow and at the end of one arm. Forward is -Z in
      // the picture.
      for (const [back, light] of [
        [0, 0],
        [0.25, 1],
        [0.55, 0.7],
        [1, 0],
      ] as const)
        for (const arm of [0, 1]) {
          positions.push(side * half * arm, 0, thick * back + half * arm - tip);
          colors.push(tone.r, tone.g, tone.b, light * shine * (arm ? 0.2 : 1));
        }
      for (const at of [first, first + 2, first + 4])
        indices.push(at, at + 1, at + 3, at, at + 3, at + 2);
    }
  }
  const mesh = new Mesh("ship-wake", scene);
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.setIndices(indices);
  mesh.hasVertexAlpha = true;
  return mesh;
}

export function createSpaceFinds(
  scene: Scene,
  options: {
    reducedMotion: () => boolean;
    /** A thing came or went: the picture has to be drawn anew. */
    changed: () => void;
    nowMicros: () => number;
  },
) {
  interface Tank {
    root: TransformNode;
    light: Mesh;
    lamps: Mesh[];
  }
  const tanks = new Map<string, Tank>(),
    trails = new Map<string, Mesh>(),
    materials = new Map<string, StandardMaterial>();
  const paint = (color: string, shine: number) => {
    const key = color + shine;
    let material = materials.get(key);
    if (!material) {
      const tone = Color3.FromHexString(color).toLinearSpace();
      material = new StandardMaterial("space-find", scene);
      material.diffuseColor = tone.scale(1 - shine);
      material.specularColor = Color3.Black();
      material.emissiveColor = tone.scale(shine);
      material.disableLighting = shine === 1;
      materials.set(key, material);
    }
    return material;
  };
  const effect = <T extends Mesh>(mesh: T) => {
    mesh.isPickable = false;
    return setMeshRole(mesh, "effect") as T;
  };
  function wake(hull: string) {
    const mesh = effect(trail(scene, WAKE_WIDTH_M[hull] ?? WAKE_WIDTH_M.S!));
    let material = materials.get("wake");
    if (!material) {
      material = new StandardMaterial("ship-wake", scene);
      material.disableLighting = true;
      material.backFaceCulling = false;
      material.emissiveColor = Color3.White();
      material.disableDepthWrite = true;
      materials.set("wake", material);
    }
    mesh.material = material;
    return mesh;
  }
  let first: Mesh | undefined;
  const forget = buildWhenQuiet(scene, () => {
    first ??= wake("S");
    first.setEnabled(false);
    return [first];
  });
  function tank(): Tank {
    const root = new TransformNode("air-cache", scene);
    const part = (
      mesh: Mesh,
      material: StandardMaterial,
      at: readonly [number, number, number],
    ) => {
      effect(mesh).parent = root;
      mesh.material = material;
      mesh.position.set(...at);
      return mesh;
    };
    const shell = paint(SHELL, 0.35),
      glow = paint(AIR, 1);
    // Two bottles that lie beside each other in a frame.
    for (const side of [-0.27, 0.27]) {
      const bottle = part(
        CreateCylinder(
          "air-bottle",
          { height: 1.1, diameter: 0.46, tessellation: 12 },
          scene,
        ),
        shell,
        [side, 0, 0],
      );
      bottle.rotation.x = Math.PI / 2;
      for (const end of [-0.55, 0.55]) {
        const cap = part(
          CreateSphere("air-cap", { diameter: 0.46, segments: 8 }, scene),
          shell,
          [side, 0, end],
        );
        cap.scaling.z = 0.7;
      }
      const band = part(
        CreateTorus(
          "air-band",
          { diameter: 0.47, thickness: 0.06, tessellation: 16 },
          scene,
        ),
        glow,
        [side, 0, 0.36],
      );
      band.rotation.x = Math.PI / 2;
    }
    const lamps = Array.from({ length: ABILITY_RULES.cacheGuests }, (_, n) =>
      part(
        CreateSphere("air-lamp", { diameter: 0.13, segments: 6 }, scene),
        glow,
        [0, 0.3, -0.35 + n * 0.22],
      ),
    );
    const light = part(
      CreateSphere("air-light", { diameter: 0.3, segments: 8 }, scene),
      glow,
      [0, 0.45, -0.62],
    );
    return { root, light, lamps };
  }
  return {
    update(
      caches: readonly AirCacheState[],
      wakes: readonly ShipWakeState[],
      origin: { x: number; y: number },
      pixelsPerM: number,
    ) {
      if (!caches.length && !wakes.length && !tanks.size && !trails.size)
        return;
      const here = new Set<string>();
      let changed = false;
      for (const { id, x, y, left } of caches) {
        here.add(id);
        let entry = tanks.get(id);
        if (!entry) {
          tanks.set(id, (entry = tank()));
          changed = true;
        }
        const { root, light, lamps } = entry;
        root.position.set(x - origin.x, HEIGHT_M, origin.y - y);
        lamps.forEach((lamp, n) => lamp.setEnabled(n < left));
        // It blinks like a lamp at sea: a short flash, then dark.
        const beat = options.reducedMotion()
          ? 0.8
          : Math.max(0.35, Math.sin(performance.now() / 260) ** 9);
        light.scaling.setAll(
          beat * Math.max(1, LIGHT_PX / Math.max(1e-3, pixelsPerM * 0.3)),
        );
      }
      for (const { id, x, y, heading, hull, jumpedMicros } of wakes) {
        here.add(id);
        let mesh = trails.get(id);
        if (!mesh) {
          mesh = wake(hull);
          mesh.rotation.y = heading;
          trails.set(id, mesh);
          changed = true;
        }
        mesh.position.set(x - origin.x, 0.2, origin.y - y);
        mesh.visibility =
          0.25 + 0.75 * wakeStrength(jumpedMicros, options.nowMicros());
      }
      for (const [id, { root }] of tanks)
        if (!here.has(id)) {
          root.dispose();
          tanks.delete(id);
          changed = true;
        }
      for (const [id, mesh] of trails)
        if (!here.has(id)) {
          mesh.dispose();
          trails.delete(id);
          changed = true;
        }
      if (changed) options.changed();
    },
    dispose() {
      for (const { root } of tanks.values()) root.dispose();
      for (const mesh of trails.values()) mesh.dispose();
      forget();
      first?.dispose();
      for (const material of materials.values()) material.dispose();
      tanks.clear();
      trails.clear();
    },
  };
}
