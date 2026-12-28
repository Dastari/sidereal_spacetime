/**
 * The jump drive of the ship you are aboard and its quantum fuel tank (#248), with the clips of
 * `scripts/art_library/jump_drive/build.py`. Parts of one kind (the arms, the lamps, the weights) share a
 * mesh and are drawn at once.
 */
import { buildShadersAhead, framePassed } from "../mesh-readiness";
import type { Animation } from "@babylonjs/core/Animations/animation";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { FresnelParameters } from "@babylonjs/core/Materials/fresnelParameters";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { JUMP_PART_FILES } from "@sidereal/content/jump-parts";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  builtJumpParts,
  jumpDrivePlace,
  type JumpPartPlace,
} from "@sidereal/sim/jump-drive-place";
import { setGlowStrength } from "../glow-strength";
import { applySurfaceFinish } from "../molded-plastic";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { technologyOf } from "@sidereal/content/technology";
import type { TechnologyPiece } from "@sidereal/content/technology-art";
import { MachineState } from "../machine-state";
import { playback, type Playback } from "../orbital-motion";
import {
  fleetBytes,
  fleetModel,
  fleetMaterialChannel,
} from "../prefab-ship/fleet-components";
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
import { bake, dress } from "../station-shops/bake";
import {
  jumpDriveMoment,
  type JumpDriveClip,
  type JumpDriveMoment,
  type JumpDriveState,
} from "./clock";
import { createJumpLens, type JumpLens } from "./lens";

export * from "./clock";

const FILES = JUMP_PART_FILES;
const TURNS = { fore: 0, port: 1, aft: 2, starboard: 3 } as const;
/** The one light of the drive, in every livery. */
const LIGHT = new Color3(0.92, 0.96, 1);
/** Radius of the glass, metres: the bending ends at its inside. */
const GLASS_M = { lg: 0.72, xl: 0.86 } as const;
/** How long one clip takes to become the next, seconds. */
const BLEND_S: Partial<Record<JumpDriveClip, number>> = {
  jump: 0.12,
  destroyed: 0.1,
  hold: 0.4,
};
const BLEND_USUAL_S = 0.9;

interface Pose {
  readonly at: Vector3;
  readonly turn: Quaternion;
  readonly size: Vector3;
}
const posed = (): Pose => ({
  at: new Vector3(),
  turn: new Quaternion(),
  size: new Vector3(1, 1, 1),
});
interface ThinGroup {
  readonly meshes: readonly Mesh[];
  readonly matrices: Float32Array;
  readonly slots: readonly JumpPartNode[];
}
interface JumpPartNode {
  readonly name: string;
  readonly node?: TransformNode;
  readonly pose: Pose;
  readonly drawn: readonly AbstractMesh[];
  readonly was: Pose;
  readonly next: Pose;
  readonly clips: ReadonlyMap<string, readonly [Animation, number][]>;
}
export interface JumpPart {
  readonly root: TransformNode;
  readonly nodes: readonly JumpPartNode[];
  readonly thinGroups?: readonly ThinGroup[];
  readonly lamp: PBRMaterial;
  readonly meniscus?: PBRMaterial;
  readonly ball: StandardMaterial;
}

/** Of what one can see through, the glass is drawn first and then the ball. */
const GLASS_FIRST = 100;
/** Nothing of a part this small is drawn. */
const GONE = 0.001;
const scratchMatrix = new Matrix();

function syncThinGroups(groups: readonly ThinGroup[] | undefined) {
  if (!groups?.length) return;
  for (const group of groups) {
    let visible = 0;
    for (const slot of group.slots) {
      const { at, turn, size } = slot.pose;
      if (Math.min(size.x, size.y, size.z) <= GONE) continue;
      Matrix.ComposeToRef(size, turn, at, scratchMatrix);
      scratchMatrix.copyToArray(group.matrices, visible * 16);
      visible++;
    }
    for (const mesh of group.meshes) {
      if (visible === 0) {
        mesh.isVisible = false;
        mesh.thinInstanceCount = 0;
      } else {
        mesh.isVisible = true;
        mesh.thinInstanceCount = visible;
        mesh.thinInstanceBufferUpdated("matrix");
        mesh.thinInstanceRefreshBoundingInfo(false);
      }
    }
  }
}

