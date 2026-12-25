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
}
const LOOKS: Readonly<Record<string, Look>> = {
  "rally-point": { color: "#ffc21f", radiusM: 0.62 },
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
    const part = (mesh: Mesh, material: StandardMaterial) => {
      mesh.parent = root;
      mesh.material = material;
      mesh.isPickable = false;
      setMeshRole(mesh, "effect");
      options.onMesh?.(mesh);
      return mesh;
    };
    // Three feet, a post with a bright band, and the lamp on top.
    const dark: Mesh[] = [];
    for (let n = 0; n < 3; n++) {
      const foot = CreateBox(
          "gear-foot",
          { width: 0.09, height: 0.07, depth: 0.34 },
          scene,
        ),
        turn = (n * Math.PI * 2) / 3;
      foot.rotation.y = turn;
      foot.position.set(Math.sin(turn) * 0.19, 0.05, Math.cos(turn) * 0.19);
      dark.push(foot);
    }
    const post = CreateCylinder(
      "gear-post",
      {
        height: 1.08,
        diameterBottom: 0.22,
        diameterTop: 0.13,
        tessellation: 8,
      },
      scene,
    );
    post.position.y = 0.57;
    const collar = CreateCylinder(
      "gear-collar",
      { height: 0.07, diameter: 0.27, tessellation: 8 },
      scene,
    );
    collar.position.y = 1.12;
    part(Mesh.MergeMeshes([...dark, post, collar], true)!, shell);
    const band = part(
      CreateCylinder(
        "gear-band",
        { height: 0.08, diameter: 0.2, tessellation: 8 },
        scene,
      ),
      glow,
    );
    band.position.y = 0.72;
    const lamp = part(
      CreateSphere("gear-lamp", { diameter: 0.24, segments: 8 }, scene),
      glow,
    );
    lamp.position.y = 1.27;
    const lights = Array.from({ length: LIGHTS }, (_, n) => {
      const light = part(
          CreateBox(
            "gear-light",
            { width: 0.05, height: 0.03, depth: 0.12 },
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
