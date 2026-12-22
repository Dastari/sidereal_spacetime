import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Mesh as BabylonMesh } from "@babylonjs/core/Meshes/mesh";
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
}
interface Body {
  /** Ship-frame root of the body, at its feet. */
  root: TransformNode;
  /** Play a clip once. Absent for a seated body. */
  play?: (clip: MedkitClip) => void;
  /** Break that clip off. */
  stop?: (clip: MedkitClip) => void;
}

/** Each lasts as long as the server gives that kind. An unknown kind moves like the medkit. */
const CLIPS: Readonly<Record<string, MedkitClip>> = {
  "medkit-ampoule": "use_medkit_ampoule",
  medkit: "use_medkit_plate",
  "medkit-cuff": "use_medkit_cuff",
};
const MARK_HEIGHT_M = 2.25;

/**
 * Shows everyone who can see the body that it is using a medkit: the use animation, a green ring
 * at the feet and a green cross above the head, for exactly as long as the server keeps the use.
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
    clip: MedkitClip;
    played: boolean;
    node: TransformNode;
    ring: Mesh;
    cross: Mesh;
  }
  const live = new Map<string, Live>();
  const spare: Pick<Live, "node" | "ring" | "cross">[] = [];
  let material: StandardMaterial | undefined;
  const marker = () => {
    const kept = spare.pop();
    if (kept) return kept;
    if (!material) {
      material = new StandardMaterial("medkit-use", scene);
      material.disableLighting = true;
      material.diffuseColor = Color3.Black();
      material.specularColor = Color3.Black();
      material.emissiveColor = new Color3(0.3, 1, 0.52);
    }
    const node = new TransformNode("medkit-use", scene);
    node.parent = shipRoot;
    const ring = CreateTorus(
      "medkit-use-ring",
      { diameter: 1.15, thickness: 0.035, tessellation: 40 },
      scene,
    );
    ring.position.y = 0.05;
    // Three bars: a cross from the side and from above.
    const bar = (width: number, height: number, depth: number) =>
      CreateBox("medkit-use-bar", { width, height, depth }, scene);
    const cross = BabylonMesh.MergeMeshes(
      [bar(0.34, 0.1, 0.1), bar(0.1, 0.34, 0.1), bar(0.1, 0.1, 0.34)],
      true,
    )!;
    cross.name = "medkit-use-cross";
    cross.position.y = MARK_HEIGHT_M;
    for (const mesh of [ring, cross]) {
      mesh.parent = node;
      mesh.material = material;
      mesh.isPickable = false;
      setMeshRole(mesh, "effect");
      options.onMesh?.(mesh);
    }
    return { node, ring, cross };
  };
  const drop = (id: string, entry: Live) => {
    live.delete(id);
    // Over or broken off: the hands are free again.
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
    entry.cross.scaling.setAll(1 + 0.12 * wave);
    entry.ring.scaling.setAll(1 + 0.05 * wave);
    if (!entry.played) {
      entry.played = true;
      body.play?.(entry.clip);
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