/** `mix` 1 shows the clip, less than 1 still shows some of the picture that `keep` took. */
export function poseJumpPart(part: JumpPart, clip: string, t: number, mix = 1) {
  for (const { node, pose, drawn, was, next, clips } of part.nodes) {
    for (const [animation, frames] of clips.get(clip) ?? []) {
      const value: unknown = animation.evaluate(t * frames);
      if (value instanceof Quaternion) next.turn.copyFrom(value);
      else if (value instanceof Vector3)
        (animation.targetProperty === "scaling" ? next.size : next.at).copyFrom(
          value,
        );
    }
    if (mix < 1) {
      Vector3.LerpToRef(was.at, next.at, mix, pose.at);
      Vector3.LerpToRef(was.size, next.size, mix, pose.size);
      Quaternion.SlerpToRef(was.turn, next.turn, mix, pose.turn);
    } else {
      pose.at.copyFrom(next.at);
      pose.size.copyFrom(next.size);
      pose.turn.copyFrom(next.turn);
    }
    if (node) {
      node.position.copyFrom(pose.at);
      node.scaling.copyFrom(pose.size);
      node.rotationQuaternion!.copyFrom(pose.turn);
      const { x, y, z } = pose.size,
        seen = Math.min(x, y, z) > GONE;
      for (const mesh of drawn) mesh.isVisible = seen;
    }
  }
  syncThinGroups(part.thinGroups);
}
function keep(part: JumpPart) {
  for (const { pose, was } of part.nodes) {
    was.at.copyFrom(pose.at);
    was.size.copyFrom(pose.size);
    was.turn.copyFrom(pose.turn);
  }
}

const nameOf = (mesh: AbstractMesh) =>
  mesh.material?.name.split(/[@~.]/)[0] ?? "";

