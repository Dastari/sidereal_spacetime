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
  machineTechnology,
  type MACHINE_CLIPS,
} from "@sidereal/content/factory";
import type { MachineSpot } from "@sidereal/sim/conveyor-layout";
import type { PlantStatus } from "@sidereal/sim/factory-floor";
import { applySurfaceFinish, type SurfaceFamily } from "../molded-plastic";
import { machineCover } from "../machine-damage";
import { factoryMotion, paintMachine } from "./technology";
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
/** What the ready lamp says while a machine stands still. Green: nothing is wrong, it only has no
 * order. Amber as on a belt that waits: it wants something from a person. */
export function readyLampFor(
  status: PlantStatus,
  seconds: number,
): "ready" | "wait" | "none" {
  // Goods are missing: it burns on and off slowly.
  if (status === "starved") return seconds % 2.4 < 1.6 ? "wait" : "none";
  // Nothing more fits in: a quick double flash.
  if (status === "blocked") {
    const at = seconds % 1.2;
    return at < 0.2 || (at > 0.4 && at < 0.6) ? "wait" : "none";
  }
  return "ready";
}
const WAIT_LAMP = [1, 0.46, 0.03] as const;
const waitLamps = new WeakMap<PBRMaterial, PBRMaterial>();
/** The lamp glass of the ready lamp, in amber. */
function waitLamp(ready: PBRMaterial) {
  let lamp = waitLamps.get(ready);
  if (!lamp) {
    lamp = ready.clone("Waiting");
    // Its own colour as well: green glass under amber light looks yellow.
    lamp.albedoColor.set(...WAIT_LAMP);
    lamp.emissiveColor.set(...WAIT_LAMP);
    waitLamps.set(ready, lamp);
  }
  return lamp;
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
  far = false,
  target?: string,
) {
  const level = machineTechnology(spot.facility, spot.technology);
  const path = machineModelPath(
    spot.facility,
    theme,
    spot.size,
    level,
    far,
    target,
  );
  const key = level === 1 ? path : theme + "/" + path;
  const cache = containers.get(scene) ?? new Map();
  containers.set(scene, cache);
  if (!cache.has(key))
    // The lanes of a larger machine share their meshes. As instances the others
    // would go away with the first one, which is joined below.
    cache.set(
      key,
      LoadAssetContainerAsync(url(path), scene, {
        pluginOptions: { gltf: { createInstances: false } },
      }),
    );
  const container: AssetContainer = await cache.get(key)!;
  const copy = container.instantiateModelsToScene((name) => name, false, {
    doNotInstantiate: true,
  });
  const root = new TransformNode("machine " + spot.id, scene);
  root.position.set(spot.x, 0, -spot.y);
  root.rotation.y = (spot.turns * Math.PI) / 2;
  for (const node of copy.rootNodes) node.parent = root;

  const motion = level > 1 ? factoryMotion(root, spot.id) : undefined;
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
  const poweredFaces: Mesh[] = [];
  for (const mesh of meshes) {
    const m = mesh.material;
    if (motion && m instanceof PBRMaterial) {
      paintMachine(m, theme);
      // Screens and hot stock mounted on other joints are outside the
      // GLB light group. Keep them individually switchable after batching.
      if (
        /^(Plasma|Output|Status display|Torch)$/.test(m.name) &&
        !/^GEO-(lit|dark|tap stream)(_|$)/.test(mesh.parent?.name ?? "") &&
        !/^GEO-(lit|dark|tap stream)(_|$)/.test(mesh.name)
      ) {
        moving.add(mesh);
        poweredFaces.push(mesh);
      }
    }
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
  // The ready lamp once more in amber, at the same place.
  const lamps: { ready: TransformNode; wait: TransformNode }[] = [];
  for (const ready of meshes) {
    if (
      !/^GEO-ready(_\d)?$/.test(ready.name) ||
      !(ready.material instanceof PBRMaterial)
    )
      continue;
    const wait = ready.clone("GEO-wait", ready.parent, true)!;
    wait.material = waitLamp(ready.material);
    wait.scaling.setAll(0);
    moving.add(wait);
    lamps.push({ ready, wait });
  }
  // Join everything that never moves, one mesh per material.
  function stationary(mesh: Mesh) {
    let part: { parent: unknown } | null = mesh;
    while (part && !moving.has(part)) part = part.parent as typeof part;
    return !part;
  }
  const still = new Map<PBRMaterial, Mesh[]>();
  for (const mesh of meshes) {
    if (!mesh.getTotalVertices() || !(mesh.material instanceof PBRMaterial))
      continue;
    if (!stationary(mesh)) continue;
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

  let cover: Mesh | undefined,
    loss = 0;
  let shown: Clip | undefined;
  let since = 0;
  const pose = (clip: Clip, part: number) => {
    const group = clips.get(clip);
    group?.goToFrame(group.from + (group.to - group.from) * part);
  };
  return {
    id: spot.id,
    articulated: !!motion,
    meshes: meshes.filter((m) => m.getTotalVertices() > 0),
    /** A clip or a gate moves this node of the model. */
    moves: (node: unknown) => moving.has(node),
    /** `seconds` is simulation time, `progress` 0..1 through the batch. */
    update(
      seconds: number,
      status: PlantStatus,
      progress: number,
      batchSeconds: number,
      damage?: number,
      overheated?: boolean,
    ) {
      motion?.advance(seconds, status, damage, overheated);
      // Plain models have a power-down clip but no broken joint. Older
      // lines may report a stoppage without giving the remaining HP.
      const next = motion
        ? 0
        : damage === 1 || (damage === undefined && status === "damaged")
          ? 2
          : damage
            ? 1
            : 0;
      const phase = next === 2 ? "broken" : motion?.state.phase;
      const clip =
        phase === "broken"
          ? "off"
          : phase === "starting"
            ? "on"
            : phase === "repaired"
              ? "idle"
              : clipFor(status);
      if (clip !== shown) {
        // Starting up after a power cut plays the start clip first.
        since = shown === undefined ? seconds - 9 : seconds;
        shown = clip;
      }
      const run = seconds - since;
      if (clip === "off")
        pose(
          "off",
          phase === "broken" ? 1 : Math.min(1, run / CLIP_SECONDS.off),
        );
      else if (clip === "on") pose("on", motion!.state.speed);
      else if (clip === "processing") {
        // Whole press strokes or turns per batch, finished with the batch.
        const strokes = Math.max(
          1,
          Math.round(batchSeconds / CLIP_SECONDS.processing),
        );
        pose("processing", (progress * strokes) % 1);
      } else pose(clip, (run / CLIP_SECONDS[clip]) % 1);
      motion?.pose(seconds, progress);
      for (const face of poweredFaces)
        face.scaling.setAll(
          clip === "off" || (clip === "on" && motion!.state.speed < 0.28)
            ? 0
            : 1,
        );
      if (next !== loss) {
        cover?.dispose();
        loss = next;
        cover = loss
          ? machineCover(root, meshes.filter(stationary), loss === 2, spot.id)
          : undefined;
      }
      const lamp = clip === "idle" ? readyLampFor(status, seconds) : "ready";
      for (const { ready, wait } of lamps) {
        wait.scaling.setAll(lamp === "wait" ? 1 : 0);
        if (lamp !== "ready") ready.scaling.setAll(0);
      }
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
