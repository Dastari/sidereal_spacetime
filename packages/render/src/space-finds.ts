/** What the skills of Exploration leave and show in space (#1465): tanks of air
 * (`visible_air_caches`) and the trails of ships that jumped (`visible_ship_wakes`). */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { answersPing } from "./sensor-ping/answers";
import { appearFades, canAppear } from "./appear-fade";
import { buildWhenQuiet } from "./shader-keeping";
import { setMeshRole } from "./mesh-roles";
import type { SkillGearModels } from "./skill-gear";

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
  TRAIL = "#ff8a1f";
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
    models: SkillGearModels;
  },
) {
  interface Tank {
    root: TransformNode;
    light: Mesh;
    lamps: Mesh[];
    /** World metres. */
    x: number;
    y: number;
  }
  const tanks = new Map<string, Tank>(),
    trails = new Map<string, { mesh: Mesh; x: number; y: number }>(),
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
    const mesh = canAppear(
      effect(trail(scene, WAKE_WIDTH_M[hull] ?? WAKE_WIDTH_M.S!)),
    );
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
  const forget = buildWhenQuiet(
    scene,
    () => {
      first ??= wake("S");
      first.setEnabled(false);
      return [first];
    },
    "jump",
  );
  function tank(x: number, y: number): Tank {
    const root = answersPing(
      canAppear(new TransformNode("air-cache", scene)),
      "goods",
    );
    const glow = paint(AIR, 1),
      ball = (name: string, diameter: number, y: number, z: number) => {
        const mesh = effect(
          CreateSphere(name, { diameter, segments: 8 }, scene),
        );
        mesh.parent = root;
        mesh.material = glow;
        mesh.position.set(0, y, z);
        return mesh;
      };
    // Two bottles in a frame. Its lights are here, because they say how much is left.
    void options.models.put("air", root, glow).then((parts) => {
      if (parts) options.changed();
    });
    const lamps = Array.from({ length: ABILITY_RULES.cacheGuests }, (_, n) =>
        ball("air-lamp", 0.13, 0.3, -0.35 + n * 0.22),
      ),
      light = ball("air-light", 0.3, 0.45, -0.62);
    return { root, light, lamps, x, y };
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
          tanks.set(id, (entry = tank(x, y)));
          appearFades(scene)?.arrive(entry.root);
          changed = true;
        } else if (appearFades(scene)?.leaving(entry.root))
          appearFades(scene)!.arrive(entry.root);
        const { light, lamps } = entry;
        Object.assign(entry, { x, y });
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
        let own = trails.get(id);
        if (!own) {
          trails.set(id, (own = { mesh: wake(hull), x, y }));
          own.mesh.rotation.y = heading;
          appearFades(scene)?.arrive(own.mesh);
          changed = true;
        } else if (appearFades(scene)?.leaving(own.mesh))
          appearFades(scene)!.arrive(own.mesh);
        Object.assign(own, { x, y });
        own.mesh.visibility =
          0.25 + 0.75 * wakeStrength(jumpedMicros, options.nowMicros());
      }
      const leave = (node: TransformNode, forget: () => void) => {
        const fades = appearFades(scene),
          gone = () => {
            node.dispose();
            forget();
            options.changed();
          };
        if (!fades) gone();
        else if (!fades.leaving(node)) fades.leave(node, gone);
      };
      for (const [id, { root, x, y }] of tanks) {
        root.position.set(x - origin.x, HEIGHT_M, origin.y - y);
        if (!here.has(id)) leave(root, () => tanks.delete(id));
      }
      for (const [id, { mesh, x, y }] of trails) {
        mesh.position.set(x - origin.x, 0.2, origin.y - y);
        if (!here.has(id)) leave(mesh, () => trails.delete(id));
      }
      if (changed) options.changed();
    },
    dispose() {
      for (const { root } of tanks.values()) root.dispose();
      for (const { mesh } of trails.values()) mesh.dispose();
      forget();
      first?.dispose();
      for (const material of materials.values()) material.dispose();
      tanks.clear();
      trails.clear();
    },
  };
}