/** A drive, a tank or the canister in the paint of its ship. */
export async function loadJumpPart(
  scene: Scene,
  file: string | TechnologyPiece,
  theme: ShipPrefabDocumentV1["theme"],
  parent: TransformNode,
  gone: () => boolean,
): Promise<JumpPart | undefined> {
  const bytes =
    typeof file === "string" ? file : await fleetBytes(file.sha256, file.bytes);
  if (gone()) return;
  const asset = await LoadAssetContainerAsync(bytes, scene, {
    pluginExtension: ".glb",
    pluginOptions: { gltf: { createInstances: false } },
  });
  if (gone()) {
    asset.dispose();
    return;
  }
  const root = new TransformNode(
      `jump:${typeof file === "string" ? file : file.id}`,
      scene,
    ),
    lit = new PBRMaterial("jump:paint", scene),
    unused = new PBRMaterial("jump:unused", scene),
    lamp = new PBRMaterial("jump:lamp", scene),
    glass = new PBRMaterial("jump:glass", scene),
    puff = new StandardMaterial("jump:vapour", scene),
    ball = new StandardMaterial("jump:ball", scene);
  root.parent = parent;
  // The finish that gives the machines of a ship their strong colours.
  setPbrLightBudget(lit, GAME_PBR_LIGHT_LIMIT);
  applySurfaceFinish(lit, "plastic-colour");
  lamp.albedoColor = LIGHT.scale(0.25);
  lamp.emissiveColor = LIGHT.clone();
  lamp.metallic = 0;
  lamp.roughness = 0.4;
  // Thick clear glass: nearly nothing in the middle, a pale edge, a sharp highlight.
  glass.albedoColor = new Color3(0.5, 0.6, 0.68);
  glass.alpha = 0.22;
  glass.metallic = 0;
  glass.roughness = 0.08;
  glass.useAlphaFresnel = true;
  glass.useSpecularOverAlpha = true;
  glass.useRadianceOverAlpha = true;
  setPbrLightBudget(glass, GAME_PBR_LIGHT_LIMIT);
  // Soft balls of vapour: thick in the middle, nothing at the edge.
  puff.disableLighting = true;
  puff.emissiveColor = new Color3(0.72, 0.77, 0.84);
  puff.specularColor = Color3.Black();
  puff.alpha = 0.42;
  const soft = new FresnelParameters();
  soft.leftColor = Color3.Black();
  soft.rightColor = Color3.White();
  soft.power = 2.6;
  puff.opacityFresnelParameters = soft;
  // Drawn after the glass before it, so that no shine of the glass lifts its black.
  ball.alpha = 0.9999;
  ball.forceDepthWrite = true;
  ball.fogEnabled = false;
  ball.disableLighting = true;
  ball.diffuseColor = Color3.Black();
  ball.specularColor = Color3.Black();
  ball.emissiveColor = Color3.Black();
  const thin = new FresnelParameters();
  thin.leftColor = Color3.White();
  thin.rightColor = Color3.Black();
  // Only the outermost few per cent of the ball.
  thin.bias = 0.7;
  thin.power = 5;
  ball.emissiveFresnelParameters = thin;
  // The ship's glow asks for one colour of a whole mesh: the edge would lift the black, the vapour would shine.
  for (const material of [ball, puff])
    Object.assign(material, { emissiveIntensity: 0 });
  const meniscus = asset.meshes.some((m) => m.name === "drift")
    ? lamp.clone("jump:fuel-edge")
    : undefined;
  if (meniscus) {
    lamp.emissiveColor = new Color3(0.005, 0.125, 0.83);
    lamp.albedoColor = new Color3(0.005, 0.024, 0.1);
    meniscus.emissiveColor = new Color3(0.32, 0.76, 1);
  }
  const own: Record<string, Material> = {
    light: lamp,
    glass_dark: glass,
    puff,
    ball,
  };
  // The paint of this ship, as its other machines wear it.
  const paint = new Map<string, PBRMaterial>();
  for (const mesh of asset.meshes) {
    const name = nameOf(mesh),
      slot = slotOfMaterialName(fleetMaterialChannel(name) ?? "");
    if (!slot || !isShipKitSlot(slot) || name in own) continue;
    let wears = paint.get(name);
    if (!wears) {
      wears = new PBRMaterial(`jump:${name}`, scene);
      wears.albedoColor = roleSlotMaterial(
        scene,
        theme,
        slot,
        "equipment",
      ).albedoColor.clone();
      // One finish for all paints: bare metal must still stand apart from white.
      if (slot === "metal") wears.albedoColor.scaleInPlace(0.5);
      paint.set(name, wears);
    }
    mesh.material = wears;
  }
  const solid = asset.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
    ),
    owner = (mesh: Mesh) =>
      /_primitive\d+$/.test(mesh.name) ? (mesh.parent as TransformNode) : mesh,
    sources = [...new Set(solid.map(owner))],
    kindCount = new Map<string, number>(),
    kinds = new Map<string, Mesh[]>(),
    thinByKind = new Map<string, { meshes: Mesh[]; slots: JumpPartNode[] }>(),
    nodes: JumpPartNode[] = [];
  for (const source of sources) {
    const kind = source.name.split(".")[0]!;
    kindCount.set(kind, (kindCount.get(kind) ?? 0) + 1);
  }
  for (const source of sources) {
    const kind = source.name.split(".")[0]!,
      repeated = (kindCount.get(kind) ?? 0) >= 2,
      next = posed(),
      pose = posed();
    next.at.copyFrom(source.position);
    next.size.copyFrom(source.scaling);
    if (source.rotationQuaternion)
      next.turn.copyFrom(source.rotationQuaternion);
    pose.at.copyFrom(next.at);
    pose.size.copyFrom(next.size);
    pose.turn.copyFrom(next.turn);
    const node = repeated
      ? undefined
      : new TransformNode(`jump:${source.name}`, scene);
    if (node) {
      node.parent = root;
      node.rotationQuaternion = pose.turn.clone();
      node.position.copyFrom(pose.at);
      node.scaling.copyFrom(pose.size);
    }
    let made = kinds.get(kind);
    const drawn: AbstractMesh[] = [];
    if (!made) {
      source.scaling.setAll(1);
      source.rotationQuaternion = Quaternion.Identity();
      const home = Matrix.Invert(source.computeWorldMatrix(true)),
        groups = new Map<string, Mesh[]>();
      for (const mesh of solid)
        if (owner(mesh) === source) {
          const name = nameOf(mesh),
            key = name in own ? name : "paint";
          groups.set(key, [...(groups.get(key) ?? []), mesh]);
        }
      made = [];
      for (const [key, meshes] of groups) {
        const mine =
          kind === "drift" && key === "light" && meniscus ? meniscus : own[key];
        for (const mesh of bake(
          `jump:${source.name}`,
          meshes,
          mine
            ? { lit: mine as PBRMaterial, glow: mine as PBRMaterial }
            : { lit, glow: lit },
          scene,
          { origin: home },
        ).parts) {
          mesh.useVertexColors = !mine;
          made.push(mesh);
        }
      }
      kinds.set(kind, made);
      for (const mesh of made) {
        mesh.parent = node ?? root;
        dress(mesh);
        if (repeated) mesh.metadata = { ...mesh.metadata, roomCullWhole: true };
        if (mesh.material === ball) mesh.alphaIndex = GLASS_FIRST + 1;
        else if (mesh.material === glass) mesh.alphaIndex = GLASS_FIRST;
      }
      if (!repeated) drawn.push(...made);
    }
    const clips = new Map<string, [Animation, number][]>();
    for (const group of asset.animationGroups)
      for (const { target, animation } of group.targetedAnimations)
        if (target === source)
          clips.set(group.name, [
            ...(clips.get(group.name) ?? []),
            [animation, group.to],
          ]);
    const entry: JumpPartNode = {
      name: source.name,
      node,
      pose,
      drawn,
      was: posed(),
      next,
      clips,
    };
    nodes.push(entry);
    if (repeated) {
      let group = thinByKind.get(kind);
      if (!group) {
        group = { meshes: made, slots: [] };
        thinByKind.set(kind, group);
      }
      group.slots.push(entry);
    }
  }
  const thinGroups: ThinGroup[] = [];
  for (const { meshes, slots } of thinByKind.values()) {
    const matrices = new Float32Array(slots.length * 16);
    for (const mesh of meshes)
      mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
    thinGroups.push({ meshes, matrices, slots });
  }
  syncThinGroups(thinGroups);
  const vapour = thinGroups.flatMap(({ meshes }) =>
    meshes.filter((mesh) => mesh.material === puff),
  );
  if (vapour.length)
    void buildShadersAhead(
      vapour,
      () => framePassed(scene),
      () => !root.isDisposed(),
      "thin",
    );
  asset.dispose();
  for (const material of [...paint.values(), unused]) material.dispose();
  root.onDisposeObservable.addOnce(() => {
    meniscus?.dispose();
    for (const material of [lit, lamp, glass, puff, ball]) material.dispose();
  });
  return { root, nodes, thinGroups, lamp, ball, meniscus };
}

