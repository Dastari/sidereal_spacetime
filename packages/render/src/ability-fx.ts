import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { setMeshRole } from "./mesh-roles";

/** One skill at work on a body (the `visible_ability_cues` row). */
export interface AbilityCueState {
  key: string;
  characterId: string;
  ability: string;
  /** Whom it works on; for some skills, people with commas between them. */
  target?: string;
  startedMicros?: bigint;
  untilMicros?: bigint;
}
/** Every skill that others can see has its own ring at the feet, wider than the medkit's. */
export const CUE_RINGS: Readonly<
  Record<
    string,
    { color: string; diameterM: number; line?: true; thrown?: true }
  >
> = {
  brace: { color: "#38a8ff", diameterM: 1.3 },
  "slow-dose": { color: "#2ff0a4", diameterM: 1.45 },
  "jury-rig": { color: "#ff9a2e", diameterM: 1.6 },
  "push-it": { color: "#4fb4ff", diameterM: 1.6 },
  "map-swap": { color: "#b58cff", diameterM: 1.75 },
  "throw-line": { color: "#5fe3ff", diameterM: 1.6, line: true },
  // A bright line joins the body to everybody it works on.
  "cover-me": { color: "#ffd23f", diameterM: 1.9, line: true },
  "throw-medkit": { color: "#2ff0a4", diameterM: 1.45, thrown: true },
  // Shown at the feet of whoever caught it.
  "caught-medkit": { color: "#2ff0a4", diameterM: 1.3 },
};
function glowMaterial(scene: Scene, name: string, color: string) {
  const material = new StandardMaterial(name, scene);
  material.disableLighting = true;
  material.backFaceCulling = false;
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString(color).toLinearSpace();
  return material;
}

/** Heights over the feet where a throw begins and ends, and how long the streak behind it is. */
const THROW_FROM_M = 1.35,
  THROW_TO_M = 1.1,
  STREAK_M = 0.8;

