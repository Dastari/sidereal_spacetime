import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Mesh as BabylonMesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { MedkitClip } from "./crew/crew-medkit-clips";
import { setMeshRole } from "./mesh-roles";

/** One body using a medkit now (the `visible_medkit_use` row). */
export interface MedkitUseState {
  characterId: string;
  /** Which medkit it is. */
  definitionId?: string;
  startedMicros: bigint;
  finishMicros: bigint;
}
interface Body {
  /** Ship-frame root of the body, at its feet. */
  root: TransformNode;
  /** Play a clip once over this many seconds. Absent for a seated body. */
  play?: (clip: MedkitClip, lastsS: number) => void;
  /** Break that clip off. */
  stop?: (clip: MedkitClip) => void;
}

const CLIPS: Readonly<Record<string, MedkitClip>> = {
  "medkit-ampoule": "use_medkit_ampoule",
  medkit: "use_medkit_plate",
  "medkit-cuff": "use_medkit_cuff",
};
/** The medical mark in its own units: half width 1, y up. Counter-clockwise from the front. */
const MARK = [
  [
    [-1, 0.2],
    [0, -0.9],
    [0, -0.33],
    [-0.48, 0.2],
  ],
  [
    [0, -0.9],
    [1, 0.2],
    [0.48, 0.2],
    [0, -0.33],
  ],
  [
    [0, 0.08],
    [0.42, 0.5],
    [0, 0.92],
    [-0.42, 0.5],
  ],
];
const MARK_SIZE_M = 0.26;
/** Two solid marks through each other, so one side always faces the camera. */
function markMesh(scene: Scene) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const crossed of [false, true])
    for (const shape of MARK) {
      const at = positions.length / 3;
      for (const depth of [-0.14, 0.14])
        for (const [x, y] of shape) {
          const p = [x, y, depth].map((v) => v * MARK_SIZE_M);
          positions.push(...(crossed ? [p[2], p[1], p[0]] : p));
        }
      const quad = (a: number, b: number, c: number, d: number) =>
        indices.push(at + a, at + b, at + c, at + a, at + c, at + d);
      quad(0, 1, 2, 3);
      quad(7, 6, 5, 4);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        quad(j, i, i + 4, j + 4);
      }
    }
  const mesh = new BabylonMesh("medkit-use-mark", scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.applyToMesh(mesh);
  return mesh;
}
const MARK_HEIGHT_M = 2.25;

/**
 * Shows everyone who can see the body that it is using a medkit: the use animation, a green ring
 * at the feet and the medical mark above the head, for exactly as long as the server keeps the use.
 */
export function createMedkitFx(
  scene: Scene,
  shipRoot: TransformNode,
  options: {
    bodyOf: (characterId: string) => Body | undefined;
    reducedMotion: () => boolean;
    onMesh?: (mesh: AbstractMesh) => void;
    now?: () => number;
  },
) {
  const now = options.now ?? (() => performance.now());
  interface Live {
    started: bigint;
    at: number;
    lastsS: number;
    clip: MedkitClip;
    played: boolean;
    node: TransformNode;
    ring: Mesh;
    mark: Mesh;
  }
  const live = new Map<string, Live>();
  const spare: Pick<Live, "node" | "ring" | "mark">[] = [];
  let material: StandardMaterial | undefined;
  const marker = () => {
    const kept = spare.pop();
    if (kept) return kept;
    if (!material) {
      material = new StandardMaterial("medkit-use", scene);
      material.disableLighting = true;
      material.backFaceCulling = false;
      material.diffuseColor = Color3.Black();
      material.specularColor = Color3.Black();
      material.emissiveColor = Color3.FromHexString("#2ff0a4").toLinearSpace();
    }
    const node = new TransformNode("medkit-use", scene);
    node.parent = shipRoot;
    const ring = CreateTorus(
      "medkit-use-ring",
      { diameter: 1.15, thickness: 0.035, tessellation: 40 },
      scene,
    );
    ring.position.y = 0.05;
    const mark = markMesh(scene);
    mark.position.y = MARK_HEIGHT_M;
    for (const mesh of [ring, mark]) {
      mesh.parent = node;
      mesh.material = material;
      mesh.isPickable = false;
      setMeshRole(mesh, "effect");
      options.onMesh?.(mesh);
    }
    return { node, ring, mark };
  };
  const drop = (id: string, entry: Live) => {
    live.delete(id);
    // Nothing is left to stop after a use that ran its full time.
    if (entry.played) options.bodyOf(id)?.stop?.(entry.clip);
    entry.node.setEnabled(false);
    spare.push(entry);
  };
  const place = (id: string, entry: Live) => {
    const body = options.bodyOf(id);
    const shown = !!body && !body.root.isDisposed() && body.root.isEnabled();
    entry.node.setEnabled(shown);
    if (!shown) return;
    const t = now();
    entry.node.position.copyFrom(body.root.position);
    // Follow a body that floats at an angle in space.
    if (body.root.rotationQuaternion) {
      entry.node.rotationQuaternion ??= body.root.rotationQuaternion.clone();
      entry.node.rotationQuaternion.copyFrom(body.root.rotationQuaternion);
    } else {
      entry.node.rotationQuaternion = null;
      entry.node.rotation.copyFrom(body.root.rotation);
    }
    const wave = options.reducedMotion()
      ? 0
      : Math.sin(((t - entry.at) / 500) * Math.PI);
    entry.mark.scaling.setAll(1 + 0.12 * wave);
    entry.ring.scaling.setAll(1 + 0.05 * wave);
    if (!entry.played) {
      entry.played = true;
      // A body that came into view late joins for the time that is left.
      const left = entry.lastsS - (t - entry.at) / 1000;
      if (left > 0.2) body.play?.(entry.clip, left);
    }
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    for (const [id, entry] of live) place(id, entry);
  });
  return {
    sync(uses: readonly MedkitUseState[]) {
      const current = new Map(uses.map((u) => [u.characterId, u]));
      for (const [id, entry] of live)
        if (current.get(id)?.startedMicros !== entry.started) drop(id, entry);
      for (const use of uses) {
        if (live.has(use.characterId)) continue;
        const entry: Live = {
          ...marker(),
          started: use.startedMicros,
          at: now(),
          lastsS: Number(use.finishMicros - use.startedMicros) / 1e6,
          clip: CLIPS[use.definitionId ?? "medkit"] ?? CLIPS.medkit,
          played: false,
        };
        live.set(use.characterId, entry);
        place(use.characterId, entry);
      }
    },
    get count() {
      return live.size;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const entry of [...live.values(), ...spare]) entry.node.dispose();
      live.clear();
      spare.length = 0;
      material?.dispose();
    },
  };
}