/** One drive with its clips, its lamps and the light round its ball. */
export function createJumpDriveModel(
  scene: Scene,
  parent: TransformNode,
  size: "lg" | "xl",
  theme: ShipPrefabDocumentV1["theme"],
  files = FILES,
  model?: TechnologyPiece,
) {
  const lens = createJumpLens(scene),
    middle = new Vector3(),
    light = { glow: 0, rim: 0, bend: 0 };
  let part: JumpPart | undefined,
    ball: TransformNode | undefined,
    clip = "",
    since = 0,
    turn = 0,
    seen: JumpLens | undefined,
    before: Vector3 | undefined,
    disposed = false;
  const ready = loadJumpPart(
    scene,
    model ?? `${files}jump-drive.${size}.glb`,
    theme,
    parent,
    () => disposed,
  ).then((loaded) => {
    part = loaded;
    ball = loaded?.nodes.find(({ name }) => name === "ball")?.node;
    clip = "";
  });
  return {
    ready,
    /** True while one clip still turns into the next. */
    get settling() {
      return !part || since < BLEND_USUAL_S + 1;
    },
    show(
      moment: JumpDriveMoment & { hot?: boolean },
      dt: number,
      {
        still = false,
        bend = true,
        person = undefined as Vector3 | undefined,
      } = {},
    ) {
      if (!part || !ball) return;
      if (clip !== moment.clip) {
        keep(part);
        since = clip ? 0 : Infinity;
        clip = moment.clip;
      } else since += dt;
      const mix = Math.min(1, since / (BLEND_S[moment.clip] ?? BLEND_USUAL_S));
      poseJumpPart(part, moment.clip, moment.t, mix * mix * (3 - 2 * mix));
      // The light follows with it and never jumps.
      const follow =
        since === Infinity
          ? 1
          : 1 - Math.exp((moment.clip === "jump" ? -14 : -5) * dt);
      for (const key of ["glow", "rim", "bend"] as const)
        light[key] += (moment[key] - light[key]) * follow;
      setGlowStrength(part.lamp, light.glow);
      if (moment.hot) part.lamp.emissiveColor.set(1, 0.21, 0.025);
      else part.lamp.emissiveColor.copyFrom(LIGHT);
      part.ball.emissiveColor
        .copyFrom(LIGHT)
        .scaleInPlace(Math.min(1, light.rim * 0.8));
      if (!still) turn = (turn + dt * (0.4 + light.rim)) % (2 * Math.PI);
      ball.computeWorldMatrix(true);
      middle.copyFrom(ball.absolutePosition);
      before = person;
      seen =
        bend && ball.isEnabled()
          ? {
              at: middle,
              radius: ball.scaling.x,
              reach: GLASS_M[size] - 0.04,
              bend: light.bend,
              rim: light.rim,
              turn,
            }
          : undefined;
      lens.update(seen, before);
    },
    /** Nothing moved in the drive, but the camera may have: does the ball stand on the screen? */
    look: () => lens.update(seen, before),
    /** The roof is on: nothing bends. */
    hide: () => lens.update(undefined),
    /** Whether the bending pass is on the camera (review, tests). */
    get bending() {
      return lens.attached;
    },
    dispose() {
      disposed = true;
      lens.dispose();
      part?.root.dispose();
    },
  };
}

