/**
 * The jump drive of the ship you are aboard and its quantum fuel tank (#248), with the clips of
 * `scripts/art_library/jump_drive/build.py`. Every moving part is one mesh for its paint and one for each
 * colour of light, so a drive costs half the draws of its file.
 */
import type { Animation } from "@babylonjs/core/Animations/animation";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  jumpDrivePlace,
  type JumpPartPlace,
} from "@sidereal/sim/jump-drive-place";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { applySurfaceFinish } from "../molded-plastic";
import { fleetMaterialChannel } from "../prefab-ship/fleet-components";
import {
  componentMatrix,
  GLTF_TO_ZUP,
  multiply,
  prefabFrameMatrix,
} from "../prefab-ship/frames";
import {
  isShipKitSlot,
  roleSlotMaterial,
  slotOfMaterialName,
} from "../prefab-ship/materials";
import { bake } from "../station-shops/bake";
import { jumpDriveMoment, type JumpDriveState } from "./clock";

export { jumpDriveMoment, type JumpDriveState } from "./clock";

const FILES = "/assets/jump-drive/r001/";
const TURNS = { fore: 0, port: 1, aft: 2, starboard: 3 } as const;
/** The light of the other space, the same in every livery: colour and strength at a full charge. */
const LIGHTS = {
  quantum: [0.27, 0.035, 0.9, 1.25],
  stream: [0.08, 0.7, 1, 1.15],
  spark: [1, 0.5, 0.08, 1.5],
} as const;
type LightName = keyof typeof LIGHTS;
/** Violet that burns brighter turns pink on the screen. */
const VIOLET_MOST = 1.15;

interface Part {
  readonly root: TransformNode;
  readonly nodes: ReadonlyMap<string, TransformNode>;
  readonly clips: ReadonlyMap<
    string,
    readonly { node: TransformNode; animation: Animation; frames: number }[]
  >;
  readonly lamps: Readonly<Record<LightName, PBRMaterial>>;
}

/** Nothing of a part this small is drawn. */
const GONE = 0.001;
function pose(part: Part, clip: string, t: number) {
  for (const { node, animation, frames } of part.clips.get(clip) ?? []) {
    const value: unknown = animation.evaluate(t * frames);
    if (value instanceof Quaternion)
      (node.rotationQuaternion ??= new Quaternion()).copyFrom(value);
    else if (value instanceof Vector3)
      (animation.targetProperty === "scaling"
        ? node.scaling
        : node.position
      ).copyFrom(value);
  }
  for (const node of part.nodes.values()) {
    const { x, y, z } = node.scaling;
    node.setEnabled(Math.min(x, y, z) > GONE);
  }
}
function burn({ lamps }: Part, glow: number) {
  for (const name of Object.keys(LIGHTS) as LightName[])
    lamps[name].emissiveIntensity =
      LIGHTS[name][3] *
      (name === "quantum" ? Math.min(glow, VIOLET_MOST) : glow);
}

