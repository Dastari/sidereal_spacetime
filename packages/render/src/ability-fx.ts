import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { ABILITY_RULES } from "@sidereal/content/progression";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { setMeshRole } from "./mesh-roles";
import type { SkillGearModels } from "./skill-gear";

/** One skill at work on a body (the `visible_ability_cues` row). */
export interface AbilityCueState {
  key: string;
  characterId: string;
  ability: string;
  /** Whom it works on; for some skills, people with commas between them. */
  target?: string;
  startedMicros?: bigint;
  untilMicros?: bigint;
  /** Server start in performance.now() milliseconds. Offline previews may omit it. */
  startedAt?: number;
}
/** Every skill that others can see has its own ring at the feet, wider than the medkit's. */
export const CUE_RINGS: Readonly<
  Record<
    string,
    {
      color: string;
      diameterM: number;
      line?: true;
      thrown?: true;
      /** How far it breathes, as a share of its size. */
      pulse?: number;
      /** Its target is an amount, and it is wider the more that is. */
      grows?: true;
      /** A bright light stands round the body for so long at the start, while no hit harms it. */
      safe?: { color: string; lastsMs: number };
    }
  >
> = {
  brace: { color: "#38a8ff", diameterM: 1.3 },
  "slow-dose": { color: "#2ff0a4", diameterM: 1.45 },
  "jury-rig": { color: "#ff9a2e", diameterM: 1.6 },
  "push-it": { color: "#4fb4ff", diameterM: 1.6 },
  "emergency-restart": { color: "#ffd23f", diameterM: 1.7, pulse: 0.25 },
  "field-bench": { color: "#ff9a2e", diameterM: 1.6, pulse: 0.12 },
  "map-swap": { color: "#b58cff", diameterM: 1.75 },
  "throw-line": { color: "#5fe3ff", diameterM: 1.6, line: true },
  "line-haul": { color: "#5fe3ff", diameterM: 1.6 },
  // A tank left in space filled this suit.
  "air-refill": { color: "#1fe08a", diameterM: 1.5, pulse: 0.2 },
  // A bright line joins the body to everybody it works on.
  "cover-me": { color: "#ffd23f", diameterM: 1.9, line: true },
  "throw-medkit": { color: "#2ff0a4", diameterM: 1.45, thrown: true },
  // The body goes grey, and the ring grows with the damage that waits.
  numb: { color: "#c3cede", diameterM: 1.3, grows: true },
  "numb-lands": { color: "#c3cede", diameterM: 1.3, grows: true },
  "last-stand": {
    ...{ color: "#ff2f3d", diameterM: 1.5, pulse: 0.22 },
    safe: { color: "#ffc21a", lastsMs: ABILITY_RULES.lastStandSafeMs },
  },
  // A medkit works on the person at the other end of the line, and the link guards both.
  treat: { color: "#2ff0a4", diameterM: 1.45, line: true },
  "shield-patient": { color: "#38a8ff", diameterM: 1.3, pulse: 0.12 },
  // An open hand, and then the hose between two suits.
  "shared-air": { color: "#1fe08a", diameterM: 1.6, pulse: 0.15 },
  "air-hose": { color: "#1fe08a", diameterM: 1.5, line: true },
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

/** Height of the light round somebody whom no hit harms. */
const LIGHT_M = 2;
/** How far before somebody on one knee the field bench stands. */
const BENCH_M = 0.62;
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
    models?: SkillGearModels;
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
    startedMicros?: bigint;
    pulse: number;
    size: number;
    lines: { mesh: Mesh; to: string }[];
    flight?: Flight;
    bench?: TransformNode;
    light?: { mesh: Mesh; began: number; lastsMs: number };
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
      seen =
        !!thrower &&
        !!target &&
        !target.isDisposed() &&
        target.isEnabled() &&
        share < 1;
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
  /** Full at once, and then it sinks and fades, so that its end can be seen coming. */
  const shine = (
    { mesh, began, lastsMs }: NonNullable<Entry["light"]>,
    body: TransformNode | undefined,
  ) => {
    const left = 1 - (now() - began) / lastsMs;
    mesh.setEnabled(!!body && left > 0);
    if (!body || left <= 0) return;
    const share = options.reducedMotion() ? 1 : 0.35 + 0.65 * left;
    mesh.visibility = 0.2 + 0.45 * left;
    mesh.scaling.y = share;
    mesh.position.copyFrom(body.position);
    mesh.position.y += (LIGHT_M * share) / 2;
  };
  const place = (entry: Entry) => {
    const root = options.bodyOf(entry.characterId)?.root,
      shown = !!root && !root.isDisposed() && root.isEnabled();
    entry.ring.setEnabled(shown);
    entry.bench?.setEnabled(shown);
    for (const { mesh, to } of entry.lines) {
      const other = options.bodyOf(to)?.root,
        joined = shown && !!other && !other.isDisposed() && other.isEnabled();
      mesh.setEnabled(joined);
      if (!joined) continue;
      stretch(mesh, root.position, other.position);
      mesh.position.y += 1.1;
    }
    if (entry.flight) fly(entry.flight, shown ? root : undefined);
    if (entry.light) shine(entry.light, shown ? root : undefined);
    if (!shown) return;
    entry.ring.position.copyFrom(root.position);
    entry.ring.position.y += 0.06;
    if (entry.bench) {
      const turn =
        root.rotationQuaternion?.toEulerAngles().y ?? root.rotation.y;
      entry.bench.rotation.y = turn;
      // A body looks along its own -Z.
      entry.bench.position
        .set(Math.sin(turn), 0, Math.cos(turn))
        .scaleInPlace(-BENCH_M)
        .addInPlace(root.position);
    }
    entry.ring.scaling.setAll(
      options.reducedMotion()
        ? entry.size
        : entry.size +
            entry.pulse * Math.sin((performance.now() / 400) * Math.PI),
    );
  };
  const remove = ({ ring, lines, flight, bench, light }: Entry) => {
    ring.dispose();
    light?.mesh.dispose();
    bench?.dispose();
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
        const look = CUE_RINGS[ability],
          known = live.get(key);
        // A hundred damage makes it twice as wide.
        if (known && look?.grows) known.size = 1 + Number(target || 0) / 100;
        if (!look) continue;
        if (known) {
          // The key belongs to the character and skill. A new use can replace the old
          // one, and the view can withhold or reveal the target during the same throw.
          const replaced =
            (look.thrown || look.safe) &&
            known.startedMicros !== cue.startedMicros;
          const targetChanged =
            look.thrown && known.flight?.to !== (target || undefined);
          if (!replaced && !targetChanged) continue;
          remove(known);
        }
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
          startedMicros: cue.startedMicros,
          pulse: look.pulse ?? 0.05,
          size: 1,
          lines: people.map((to) => ({ mesh: beam("ability-line"), to })),
        };
        if (look.thrown && target) {
          loadKit();
          entry.flight = {
            to: target,
            began: Math.min(now(), cue.startedAt ?? Infinity),
            lastsMs: Math.max(
              1,
              Number((cue.untilMicros ?? 0n) - (cue.startedMicros ?? 0n)) /
                1000,
            ),
            streak: beam("ability-streak"),
          };
        }
        if (ability === "field-bench" && options.models) {
          entry.bench = new TransformNode("field-bench", scene);
          entry.bench.parent = shipRoot;
          void options.models.put("bench", entry.bench, material);
        }
        if (look.safe) {
          const mesh = CreateCylinder(
            "ability-light",
            { height: LIGHT_M, diameter: 1.15, tessellation: 24, cap: 0 },
            scene,
          );
          let gold = materials.get(ability + "-light");
          if (!gold)
            materials.set(
              ability + "-light",
              (gold = glowMaterial(scene, "ability-light", look.safe.color)),
            );
          mesh.parent = shipRoot;
          mesh.material = gold;
          mesh.isPickable = false;
          setMeshRole(mesh, "effect");
          options.onMesh?.(mesh);
          entry.light = {
            mesh,
            began: Math.min(now(), cue.startedAt ?? Infinity),
            lastsMs: look.safe.lastsMs,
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

/** A part of a ship in a frame with a faint filling, so that the part itself stays visible. */
function framePart(
  scene: Scene,
  name: string,
  [x, y, z]: readonly number[],
  size: readonly number[],
  fill: StandardMaterial,
  edge: StandardMaterial,
) {
  const root = new TransformNode(name, scene),
    box = CreateBox(
      name,
      { width: size[0], height: size[1], depth: size[2] },
      scene,
    ),
    bars = [0, 1, 2].flatMap((axis) =>
      [0, 1, 2, 3].map((n) => {
        const [a, b] = [0, 1, 2].filter((i) => i !== axis) as [number, number],
          s = [FRAME_M, FRAME_M, FRAME_M],
          at = [0, 0, 0];
        s[axis] = size[axis]! + FRAME_M;
        at[a] = (n & 1 ? 0.5 : -0.5) * size[a]!;
        at[b] = (n & 2 ? 0.5 : -0.5) * size[b]!;
        const bar = CreateBox(
          name,
          { width: s[0], height: s[1], depth: s[2] },
          scene,
        );
        bar.position.set(at[0]!, at[1]!, at[2]!);
        return bar;
      }),
    ),
    frame = Mesh.MergeMeshes(bars, true)!;
  frame.name = name + "-frame";
  root.position.set(x!, y!, z!);
  box.material = fill;
  frame.material = edge;
  for (const mesh of [box, frame]) {
    mesh.parent = root;
    mesh.isPickable = false;
    setMeshRole(mesh, "effect");
  }
  return root;
}
const FRAME_M = 0.08;
/** Width of the ring round a marked part, as a share of its distance from the camera. */
const RING_VIEW = 0.038;
/** Drawn over the walls that stand in front of it. */
function throughWalls(scene: Scene, name: string, color: string) {
  const material = glowMaterial(scene, name, color);
  material.disableDepthWrite = true;
  material.depthFunction = Constants.ALWAYS;
  return material;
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
  const live = new Map<string, { box: TransformNode; look: FaultLook }>(),
    materials = new Map<
      FaultLook,
      { fill: StandardMaterial; edge: StandardMaterial }
    >();
  const materialsOf = (look: FaultLook) => {
    let pair = materials.get(look);
    if (!pair) {
      const color = FAULT_COLORS[look];
      pair = {
        fill: throughWalls(scene, "fault-glow", color),
        edge: throughWalls(scene, "fault-glow-frame", color),
      };
      materials.set(look, pair);
    }
    return pair;
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!live.size) return;
    const beat = reducedMotion()
      ? 0.5
      : 0.5 + 0.5 * Math.sin((performance.now() / 600) * Math.PI);
    for (const { fill, edge } of materials.values()) {
      fill.alpha = 0.06 + 0.1 * beat;
      edge.alpha = 0.6 + 0.35 * beat;
    }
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
        const { fill, edge } = materialsOf(look),
          box = framePart(
            scene,
            "fault-glow",
            [0, 1, 2].map((i) => (at.min[i]! + at.max[i]!) / 2),
            [0, 1, 2].map((i) => Math.max(0.1, at.max[i]! - at.min[i]!)),
            fill,
            edge,
          );
        box.parent = shipRoot;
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
      for (const { fill, edge } of materials.values()) {
        fill.dispose();
        edge.dispose();
      }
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
  let mark:
      | { target: string; box: TransformNode; ring: Mesh; sizeM: number }
      | undefined,
    wanted: string | undefined;
  let paints: { fill: StandardMaterial; edge: StandardMaterial } | undefined;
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
      const { fill, edge } = (paints ??= {
        fill: throughWalls(scene, "part-mark", "#ff5a36"),
        edge: throughWalls(scene, "part-mark-frame", "#ff5a36"),
      });
      const [ox, oy] = prefabOrigin(ship.doc),
        { min, max } = part,
        box = framePart(
          scene,
          "part-mark",
          [
            oy - (min[1] + max[1]) / 2,
            (min[2] + max[2]) / 2,
            ox - (min[0] + max[0]) / 2,
          ],
          [max[1] - min[1], max[2] - min[2], max[0] - min[0]].map(
            (m) => m * 1.05,
          ),
          fill,
          edge,
        );
      const ring = CreateTorus(
        "part-mark-ring",
        { diameter: 1, thickness: 0.055, tessellation: 40 },
        scene,
      );
      ring.parent = box;
      ring.material = edge;
      ring.isPickable = false;
      setMeshRole(ring, "effect");
      const sizeM = 1.6 * Math.hypot(max[0] - min[0], max[1] - min[1]);
      mark = { target: wanted, box, ring, sizeM };
    }
    mark.box.parent = ship.root;
    // A part is a dot on the screen from fight distance: the ring never gets smaller than a finger.
    const eye = scene.activeCamera?.globalPosition,
      far = eye ? Vector3.Distance(eye, mark.box.getAbsolutePosition()) : 0;
    mark.ring.scaling.setAll(Math.max(mark.sizeM, far * RING_VIEW));
    const beat = reducedMotion()
      ? 0.5
      : 0.5 + 0.5 * Math.sin((performance.now() / 250) * Math.PI);
    paints!.fill.alpha = 0.12 + 0.2 * beat;
    paints!.edge.alpha = 0.7 + 0.3 * beat;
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
      paints?.fill.dispose();
      paints?.edge.dispose();
    },
  };
}