export interface JumpDriveShip {
  readonly doc: ShipPrefabDocumentV1;
  readonly catalog: PrefabComponentCatalog;
}

/** Seconds of the clip in which a drive breaks. */
const BREAKS = 3;
/** What stands in a ship of which the server tells nothing: at the counter of the yard. */
const RESTING: JumpDriveState = {
  ...{ phase: "standby", part: 0, charge: 0, fuel: 0 },
  damaged: false,
};
type Built = ReturnType<typeof builtJumpParts>;
const NOTHING: Built = {};
const NONE: readonly string[] = [];

export function jumpUpgrade(component?: string) {
  const pin = component && fleetModel(component);
  return pin && technologyOf(pin.id) > 1 ? pin : undefined;
}

export function showTank(
  tank: JumpPart,
  fuel: number,
  machine: MachineState,
  seconds: number,
) {
  const broken = machine.phase === "broken";
  const off = broken || machine.phase === "off";
  const hot = machine.phase === "overloaded";
  const shake = Math.sin(seconds * 9);
  poseJumpPart(tank, "fill", fuel);
  const intensity = off
    ? 0
    : machine.speed * (hot ? 1.3 : machine.damage ? 0.36 + 0.14 * shake : 0.55);
  if (tank.meniscus) {
    setGlowStrength(tank.meniscus, intensity * 1.7);
    if (hot) tank.lamp.emissiveColor.set(1, 0.14, 0.009);
    else tank.lamp.emissiveColor.set(0.005, 0.125, 0.83);
  }
  setGlowStrength(tank.lamp, intensity);
  // The header unseats under pressure and the valve comes loose on failure.
  for (const { name, node } of tank.nodes) {
    if (!node) continue;
    if (name === "valve") {
      node.setEnabled(!broken);
      const turn = off
        ? 0
        : machine.damage
          ? 0.65 + 0.1 * shake
          : machine.open + 0.12 * Math.sin(seconds * 2);
      Quaternion.RotationYawPitchRollToRef(
        turn,
        machine.damage * 0.8,
        0,
        node.rotationQuaternion!,
      );
      node.position.y += hot ? 0.055 + 0.025 * shake : machine.damage * 0.09;
    }
    if (name === "drift" && !off)
      node.position.y +=
        0.009 *
        Math.sin(seconds * (hot ? 9 : 3)) *
        machine.speed *
        Math.min(1, fuel * 8);
    if (name === "level" || name === "drift")
      node.setEnabled(!broken && fuel > 0);
  }
  // Keep a foot of the damaged tray on the deck as it tips.
  const tilt = broken ? 0.16 : machine.damage * 0.055;
  tank.root.rotation.z = tilt;
  tank.root.position.y = 0.75 * Math.sin(tilt);
}