async function loadPart(
  scene: Scene,
  file: string,
  theme: ShipPrefabDocumentV1["theme"],
  parent: TransformNode,
  gone: () => boolean,
): Promise<Part | undefined> {
  const asset = await LoadAssetContainerAsync(FILES + file, scene, {
    pluginExtension: ".glb",
  });
  if (gone()) {
    asset.dispose();
    return;
  }
  const root = new TransformNode(`jump:${file}`, scene),
    lit = new PBRMaterial(`jump:${file}:paint`, scene),
    glow = new PBRMaterial(`jump:${file}:unused`, scene);
  root.parent = parent;
  // The finish that gives the machines of a ship their strong colours.
  setPbrLightBudget(lit, GAME_PBR_LIGHT_LIMIT);
  applySurfaceFinish(lit, "plastic-colour");
  const lamps = Object.fromEntries(
    Object.entries(LIGHTS).map(([name, [r, g, b, strength]]) => {
      const lamp = new PBRMaterial(`jump:${file}:${name}`, scene);
      lamp.emissiveColor = new Color3(r, g, b);
      lamp.albedoColor = lamp.emissiveColor.scale(0.15);
      lamp.emissiveIntensity = strength / 2;
      lamp.metallic = 0;
      lamp.roughness = 0.35;
      return [name, lamp];
    }),
  ) as unknown as Part["lamps"];
  // The paint of this ship, as its other machines wear it.
  const paint = new Map<string, PBRMaterial>();
  for (const mesh of asset.meshes) {
    const name = mesh.material?.name.split(/[@~.]/)[0] ?? "",
      slot = slotOfMaterialName(fleetMaterialChannel(name) ?? "");
    if (name in LIGHTS || !slot || !isShipKitSlot(slot)) continue;
    let wears = paint.get(name);
    if (!wears) {
      wears = new PBRMaterial(`jump:${name}`, scene);
      wears.albedoColor = roleSlotMaterial(
        scene,
        theme,
        slot,
        "equipment",
      ).albedoColor.clone();
      paint.set(name, wears);
    }
    mesh.material = wears;
  }
  const nodes = new Map<string, TransformNode>();
  const drawn = asset.meshes.filter(
    (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
  );
  const owner = (mesh: Mesh) =>
    /_primitive\d+$/.test(mesh.name) ? (mesh.parent as TransformNode) : mesh;
  for (const source of new Set(drawn.map(owner))) {
    source.scaling.setAll(1);
    source.rotationQuaternion = Quaternion.Identity();
    const home = Matrix.Invert(source.computeWorldMatrix(true)),
      node = new TransformNode(`jump:${source.name}`, scene);
    node.parent = root;
    node.position.copyFrom(source.position);
    const own = drawn.filter((mesh) => owner(mesh) === source),
      groups = new Map<string, Mesh[]>();
    for (const mesh of own) {
      const name = mesh.material?.name.split(/[@~.]/)[0] ?? "",
        key = name in LIGHTS ? name : "paint";
      groups.set(key, [...(groups.get(key) ?? []), mesh]);
    }
    for (const [key, meshes] of groups) {
      const lamp = key in LIGHTS ? lamps[key as LightName] : undefined;
      for (const mesh of bake(
        `jump:${source.name}:${key}`,
        meshes,
        lamp ? { lit: lamp, glow: lamp } : { lit, glow: lit },
        scene,
        { origin: home },
      ).parts) {
        mesh.parent = node;
        mesh.isVisible = true;
        // Light has one colour: its material says it.
        mesh.useVertexColors = !lamp;
      }
    }
    nodes.set(source.name, node);
  }
  const clips = new Map(
    asset.animationGroups.map((group) => [
      group.name,
      group.targetedAnimations.flatMap(({ target, animation }) => {
        const node = nodes.get((target as TransformNode).name);
        return node ? [{ node, animation, frames: group.to }] : [];
      }),
    ]),
  );
  asset.dispose();
  for (const material of [...paint.values(), glow]) material.dispose();
  root.onDisposeObservable.addOnce(() => {
    for (const material of [lit, ...Object.values(lamps)]) material.dispose();
  });
  return { root, nodes, clips, lamps };
}

export interface JumpDriveShip {
  readonly doc: ShipPrefabDocumentV1;
  readonly catalog: PrefabComponentCatalog;
}

export function createShipJumpDrive(scene: Scene, parent: TransformNode) {
  let home: TransformNode | undefined,
    ship: ShipPrefabDocumentV1 | undefined,
    size = "",
    drive: Part | undefined,
    tank: Part | undefined,
    charge = 0,
    last = "",
    disposed = false;
  const clear = () => {
    home?.dispose();
    drive?.root.dispose();
    tank?.root.dispose();
    home = ship = drive = tank = undefined;
    size = last = "";
  };
  function stand(
    { at, facing }: JumpPartPlace,
    file: string,
    doc: ShipPrefabDocumentV1,
    done: (part: Part) => void,
  ) {
    const under = home!,
      node = new TransformNode("jump-place", scene);
    node.parent = under;
    Matrix.FromArray(
      multiply(
        multiply(
          GLTF_TO_ZUP,
          componentMatrix(at, G.deck.floorTopTexels * TEXEL, TURNS[facing]),
        ),
        prefabFrameMatrix(prefabOrigin(doc)),
      ),
    ).decompose(
      node.scaling,
      (node.rotationQuaternion = new Quaternion()),
      node.position,
    );
    loadPart(
      scene,
      file,
      doc.theme,
      node,
      () => disposed || home !== under,
    ).then(
      (part) => part && done(part),
      () => {
        /* A picture that does not come must not stop the game. */
      },
    );
  }
  return {
    /** True when something changed in the picture. */
    update(
      state: JumpDriveState | undefined,
      on: JumpDriveShip | undefined,
      seconds: number,
      dt: number,
      still: boolean,
    ): boolean {
      const had = !!home?.isEnabled();
      if (!state || !on) {
        // Kept while the roof is on, dropped with the drive.
        if (!state) clear();
        else home?.setEnabled(false);
        return had;
      }
      if (ship !== on.doc || size !== state.tank) {
        clear();
        ship = on.doc;
        size = state.tank;
        charge = state.charge;
        home = new TransformNode("jump-drive", scene);
        home.parent = parent;
        const place = jumpDrivePlace(on.doc, on.catalog, state.tank);
        if (place) {
          stand(place.drive, `jump-drive.${place.size}.glb`, on.doc, (part) => {
            drive = part;
          });
          if (place.tank)
            stand(
              place.tank,
              `quantum-tank.${state.tank}.glb`,
              on.doc,
              (part) => {
                tank = part;
              },
            );
        }
      }
      home!.setEnabled(true);
      // The server tells the charge a few times a second.
      const step = state.charge - charge;
      charge =
        state.phase === "charging" && step > 0 && step < 0.3
          ? charge + step * (1 - Math.exp(-6 * dt))
          : state.charge;
      const moment = jumpDriveMoment({ ...state, charge }, seconds, still);
      const now = `${moment.clip}:${moment.t.toFixed(4)}:${moment.glow.toFixed(2)}:${state.fuel.toFixed(3)}:${!!drive}:${!!tank}`;
      if (now === last && had) return false;
      last = now;
      if (drive) {
        pose(drive, moment.clip, moment.t);
        burn(drive, moment.glow);
      }
      if (tank) {
        pose(tank, "fill", state.fuel);
        burn(tank, 0.75);
      }
      return true;
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}
