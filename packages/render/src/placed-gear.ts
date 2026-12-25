/** Things that players set down with a skill (`visible_placed_gear`, #1465). */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { setMeshRole } from "./mesh-roles";
import type { SkillGearModels } from "./skill-gear";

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
  model: "beacon" | "triage";
}
const LOOKS: Readonly<Record<string, Look>> = {
  "rally-point": {
    color: "#ffc21f",
    radiusM: 0.62,
    lightM: [0.05, 0.03, 0.12],
    model: "beacon",
  },
  // The circle is as wide as the field reaches.
  "triage-field": {
    color: "#1fe08a",
    radiusM: ABILITY_RULES.triageReachM,
    lightM: [0.07, 0.03, 0.62],
    model: "triage",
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
    models: SkillGearModels;
  },
) {
  interface Entry {
    root: TransformNode;
    /** The parts that move, as soon as the model is there. */
    parts?: Map<string, TransformNode>;
    lights: Mesh[];
    state: PlacedGearState;
  }
  const live = new Map<string, Entry>(),
    glows = new Map<string, StandardMaterial>();
  const build = (state: PlacedGearState, look: Look): Entry => {
    const root = new TransformNode("placed-gear", scene);
    root.parent = shipRoot;
    let glow = glows.get(state.kind);
    if (!glow) {
      glow = new StandardMaterial("gear-" + state.kind, scene);
      glow.disableLighting = true;
      glow.diffuseColor = Color3.Black();
      glow.specularColor = Color3.Black();
      glow.emissiveColor = Color3.FromHexString(look.color).toLinearSpace();
      glows.set(state.kind, glow);
    }
    const lights = Array.from({ length: LIGHTS }, (_, n) => {
      const light = CreateBox(
          "gear-light",
          {
            width: look.lightM[0],
            height: look.lightM[1],
            depth: look.lightM[2],
          },
          scene,
        ),
        turn = (n * Math.PI * 2) / LIGHTS;
      light.rotation.y = turn + Math.PI / 2;
      light.position.set(
        Math.sin(turn) * look.radiusM,
        0.03,
        Math.cos(turn) * look.radiusM,
      );
      light.parent = root;
      light.material = glow;
      light.isPickable = false;
      setMeshRole(light, "effect");
      options.onMesh?.(light);
      return light;
    });
    const entry: Entry = { root, lights, state };
    void options.models.put(look.model, root, glow).then((parts) => {
      entry.parts = parts;
    });
    return entry;
  };
  const place = ({ root, parts, lights, state }: Entry) => {
    const { localX, localY, health } = state;
    root.position.set(localX, options.floorAt(localX, localY), -localY);
    const left = lightsLeft(state, options.nowMicros());
    lights.forEach((light, n) => light.setEnabled(n < left));
    // The weaker it is, the faster it flickers.
    const still = options.reducedMotion(),
      now = performance.now(),
      beat = still ? 0 : Math.sin((now / (120 + 6 * health)) * Math.PI);
    parts?.get("lamp")?.scaling.setAll(1 + 0.12 * beat);
    parts?.get("mark")?.scaling.setAll(1 + 0.12 * beat);
    if (still) return;
    parts?.get("shade")?.rotation.set(0, now / 260, 0);
    parts?.get("mark")?.rotation.set(0, now / 1400, 0);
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
    },
  };
}