export function createShipJumpDrive(scene: Scene, parent: TransformNode) {
  const defaults = playback();
  let tanker = new MachineState(),
    motor = new MachineState();
  let home: TransformNode | undefined,
    ship: ShipPrefabDocumentV1 | undefined,
    size: string | undefined = "",
    built: Built = NOTHING,
    builtOf: ShipPrefabDocumentV1 | undefined,
    drive: ReturnType<typeof createJumpDriveModel> | undefined,
    tank: JumpPart | undefined,
    drivePlace: TransformNode | undefined,
    tankPlace: TransformNode | undefined,
    charge = 0,
    breaking = 1,
    last = "",
    disposed = false;
  const clear = () => {
    home?.dispose();
    drive?.dispose();
    tank?.root.dispose();
    home = ship = drive = tank = undefined;
    drivePlace = tankPlace = undefined;
    tanker = new MachineState();
    motor = new MachineState();
    size = last = "";
  };
  function stand({ at, facing }: JumpPartPlace, doc: ShipPrefabDocumentV1) {
    const node = new TransformNode("jump-place", scene);
    node.parent = home!;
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
    return node;
  }
  return {
    /** True when something changed in the picture. `still`: no movement by itself; `bend`: light may bend;
     * `person`: where the player stands, who is not bent before the ball; `gone`: pieces of the plan
     * that a new design has moved or taken out. */
    update(
      told: JumpDriveState | undefined,
      on: JumpDriveShip | undefined,
      seconds: number,
      dt: number,
      still: boolean,
      bend = true,
      person?: Vector3,
      gone: readonly string[] = NONE,
      controls: Playback = defaults,
    ): boolean {
      const had = !!home?.isEnabled();
      if (on && builtOf !== on.doc) {
        builtOf = on.doc;
        built = builtJumpParts(on.doc, on.catalog);
      }
      const own = !!(built.drive || built.tank),
        state = told ?? (on && own ? RESTING : undefined);
      if (!state || !on) {
        // Kept while the roof is on, dropped with the drive.
        if (!state) clear();
        else {
          home?.setEnabled(false);
          drive?.hide();
        }
        return had;
      }
      const holds = own ? built.tank?.size : state.tank;
      if (ship !== on.doc || size !== holds) {
        clear();
        ship = on.doc;
        size = holds;
        charge = state.charge;
        const under = (home = new TransformNode("jump-drive", scene));
        home.parent = parent;
        // Parts of the plan stand where the plan says, one fitted afterwards where there is room.
        const place = own
            ? { ...built, size: on.doc.sizeClass === "XL" ? "xl" : "lg" }
            : jumpDrivePlace(on.doc, on.catalog, holds),
          theme = on.doc.theme,
          // A picture that does not come must not stop the game.
          lost = () => {};
        if (place) {
          if (place.drive) {
            drive = createJumpDriveModel(
              scene,
              (drivePlace = stand(place.drive, on.doc)),
              (built.drive?.component.split(".").at(-1) ?? place.size) as
                "lg" | "xl",
              theme,
              FILES,
              jumpUpgrade(built.drive?.component),
            );
            drive.ready.catch(lost);
          }
          if (place.tank)
            loadJumpPart(
              scene,
              jumpUpgrade(built.tank?.component) ??
                `${FILES}quantum-tank.${holds}.glb`,
              theme,
              (tankPlace = stand(place.tank, on.doc)),
              () => disposed || home !== under,
            ).then((part) => (tank = part), lost);
        }
      }
      home!.setEnabled(true);
      const driveSeen = !(built.drive && gone.includes(built.drive.id)),
        tankSeen = !(built.tank && gone.includes(built.tank.id));
      drivePlace?.setEnabled(driveSeen);
      tankPlace?.setEnabled(tankSeen);
      // The server tells the charge a few times a second.
      const step = state.charge - charge;
      charge =
        state.phase === "charging" && state.charge < 1 && step > 0 && step < 0.3
          ? charge + step * (1 - Math.exp(-6 * dt))
          : state.charge;
      // A drive-only projection can precede the ship power rows on entry.
      const feed =
        state.dark && controls.state !== "off"
          ? { ...controls, state: "off" as const }
          : controls;
      motor.advance(feed, built.drive && "mount:" + built.drive.id, dt);
      tanker.advance(feed, built.tank && "mount:" + built.tank.id, dt);
      const destroyed = state.destroyed || motor.phase === "broken";
      // Whoever comes later finds it broken; whoever is there sees it break, once.
      breaking = !destroyed
        ? 0
        : last && had
          ? Math.min(1, breaking + dt / BREAKS)
          : 1;
      const hot = motor.phase === "overloaded" && !destroyed;
      const moment = jumpDriveMoment(
          {
            ...state,
            charge,
            breaking,
            destroyed,
            damaged: state.damaged || motor.phase === "damaged",
            dark: state.dark || motor.phase === "off",
            ...(hot
              ? { phase: "cooldown", part: 0.5 }
              : motor.phase === "off"
                ? { phase: "standby", damaged: false }
                : {}),
          },
          seconds,
          still,
        ),
        now = `${moment.clip}:${moment.t.toFixed(4)}:${state.fuel.toFixed(3)}:${!!tank}:${bend}:${driveSeen}:${tankSeen}`;
      const animatedTank =
        !!tank &&
        !still &&
        tanker.phase !== "off" &&
        tanker.phase !== "broken" &&
        (tanker.damage > 0 ||
          (built.tank && technologyOf(built.tank.component) > 1));
      const signature = `${now}:${motor.phase}:${tanker.phase}:${motor.speed}:${tanker.speed}:${tanker.damage}`;
      if (
        signature === last &&
        had &&
        !animatedTank &&
        !hot &&
        !drive?.settling
      ) {
        drive?.look();
        return false;
      }
      last = signature;
      drive?.show(
        hot
          ? {
              ...moment,
              hot,
              glow: 1.2,
              t: still ? 0.5 : 0.5 + 0.28 * Math.sin(seconds * 3),
            }
          : moment,
        dt,
        { still, bend, person },
      );
      if (tank) showTank(tank, state.fuel, tanker, still ? 0 : seconds);
      return true;
    },
    get bending() {
      return !!drive?.bending;
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}
