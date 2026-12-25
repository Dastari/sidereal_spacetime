/** Placed factory machines, driven by simulation time so that pause and speed
 * keep them in step with the belts. The port gates follow the loads. */
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  machineModelPath,
  type MACHINE_CLIPS,
} from "@sidereal/content/factory";
import type { MachineSpot } from "@sidereal/sim/conveyor-layout";
import type { PlantStatus } from "@sidereal/sim/factory-floor";
import { applySurfaceFinish, type SurfaceFamily } from "../molded-plastic";
import type { AssetUrl } from "./assets";

type Clip = (typeof MACHINE_CLIPS)[number];
const FAMILY: Record<string, SurfaceFamily> = {
  Porcelain: "plastic-light",
  Enamel: "plastic-light",
  Marine: "plastic-colour",
  Indigo: "plastic-colour",
  Trim: "plastic-colour",
  Hazard: "plastic-colour",
  Signal: "plastic-colour",
  Carbon: "plastic-dark",
  Gunmetal: "metal",
  "Brushed steel": "metal",
  Copper: "metal",
};
const CLIP_SECONDS: Record<Clip, number> = {
  off: 1,
  on: 1.4,
  idle: 3,
  processing: 4,
  error: 1.2,
};
export function clipFor(status: PlantStatus): Clip {
  switch (status) {
    case "working":
    case "completed":
      return "processing";
    case "cooling":
    case "fuel":
    case "damaged":
      return "error";
    case "power":
    case "off":
      return "off";
    default:
      return "idle";
  }
}
const GATE_RISE = 0.37;

export type MachineView = Awaited<ReturnType<typeof createMachine>>;
const containers = new WeakMap<Scene, Map<string, Promise<AssetContainer>>>();

export async function createMachine(
  scene: Scene,
  url: AssetUrl,
  theme: string,
  spot: MachineSpot,
  /** Moves the whole hall. */
  hall?: TransformNode,
) {
  const path = machineModelPath(spot.facility, theme, spot.size);
  const cache = containers.get(scene) ?? new Map();
  containers.set(scene, cache);
  if (!cache.has(path))
    // The lanes of a larger machine share their meshes. As instances the others
    // would go away with the first one, which is joined below.
    cache.set(
      path,
      LoadAssetContainerAsync(url(path), scene, {
        pluginOptions: { gltf: { createInstances: false } },
      }),
    );
  const container: AssetContainer = await cache.get(path)!;
  const copy = container.instantiateModelsToScene((name) => name, false, {
    doNotInstantiate: true,
  });
  const root = new TransformNode("machine " + spot.id, scene);
  root.position.set(spot.x, 0, -spot.y);
  root.rotation.y = (spot.turns * Math.PI) / 2;
  for (const node of copy.rootNodes) node.parent = root;

  const gates = new Map<string, { node: TransformNode; rest: number }>();
  const moving = new Set<unknown>();
  const clips = new Map<string, AnimationGroup>();
  for (const group of copy.animationGroups) {
    // Gates open for the loads that really pass, not on a timer.
    for (const t of [...group.targetedAnimations])
      if (/ gate(_\d)?$/.test(t.target.name))
        group.removeTargetedAnimation(t.animation);
      else moving.add(t.target);
    group.start(false);
    group.pause();
    clips.set(group.name, group);
  }
  let meshes = root
    .getChildMeshes()
    .filter((m): m is Mesh => m instanceof Mesh);
  for (const mesh of meshes) {
    const m = mesh.material;
    if (m instanceof PBRMaterial && FAMILY[m.name])
      applySurfaceFinish(m, FAMILY[m.name]);
  }
  for (const node of root.getDescendants()) {
    const found = /^GEO-(inlet|outlet) gate(?:_(\d))?$/.exec(node.name);
    if (!found || !(node instanceof TransformNode)) continue;
    const port =
      (found[1] === "inlet" ? "solid_in" : "solid_out") +
      (found[2] ? "_" + found[2] : "");
    gates.set(port, { node, rest: node.position.y });
    moving.add(node);
  }
  // Join everything that never moves, one mesh per material.
  const still = new Map<PBRMaterial, Mesh[]>();
  for (const mesh of meshes) {
    if (!mesh.getTotalVertices() || !(mesh.material instanceof PBRMaterial))
      continue;
    let part: { parent: unknown } | null = mesh;
    while (part && !moving.has(part)) part = part.parent as typeof part;
    if (part) continue;
    still.set(mesh.material, [...(still.get(mesh.material) ?? []), mesh]);
  }
  for (const group of still.values()) {
    if (group.length < 2) continue;
    const joined = Mesh.MergeMeshes(group, true, true);
    // Merged geometry is in world space already.
    if (joined) {
      joined.name = "machine " + spot.id;
      joined.setParent(root);
    }
  }
  meshes = root.getChildMeshes().filter((m): m is Mesh => m instanceof Mesh);
  for (const m of meshes) m.isPickable = false;
  if (hall) root.parent = hall;

  let shown: Clip | undefined;
  let since = 0;
  const pose = (clip: Clip, part: number) => {
    const group = clips.get(clip);
    group?.goToFrame(group.from + (group.to - group.from) * part);
  };
  return {
    id: spot.id,
    meshes: meshes.filter((m) => m.getTotalVertices() > 0),
    /** A clip or a gate moves this node of the model. */
    moves: (node: unknown) => moving.has(node),
    /** `seconds` is simulation time, `progress` 0..1 through the batch. */
    update(
      seconds: number,
      status: PlantStatus,
      progress: number,
      batchSeconds: number,
    ) {
      const clip = clipFor(status);
      if (clip !== shown) {
        // Starting up after a power cut plays the start clip first.
        since = shown === undefined ? seconds - 9 : seconds;
        shown = clip;
      }
      const run = seconds - since;
      if (clip === "off") pose("off", Math.min(1, run / CLIP_SECONDS.off));
      else if (clip === "processing") {
        // Whole press strokes or turns per batch, finished with the batch.
        const strokes = Math.max(
          1,
          Math.round(batchSeconds / CLIP_SECONDS.processing),
        );
        pose("processing", (progress * strokes) % 1);
      } else pose(clip, (run / CLIP_SECONDS[clip]) % 1);
    },
    gate(port: string, open: number) {
      const gate = gates.get(port);
      if (gate) gate.node.position.y = gate.rest + GATE_RISE * open;
    },
    dispose() {
      for (const g of clips.values()) g.dispose();
      root.dispose();
    },
  };
}