/** Shows everyone who sees the body which skill works on it, for as long as the server says so. */
export function createAbilityFx(
  scene: Scene,
  shipRoot: TransformNode,
  options: {
    bodyOf: (characterId: string) => { root: TransformNode } | undefined;
    reducedMotion: () => boolean;
    onMesh?: (mesh: AbstractMesh) => void;
    /** The medkit that flies, loaded for the first throw. Without it only its streak shows. */
    loadKit?: () => Promise<TransformNode>;
    now?: () => number;
  },
) {
  const now = options.now ?? (() => performance.now());
  interface Flight {
    to: string;
    from?: Vector3;
    began: number;
    lastsMs: number;
    streak: Mesh;
    kit?: TransformNode;
  }
  interface Entry {
    ring: Mesh;
    characterId: string;
    lines: { mesh: Mesh; to: string }[];
    flight?: Flight;
  }
  let kit: TransformNode | undefined,
    asked = false,
    disposed = false;
  const loadKit = () => {
    if (asked || !options.loadKit) return;
    asked = true;
    void options.loadKit().then(
      (root) => {
        if (disposed) return root.dispose();
        kit = root;
        kit.parent = shipRoot;
        kit.setEnabled(false);
      },
      // The streak alone still shows the throw.
      () => undefined,
    );
  };
  const live = new Map<string, Entry>(),
    materials = new Map<string, StandardMaterial>();
  const along = new Vector3();
  const spot = new Vector3(),
    before = new Vector3();
  /** Where it is after this share of the way: a low arc to where the person is now. */
  const onArc = (from: Vector3, to: Vector3, share: number, out: Vector3) => {
    Vector3.LerpToRef(from, to, share, out);
    out.y +=
      4 * share * (1 - share) * (0.25 + 0.08 * Vector3.Distance(from, to));
  };
  const fly = (flight: Flight, thrower: TransformNode | undefined) => {
    const target = options.bodyOf(flight.to)?.root,
      share = (now() - flight.began) / flight.lastsMs,
      seen = !!thrower && !!target && !target.isDisposed() && share < 1;
    if (seen && !flight.kit && kit)
      flight.kit =
        kit.instantiateHierarchy(shipRoot, { doNotInstantiate: true }) ??
        undefined;
    flight.streak.setEnabled(seen);
    flight.kit?.setEnabled(seen);
    if (!seen) return;
    flight.from ??= thrower.position.add(new Vector3(0, THROW_FROM_M, 0));
    const to = target.position.add(new Vector3(0, THROW_TO_M, 0)),
      way = Math.max(0.01, Vector3.Distance(flight.from, to));
    onArc(flight.from, to, share, spot);
    onArc(flight.from, to, Math.max(0, share - STREAK_M / way), before);
    if (flight.kit) {
      flight.kit.position.copyFrom(spot);
      flight.kit.rotationQuaternion = null;
      flight.kit.rotation.set(
        options.reducedMotion() ? 0 : share * Math.PI * 2,
        Math.atan2(to.x - flight.from.x, to.z - flight.from.z),
        0,
      );
    }
    stretch(flight.streak, before, spot);
  };
  /** Lays a cylinder of one metre between two points. */
  const stretch = (mesh: Mesh, from: Vector3, to: Vector3) => {
    to.subtractToRef(from, along);
    const length = Math.max(0.01, along.length());
    mesh.position.copyFrom(from).addInPlace(along.scale(0.5));
    mesh.scaling.y = length;
    Quaternion.FromUnitVectorsToRef(
      Vector3.UpReadOnly,
      along.scaleInPlace(1 / length),
      mesh.rotationQuaternion!,
    );
  };
  const place = (entry: Entry) => {
    const root = options.bodyOf(entry.characterId)?.root,
      shown = !!root && !root.isDisposed() && root.isEnabled();
    entry.ring.setEnabled(shown);
    for (const { mesh, to } of entry.lines) {
      const other = options.bodyOf(to)?.root,
        joined = shown && !!other && !other.isDisposed() && other.isEnabled();
      mesh.setEnabled(joined);
      if (!joined) continue;
      stretch(mesh, root.position, other.position);
      mesh.position.y += 1.1;
    }
    if (entry.flight) fly(entry.flight, shown ? root : undefined);
    if (!shown) return;
    entry.ring.position.copyFrom(root.position);
    entry.ring.position.y += 0.06;
    entry.ring.scaling.setAll(
      options.reducedMotion()
        ? 1
        : 1 + 0.05 * Math.sin((performance.now() / 400) * Math.PI),
    );
  };
  const remove = ({ ring, lines, flight }: Entry) => {
    ring.dispose();
    flight?.streak.dispose();
    flight?.kit?.dispose();
    for (const { mesh } of lines) mesh.dispose();
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    for (const entry of live.values()) place(entry);
  });
  return {
    sync(cues: readonly AbilityCueState[]) {
      const current = new Set(cues.map((cue) => cue.key));
      for (const [key, entry] of live)
        if (!current.has(key)) {
          remove(entry);
          live.delete(key);
        }
      for (const cue of cues) {
        const { key, ability, characterId, target } = cue;
        const look = CUE_RINGS[ability];
        if (!look || live.has(key)) continue;
        let material = materials.get(ability);
        if (!material)
          materials.set(
            ability,
            (material = glowMaterial(scene, "ability-" + ability, look.color)),
          );
        const ring = CreateTorus(
          "ability-ring",
          { diameter: look.diameterM, thickness: 0.045, tessellation: 40 },
          scene,
        );
        ring.parent = shipRoot;
        ring.material = material;
        ring.isPickable = false;
        setMeshRole(ring, "effect");
        options.onMesh?.(ring);
        const people = look.line && target ? target.split(",") : [];
        const beam = (name: string) => {
          const mesh = CreateCylinder(
            name,
            { height: 1, diameter: 0.05, tessellation: 8 },
            scene,
          );
          mesh.parent = shipRoot;
          mesh.material = material!;
          mesh.isPickable = false;
          mesh.rotationQuaternion = Quaternion.Identity();
          setMeshRole(mesh, "effect");
          options.onMesh?.(mesh);
          return mesh;
        };
        const entry: Entry = {
          ring,
          characterId,
          lines: people.map((to) => ({ mesh: beam("ability-line"), to })),
        };
        if (look.thrown && target) {
          loadKit();
          entry.flight = {
            to: target,
            began: now(),
            lastsMs: Math.max(
              1,
              Number((cue.untilMicros ?? 0n) - (cue.startedMicros ?? 0n)) /
                1000,
            ),
            streak: beam("ability-streak"),
          };
        }
        live.set(key, entry);
        place(entry);
      }
    },
    get count() {
      return live.size;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const entry of live.values()) remove(entry);
      live.clear();
      disposed = true;
      kit?.dispose();
      for (const material of materials.values()) material.dispose();
    },
  };
}

/** A damaged part: its object id in the ship, and how well it still works, from 0 to 1. */
export interface FaultState {
  id: string;
  performance: number;
  /** Somebody runs it above its limits (Push It). */
  pushed?: true;
}
const FAULT_COLORS = {
  worn: "#ffa21f",
  severe: "#ff3b30",
  pushed: "#4fb4ff",
} as const;
type FaultLook = keyof typeof FAULT_COLORS;
/** Fault Finder: damaged parts of the ship shine through walls, red when they are nearly gone.
 * Pushed parts shine blue, for everybody who sees whoever pushes them. */
