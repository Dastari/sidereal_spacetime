/** Things that players set down with a skill (`visible_placed_gear`, #1465). */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { setMeshRole } from "./mesh-roles";

export interface PlacedGearState {
  id: string;
  kind: string;
  shown: boolean;
  localX: number;
  localY: number;
  /** From 0 to 100. */
  health: number;
  startedMicros: bigint;
  untilMicros: bigint;
}
interface Look {
  color: string;
  /** Radius of the circle of lights on the deck that says how much time is left. */
  radiusM: number;
  lightM: readonly [wide: number, high: number, long: number];
  shape: "beacon" | "medkit";
}
const LOOKS: Readonly<Record<string, Look>> = {
  "rally-point": {
    color: "#ffc21f",
    radiusM: 0.62,
    lightM: [0.05, 0.03, 0.12],
    shape: "beacon",
  },
  // The circle is as wide as the field reaches.
  "triage-field": {
    color: "#1fe08a",
    radiusM: ABILITY_RULES.triageReachM,
    lightM: [0.07, 0.03, 0.62],
    shape: "medkit",
  },
};
const LIGHTS = 24;

/** The lights of the circle that still burn: one goes out after the other. */
export const lightsLeft = (
  { startedMicros, untilMicros }: PlacedGearState,
  nowMicros: number,
) =>
  Math.max(
    0,
    Math.min(
      LIGHTS,
      Math.ceil(
        (LIGHTS * (Number(untilMicros) - nowMicros)) /
          Math.max(1, Number(untilMicros - startedMicros)),
      ),
    ),
  );

type Part = (mesh: Mesh, material: StandardMaterial) => Mesh;
type Shape = (
  scene: Scene,
  part: Part,
  shell: StandardMaterial,
  glow: StandardMaterial,
) => Mesh;
const box = (scene: Scene, w: number, h: number, d: number) =>
  CreateBox("gear-part", { width: w, height: h, depth: d }, scene);
/** The bodies of the things. Each returns the part that flickers. */
const SHAPES: Readonly<Record<Look["shape"], Shape>> = {
  /** Three feet, a post with a bright band, and the lamp on top. */
  beacon(scene, part, shell, glow) {
    const post = CreateCylinder(
        "gear-part",
        {
          height: 1.08,
          diameterBottom: 0.22,
          diameterTop: 0.13,
          tessellation: 8,
        },
        scene,
      ),
      collar = CreateCylinder(
        "gear-part",
        { height: 0.07, diameter: 0.27, tessellation: 8 },
        scene,
      ),
      feet = [0, 1, 2].map((n) => {
        const foot = box(scene, 0.09, 0.07, 0.34),
          turn = (n * Math.PI * 2) / 3;
        foot.rotation.y = turn;
        foot.position.set(Math.sin(turn) * 0.19, 0.05, Math.cos(turn) * 0.19);
        return foot;
      });
    post.position.y = 0.57;
    collar.position.y = 1.12;
    part(Mesh.MergeMeshes([...feet, post, collar], true)!, shell);
    part(
      CreateCylinder(
        "gear-band",
        { height: 0.08, diameter: 0.21, tessellation: 8 },
        scene,
      ),
      glow,
    ).position.y = 0.72;
    const lamp = part(
      CreateSphere("gear-lamp", { diameter: 0.24, segments: 8 }, scene),
      glow,
    );
    lamp.position.y = 1.27;
    return lamp;
  },
  /** An open case with the medical cross standing over it. */
  medkit(scene, part, shell, glow) {
    const base = box(scene, 0.5, 0.2, 0.36),
      lid = box(scene, 0.5, 0.05, 0.36);
    base.position.y = 0.1;
    lid.position.set(0, 0.34, -0.22);
    lid.rotation.x = -1.25;
    part(Mesh.MergeMeshes([base, lid], true)!, shell);
    const rim = part(box(scene, 0.42, 0.03, 0.28), glow);
    rim.position.y = 0.21;
    // Two crosses through each other, so that one always faces the camera.
    const cross = part(
      Mesh.MergeMeshes(
        [
          box(scene, 0.3, 0.1, 0.1),
          box(scene, 0.1, 0.1, 0.3),
          box(scene, 0.1, 0.3, 0.1),
        ],
        true,
      )!,
      glow,
    );
    cross.position.y = 0.52;
    return cross;
  },
};

