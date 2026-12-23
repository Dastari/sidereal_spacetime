/**
 * The guns on the arms of a station (#490). For now the turrets of the ships stand
 * there in the station's colours: guns of its own are still to be drawn. Which weapon
 * a mount has comes from the station's services; only `load` below knows its model.
 *
 * Every model is baked to a lit and a glowing mesh and its copies are instances, so
 * all guns together cost two draws for each kind of weapon.
 */
import "@babylonjs/core/Meshes/instancedMesh";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import { setMeshRole } from "../mesh-roles";
import { fleetBytes, fleetModel } from "../prefab-ship/fleet-components";
import { stationGunOrigins } from "../station-gun-origins";
import { bake, type Finishes } from "../station-shops/bake";

/** The station's paint, by the slot that the ship models name. */
const PAINT: Record<string, string> = {
  primary: "#cfc9c0",
  secondary: "#2c3358",
  accent: "#a3193f",
  trim: "#3a4058",
  metal: "#7d828c",
  dark: "#23252e",
};
/** A gun looks ahead again so long after its last shot. */
const REST_AFTER_S = 8;
/** How fast it turns to a target and back, per second. */
const TURN_RATE = 14,
  RETURN_RATE = 1.5;

/** The model of a weapon with -Z ahead and its foot at zero. */
async function load(scene: Scene, component: string, finishes: Finishes) {
  const kit = fleetModel(component);
  if (!kit) return [];
  const asset = await SceneLoader.LoadAssetContainerAsync(
    "",
    await fleetBytes(kit.sha256, kit.bytes),
    scene,
    undefined,
    ".glb",
  );
  for (const material of asset.materials) {
    const paint = PAINT[material.name.replace(/^slot\d+_/, "")];
    if (paint && material instanceof PBRMaterial)
      material.albedoColor = Color3.FromHexString(paint).toLinearSpace();
  }
  const { parts } = bake(
    `station-gun:${component}`,
    asset.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
    ),
    finishes,
    scene,
    { origin: Matrix.Identity() },
  );
  asset.dispose();
  return parts;
}

export function createStationGuns(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  loadModel: typeof load = load,
) {
  const root = new TransformNode("station-guns", scene);
  root.parent = parent;
  const finishes: Finishes = {
    lit: new PBRMaterial("station-guns", scene),
    glow: new PBRMaterial("station-guns-glow", scene),
  };
  finishes.lit.metallic = 0.25;
  finishes.lit.roughness = 0.55;
  finishes.glow.unlit = true;
  interface Gun {
    node: TransformNode;
    component: string;
    rest: number;
    turn: number;
    to: number;
    shotAt: number;
  }
  const guns = new Map(
    [...stationGunOrigins(plan)].map(
      ([id, { component, ...at }]): [string, Gun] => {
        const node = new TransformNode(`station-gun:${id}`, scene);
        node.parent = root;
        node.position.set(at.x, at.deck, at.z);
        node.rotation.y = at.rest;
        return [
          id,
          { node, component, rest: at.rest, turn: 0, to: 0, shotAt: -Infinity },
        ];
      },
    ),
  );
  const models: Mesh[] = [];
  let disposed = false,
    /** Copies came since the last update. */
    added = false,
    last: number | undefined;
  for (const component of new Set([...guns.values()].map((g) => g.component)))
    void loadModel(scene, component, finishes).then(
      (parts) => {
        if (disposed) return parts.forEach((mesh) => mesh.dispose());
        models.push(...parts);
        for (const mesh of parts) {
          mesh.layerMask = 0x0fffffff;
          setMeshRole(mesh, "environment");
          for (const gun of guns.values())
            if (gun.component === component) {
              const copy = mesh.createInstance(mesh.name);
              copy.parent = gun.node;
              copy.isPickable = false;
              setMeshRole(copy, "environment");
            }
        }
        added = parts.length > 0;
      },
      () => {
        // The arm stands without its gun; the shots are drawn all the same.
      },
    );
  return {
    /** For the weapon effects: how far each gun that shoots is turned from its rest. */
    aim(headings: ReadonlyMap<string, number>, seconds: number) {
      for (const [id, turn] of headings) {
        const gun = guns.get(id);
        if (!gun || !Number.isFinite(turn)) continue;
        gun.to = turn;
        gun.shotAt = seconds;
      }
    },
    /** True while something changed or moves. */
    update(seconds: number, reduced: boolean): boolean {
      const dt = Math.min(0.1, Math.max(0, seconds - (last ?? seconds)));
      last = seconds;
      let changed = added;
      added = false;
      for (const gun of guns.values()) {
        const back = seconds - gun.shotAt > REST_AFTER_S;
        if (back) gun.to = 0;
        // The short way round.
        const left = Math.atan2(
          Math.sin(gun.to - gun.turn),
          Math.cos(gun.to - gun.turn),
        );
        if (Math.abs(left) < 1e-3) continue;
        gun.turn += reduced
          ? left
          : left * Math.min(1, dt * (back ? RETURN_RATE : TURN_RATE));
        gun.node.rotation.y = gun.rest + gun.turn;
        changed = true;
      }
      return changed;
    },
    dispose() {
      disposed = true;
      root.dispose();
      for (const mesh of models) mesh.dispose();
      finishes.lit.dispose();
      finishes.glow.dispose();
    },
  };
}