export function createFaultGlow(
  scene: Scene,
  shipRoot: TransformNode,
  boundsOf: (id: string) =>
    | {
        min: readonly number[];
        max: readonly number[];
      }
    | undefined,
  reducedMotion: () => boolean,
) {
  const live = new Map<string, { box: Mesh; look: FaultLook }>(),
    materials = new Map<FaultLook, StandardMaterial>();
  const materialOf = (look: FaultLook) => {
    let material = materials.get(look);
    if (!material) {
      material = glowMaterial(scene, "fault-glow", FAULT_COLORS[look]);
      material.alpha = 0.3;
      material.disableDepthWrite = true;
      // Drawn over the walls that stand in front of it.
      material.depthFunction = Constants.ALWAYS;
      materials.set(look, material);
    }
    return material;
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!live.size) return;
    const alpha = reducedMotion()
      ? 0.3
      : 0.27 + 0.11 * Math.sin((performance.now() / 600) * Math.PI);
    for (const material of materials.values()) material.alpha = alpha;
  });
  return {
    sync(faults: readonly FaultState[]) {
      const current = new Map(
        faults.map((fault): [string, FaultLook] => [
          fault.id,
          fault.pushed
            ? "pushed"
            : fault.performance <= 0.25
              ? "severe"
              : "worn",
        ]),
      );
      for (const [id, { box, look }] of live)
        if (current.get(id) !== look) {
          box.dispose();
          live.delete(id);
        }
      for (const [id, look] of current) {
        const at = !live.has(id) && boundsOf(id);
        if (!at) continue;
        const box = CreateBox("fault-glow", { size: 1 }, scene),
          mid = (i: number) => (at.min[i]! + at.max[i]!) / 2,
          size = (i: number) => Math.max(0.1, at.max[i]! - at.min[i]!);
        box.position.set(mid(0), mid(1), mid(2));
        box.scaling.set(size(0), size(1), size(2));
        box.parent = shipRoot;
        box.material = materialOf(look);
        box.isPickable = false;
        setMeshRole(box, "effect");
        live.set(id, { box, look });
      }
    },
    get count() {
      return live.size;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const { box } of live.values()) box.dispose();
      live.clear();
      for (const material of materials.values()) material.dispose();
    },
  };
}

/** Called Shot: the part of another ship that the player marked flashes, for the player alone. */
export function createPartMark(
  scene: Scene,
  targetOf: (shipId: string) =>
    | {
        root: TransformNode;
        doc: ShipPrefabDocumentV1;
        catalog: PrefabComponentCatalog;
      }
    | undefined,
  reducedMotion: () => boolean,
) {
  let mark: { target: string; box: Mesh } | undefined,
    wanted: string | undefined;
  const material = glowMaterial(scene, "part-mark", "#ff5a36");
  material.disableDepthWrite = true;
  // Drawn over the hull in front of it.
  material.depthFunction = Constants.ALWAYS;
  const clear = () => {
    mark?.box.dispose();
    mark = undefined;
  };
  const place = () => {
    if (mark && (mark.target !== wanted || mark.box.parent?.isDisposed()))
      clear();
    if (!wanted) return;
    const [shipId, objectId] = wanted.split("|") as [string, string],
      ship = targetOf(shipId);
    if (!ship) return clear();
    if (!mark) {
      const part = prefabShipObjects(ship.doc, ship.catalog).find(
        (o) => o.id === objectId,
      );
      if (!part) return;
      const [ox, oy] = prefabOrigin(ship.doc),
        { min, max } = part,
        box = CreateBox("part-mark", { size: 1 }, scene);
      box.position.set(
        oy - (min[1] + max[1]) / 2,
        (min[2] + max[2]) / 2,
        ox - (min[0] + max[0]) / 2,
      );
      box.scaling.set(max[1] - min[1], max[2] - min[2], max[0] - min[0]);
      box.scaling.scaleInPlace(1.05);
      box.material = material;
      box.isPickable = false;
      setMeshRole(box, "effect");
      mark = { target: wanted, box };
    }
    mark.box.parent = ship.root;
    material.alpha = reducedMotion()
      ? 0.5
      : 0.45 + 0.3 * Math.sin((performance.now() / 250) * Math.PI);
  };
  const observer = scene.onBeforeRenderObservable.add(place);
  return {
    sync(cues: readonly AbilityCueState[]) {
      wanted = cues.find(
        (c) => c.ability === "called-shot" && c.target,
      )?.target;
      if (!wanted) clear();
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      clear();
      material.dispose();
    },
  };
}