export function createPlacedGear(
  scene: Scene,
  shipRoot: TransformNode,
  options: {
    /** Height of the floor at this place of the deck. */
    floorAt: (localX: number, localY: number) => number;
    reducedMotion: () => boolean;
    onMesh?: (mesh: AbstractMesh) => void;
    /** Server time in microseconds. */
    nowMicros: () => number;
  },
) {
  interface Entry {
    root: TransformNode;
    lamp: Mesh;
    lights: Mesh[];
    state: PlacedGearState;
  }
  const live = new Map<string, Entry>(),
    glows = new Map<string, StandardMaterial>();
  const flat = (name: string, color: string, shine: number) => {
    const material = new StandardMaterial(name, scene),
      tone = Color3.FromHexString(color).toLinearSpace();
    material.diffuseColor = tone.scale(1 - shine);
    material.specularColor = Color3.Black();
    material.emissiveColor = tone.scale(shine);
    material.disableLighting = shine === 1;
    return material;
  };
  let shell: StandardMaterial | undefined;
  const build = (state: PlacedGearState, look: Look): Entry => {
    const root = new TransformNode("placed-gear", scene);
    root.parent = shipRoot;
    let glow = glows.get(state.kind);
    if (!glow)
      glows.set(state.kind, (glow = flat("gear-" + state.kind, look.color, 1)));
    shell ??= flat("gear-shell", "#2b3e63", 0.45);
    const part: Part = (mesh, material) => {
      mesh.parent = root;
      mesh.material = material;
      mesh.isPickable = false;
      setMeshRole(mesh, "effect");
      options.onMesh?.(mesh);
      return mesh;
    };
    const lamp = SHAPES[look.shape](scene, part, shell, glow);
    const lights = Array.from({ length: LIGHTS }, (_, n) => {
      const light = part(
          CreateBox(
            "gear-light",
            {
              width: look.lightM[0],
              height: look.lightM[1],
              depth: look.lightM[2],
            },
            scene,
          ),
          glow!,
        ),
        turn = (n * Math.PI * 2) / LIGHTS;
      light.rotation.y = turn + Math.PI / 2;
      light.position.set(
        Math.sin(turn) * look.radiusM,
        0.03,
        Math.cos(turn) * look.radiusM,
      );
      return light;
    });
    return { root, lamp, lights, state };
  };
  const place = ({ root, lamp, lights, state }: Entry) => {
    const { localX, localY, health } = state;
    root.position.set(localX, options.floorAt(localX, localY), -localY);
    const left = lightsLeft(state, options.nowMicros());
    lights.forEach((light, n) => light.setEnabled(n < left));
    // The weaker it is, the faster it flickers.
    const beat = options.reducedMotion()
      ? 0
      : Math.sin((performance.now() / (120 + 6 * health)) * Math.PI);
    lamp.scaling.setAll(1 + 0.12 * beat);
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    for (const entry of live.values()) place(entry);
  });
  return {
    sync(rows: readonly PlacedGearState[]) {
      const current = new Set<string>();
      for (const state of rows) {
        const look = LOOKS[state.kind];
        if (!look || !state.shown) continue;
        current.add(state.id);
        const entry = live.get(state.id) ?? build(state, look);
        entry.state = state;
        live.set(state.id, entry);
        place(entry);
      }
      for (const [id, { root }] of live)
        if (!current.has(id)) {
          root.dispose();
          live.delete(id);
        }
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const { root } of live.values()) root.dispose();
      live.clear();
      for (const material of glows.values()) material.dispose();
      shell?.dispose();
    },
  };
}
