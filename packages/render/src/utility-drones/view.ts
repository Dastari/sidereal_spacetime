/**
 * Builder drones on screen (#986): for building ships, mending them and fetching scrap. The parts of one
 * build are drawn once for all drones that wear the same colours, so eight drones cost no more draw
 * calls than one. Models: scripts/art_library/station_drones/utility.py.
 *
 * The light of the weld itself is not made here: `seams()` names every torch that burns and
 * repair-drone-view.ts lights it.
 */
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { itemModel } from "@sidereal/content/item-models";
import { studyMaterials } from "../crew/crew-study-materials";
import { canAppear } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import { droneTheme } from "../station-drones/faction-paint";
import { loadDroneModel, type DroneModel } from "../station-drones/model";
import { dronePaint } from "../station-drones/paint";
import {
  CLAW_SPACE_M,
  createDronePoses,
  DRONE_SHAPE,
  droneBuild,
  FOLD_TURN,
  levelPips,
  SHEET_M,
  type DroneBuild,
  type DronePose,
  type UtilityDrone,
} from "./pose";

export const droneModelUrl = (build: DroneBuild) =>
  `/assets/station/drones-r001/builder-${build}.glb`;
/** Warning yellow. The five combat drones each have another accent. */
const ACCENT = "#ffb400";
const CAPACITY = 24;
/** From this far away the simple models are drawn, metres. */
const FAR_M = 11;
const linear = (hex: string, k = 1) => {
  const c = Color3.FromHexString(hex).toLinearSpace();
  return [c.r * k, c.g * k, c.b * k] as const;
};
type Light = readonly [number, number, number];
/** Level lights in the colour of the quality, as on its card. */
const PIPS: Record<DroneBuild, Light> = {
  common: linear("#dfe7f2", 1.1),
  uncommon: linear("#3fe07a", 1.3),
  rare: linear("#3d9bff", 1.4),
  epic: linear("#b768ff", 1.4),
  legendary: linear("#ff9a2e", 1.5),
};
const DARK: Light = linear("#1b2029"),
  CALM: Light = linear("#2fa8ff", 1.1),
  WORK: Light = linear("#ffb000", 1.35),
  WELD: Light = linear("#c9ecff", 1.5),
  AMBER: Light = linear("#ff9d00", 1.6);

interface Batch {
  mesh: Mesh;
  matrices: Float32Array;
  colours?: Float32Array;
  count: number;
}
interface Kit {
  build: DroneBuild;
  parts: {
    name: string;
    parent: number;
    pivot: Vector3;
    is: (tag: string) => boolean;
    yaw: number;
    arm: number;
    body?: Batch;
    light?: Batch;
    farBody?: Batch;
    farLight?: Batch;
  }[];
  at: Matrix[];
  batches: Batch[];
  dispose(): void;
}

/** Two short flashes, then dark: seen at once, and never faster than three in a second. */
export const beaconGlow = (seconds: number, still = false) => {
  if (still) return 0.8;
  const u = ((seconds % 1.3) + 1.3) % 1.3;
  return u < 0.16 || (u > 0.36 && u < 0.52) ? 1.5 : 0.16;
};

export function createUtilityDrones(
  scene: Scene,
  /** Frame of the drones: x, height, -y. The scene itself without it. */
  parent?: TransformNode,
) {
  const poses = createDronePoses(),
    kits = new Map<string, Kit | "loading">(),
    models = new Map<DroneBuild, Promise<DroneModel>>(),
    loads: Record<"sheet" | "crate", Batch[] | undefined> = {
      sheet: undefined,
      crate: undefined,
    },
    torches: { id: string; at: Vector3; along: Vector3 }[] = [];
  let glow: StandardMaterial | undefined,
    disposed = false,
    drawn = "",
    goods = false;
  const extra: { dispose(): void }[] = [];

  function batch(
    mesh: Mesh,
    material: Material | null,
    each: number,
    lit: boolean,
  ): Batch {
    mesh.parent = parent ?? null;
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = false;
    // Copies move every frame: one box around them all would be tested for nothing.
    mesh.alwaysSelectAsActiveMesh = true;
    canAppear(setMeshRole(mesh, "effect"));
    const matrices = new Float32Array(CAPACITY * each * 16);
    mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
    const colours = lit
      ? new Float32Array(CAPACITY * each * 4).fill(1)
      : undefined;
    if (colours) mesh.thinInstanceSetBuffer("color", colours, 4, false);
    mesh.thinInstanceCount = 1;
    mesh.setEnabled(false);
    return { mesh, matrices, colours, count: 0 };
  }
  function build(kind: DroneBuild, model: DroneModel, faction: string): Kit {
    if (!glow) {
      glow = new StandardMaterial("builder-drone-light", scene);
      glow.disableLighting = true;
      glow.emissiveColor = Color3.White();
    }
    const { material } = dronePaint(
      scene,
      `builder-drone-paint:${kind}${faction}`,
      ACCENT,
      droneTheme(faction),
    );
    const keyOf = (data: VertexData) =>
      `${data.indices!.length}:${data.positions!.join()}:${data.uvs?.join()}`;
    const each = new Map<string, number>(),
      shared = new Map<string, Batch>();
    for (const p of model.parts)
      for (const data of [p.body, p.light, p.far?.body, p.far?.light])
        if (data) each.set(keyOf(data), (each.get(keyOf(data)) ?? 0) + 1);
    const one = (name: string, data: VertexData | undefined, lit: boolean) => {
      if (!data) return undefined;
      const key = keyOf(data);
      let b = shared.get(key);
      if (!b) {
        const mesh = new Mesh(`builder-drone:${kind}${faction}:${name}`, scene);
        mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
        data.applyToMesh(mesh);
        b = batch(mesh, lit ? glow! : material, each.get(key)!, lit);
        shared.set(key, b);
      }
      return b;
    };
    return {
      build: kind,
      parts: model.parts.map((p) => ({
        name: p.name,
        parent: p.parent,
        pivot: Vector3.FromArray(p.pivot),
        is: (tag) => p.tags.includes(tag),
        yaw:
          (Number(p.tags.find((t) => t.startsWith("yaw:"))?.slice(4) ?? 0) *
            Math.PI) /
          180,
        arm: p.name.endsWith(".r") ? 1 : 0,
        body: one(p.name, p.body, false),
        light: one(`${p.name}.light`, p.light, true),
        farBody: one(`${p.name}.far`, p.far?.body, false),
        farLight: one(`${p.name}.far-light`, p.far?.light, true),
      })),
      at: model.parts.map(() => new Matrix()),
      batches: [...shared.values()],
      dispose() {
        for (const b of shared.values()) b.mesh.dispose();
        material.dispose(false, true);
      },
    };
  }
  function kitOf(kind: DroneBuild, faction: string) {
    const key = kind + faction,
      have = kits.get(key);
    if (have) return have === "loading" ? undefined : have;
    kits.set(key, "loading");
    let model = models.get(kind);
    if (!model)
      models.set(kind, (model = loadDroneModel(scene, droneModelUrl(kind))));
    model
      .then((m) => {
        if (!disposed) kits.set(key, build(kind, m, faction));
      })
      // A drone without its model is not worth stopping the picture for.
      .catch(() => undefined);
    return undefined;
  }
  /** The sheets of a build and the crate a finished part travels in, laid flat with the foot at 0. */
  function fetchLoads() {
    goods = true;
    const crate = itemModel({ id: "cargo-box", crewItemId: "cargo-box" }),
      sheet = itemModel({ id: "alloy-sheet" });
    const size = {
      sheet: [0.8, SHEET_M / 0.1625, 0.8],
      crate: [0.5, 0.5, 0.5],
    } as const;
    for (const [kind, model] of [
      ["sheet", sheet],
      ["crate", crate],
    ] as const) {
      if (!model) continue;
      void LoadAssetContainerAsync(model.far, scene)
        .then((file) => {
          if (disposed) return file.dispose();
          studyMaterials(file.materials, undefined, model.item?.families);
          file.addAllToScene();
          extra.push(file);
          const meshes = file.meshes.filter(
            (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
          );
          for (const m of meshes) {
            m.computeWorldMatrix(true);
            m.setParent(null);
            m.bakeCurrentTransformIntoVertices();
          }
          let low = Vector3.One().scale(Infinity),
            high = low.negate();
          for (const m of meshes) {
            const { minimum, maximum } = m.getBoundingInfo();
            low = Vector3.Minimize(low, minimum);
            high = Vector3.Maximize(high, maximum);
          }
          const [x, y, z] = size[kind] as [number, number, number];
          // The long side of the crate lies along the drone.
          const fit = Matrix.Translation(
            -(low.x + high.x) / 2,
            -low.y,
            -(low.z + high.z) / 2,
          )
            .multiply(Matrix.RotationY(kind === "crate" ? Math.PI / 2 : 0))
            .multiply(Matrix.Scaling(x, y, z));
          loads[kind] = meshes.map((m) => {
            m.bakeTransformIntoVertices(fit);
            return batch(m, m.material, kind === "sheet" ? 7 : 1, false);
          });
        })
        .catch((error) =>
          console.warn(`No ${kind} for the builder drones`, error),
        );
    }
  }
  function put(b: Batch | undefined, m: Matrix, c?: Light, k = 1) {
    if (!b || (b.count + 1) * 16 > b.matrices.length) return;
    m.copyToArray(b.matrices, b.count * 16);
    if (c && b.colours)
      b.colours.set([c[0] * k, c[1] * k, c[2] * k, 1], b.count * 4);
    b.count++;
  }

  const turn = new Matrix(),
    other = new Matrix(),
    root = new Matrix(),
    axis = new Vector3(),
    eye = new Vector3(),
    here = new Vector3();
  function partTurn(part: Kit["parts"][number], p: DronePose, hinge: Vector3) {
    if (part.is("spin")) return void Matrix.RotationYToRef(p.fan, turn);
    if (part.is("arm")) {
      const [yaw, lift] = p.arms[part.arm] ?? p.arms[0]!;
      Matrix.RotationXToRef(lift, turn);
      Matrix.RotationYToRef(yaw, other);
      return void turn.multiplyToRef(other, turn);
    }
    if (part.is("fore"))
      return void Matrix.RotationXToRef(
        (p.arms[part.arm] ?? p.arms[0]!)[2],
        turn,
      );
    Matrix.RotationYToRef(part.yaw, turn);
    if (part.is("claw")) {
      // Opens about the rail, before it is turned to its side.
      Matrix.RotationZToRef(p.open * 0.95, other);
      other.multiplyToRef(turn, turn);
    } else if (part.is("fold") && p.fold) {
      // The ring swings up around the hinge at the body, whichever way it points.
      axis.set(0, 0, hinge.x > 0 ? 1 : -1);
      Matrix.RotationAxisToRef(axis, p.fold * FOLD_TURN, other);
      turn.multiplyToRef(other, turn);
    }
  }
  function place(
    d: UtilityDrone,
    p: DronePose,
    far: boolean,
    seconds: number,
    still: boolean,
  ) {
    const kit = kitOf(droneBuild(d.quality), d.paint ?? "");
    if (!kit) return;
    Matrix.RotationXToRef(-p.pitch, root);
    Matrix.RotationZToRef(-p.roll, other);
    root.multiplyToRef(other, root);
    Matrix.RotationYToRef(p.yaw, other);
    root.multiplyToRef(other, root);
    root.setTranslationFromFloats(...p.at);
    d.mark?.(root);
    if (!far && scene.activeCamera) {
      eye.copyFrom(scene.activeCamera.globalPosition);
      far =
        Vector3.DistanceSquared(
          parent
            ? Vector3.TransformCoordinatesFromFloatsToRef(
                ...p.at,
                parent.getWorldMatrix(),
                here,
              )
            : here.copyFromFloats(...p.at),
          eye,
        ) >
        FAR_M * FAR_M;
    }
    const resting = d.task === "dock" || d.task === "charge",
      state = d.task === "weld" ? WELD : d.load ? WORK : CALM,
      // Asleep at the plug the eyes breathe.
      bright = !resting
        ? 1
        : still
          ? 0.35
          : 0.32 + 0.2 * Math.sin(seconds * 1.6),
      beacon = resting ? 0.1 : beaconGlow(seconds, still),
      lit = levelPips(d.quality ?? "common", d.level);
    kit.parts.forEach((part, i) => {
      const at = kit.at[i]!,
        { pivot } = part;
      partTurn(part, p, pivot);
      turn.setTranslationFromFloats(
        pivot.x,
        pivot.y - (part.is("press") ? p.press : 0),
        pivot.z,
      );
      turn.multiplyToRef(i ? kit.at[part.parent]! : root, at);
      put(far ? (part.farBody ?? part.body) : part.body, at);
      const lamp = far ? (part.farLight ?? part.light) : part.light;
      if (lamp) {
        if (part.is("beacon")) put(lamp, at, AMBER, beacon);
        else if (part.is("pip"))
          put(
            lamp,
            at,
            Number(part.name.slice(4)) < lit ? PIPS[kit.build] : DARK,
          );
        else put(lamp, at, state, bright);
      }
      if (part.is("load") && d.load) carry(d, kit, at);
      if (part.is("tip") && p.burning)
        torches.push({
          id: d.id,
          at: at.getTranslation(),
          along: Vector3.TransformNormal(new Vector3(0, 0, -1), at),
        });
    });
  }
  /** Sheets lie in rows, one layer on the other; a crate stands alone. */
  function carry(d: UtilityDrone, kit: Kit, floor: Matrix) {
    if (d.load === "crate") {
      for (const b of loads.crate ?? []) put(b, floor);
      return;
    }
    const { rows } = DRONE_SHAPE[kit.build],
      count = Math.min(d.load ?? 0, rows * Math.floor(CLAW_SPACE_M / SHEET_M));
    for (let i = 0; i < count; i++) {
      // The last layer starts in the middle, so the load hangs straight.
      const layer = Math.floor(i / rows),
        inRow = Math.min(rows, count - layer * rows);
      Matrix.TranslationToRef(
        0,
        layer * SHEET_M,
        ((i % rows) - (inRow - 1) / 2) * 0.245,
        turn,
      );
      turn.multiplyToRef(floor, turn);
      for (const b of loads.sheet ?? []) put(b, turn);
    }
  }
  function* batches() {
    for (const kit of kits.values()) if (kit !== "loading") yield* kit.batches;
    yield* loads.sheet ?? [];
    yield* loads.crate ?? [];
  }

  return {
    /** Once per frame, `seconds` of a steady clock. Says if other meshes are drawn than before. */
    update(
      drones: readonly UtilityDrone[],
      seconds: number,
      dt: number,
      view: {
        far?: boolean;
        reducedFlash?: boolean;
        reducedMotion?: boolean;
      } = {},
    ) {
      if (!drones.length && !drawn) return false;
      if (drones.length && !goods) fetchLoads();
      torches.length = 0;
      for (const b of batches()) b.count = 0;
      const named = new Set<string>();
      for (const d of drones) {
        named.add(d.id);
        place(
          d,
          poses.step(d, dt, view.reducedMotion),
          !!view.far,
          seconds,
          !!(view.reducedFlash || view.reducedMotion),
        );
      }
      poses.keep(named);
      let now = "";
      for (const b of batches()) {
        b.mesh.setEnabled(b.count > 0);
        if (!b.count) continue;
        now += b.mesh.uniqueId + ",";
        b.mesh.thinInstanceCount = b.count;
        b.mesh.thinInstanceBufferUpdated("matrix");
        if (b.colours) b.mesh.thinInstanceBufferUpdated("color");
      }
      const changed = now !== drawn;
      drawn = now;
      return changed;
    },
    /** The model of a drone like this can be drawn. */
    ready(d: Pick<UtilityDrone, "quality" | "paint">) {
      const kit = kits.get(droneBuild(d.quality) + (d.paint ?? ""));
      return (
        !!kit &&
        kit !== "loading" &&
        kit.batches.every(({ mesh, count }) => !count || mesh.isReady(true))
      );
    },
    /** Every torch that burns now, with the way its flame points, in the frame of the drones. */
    seams: (): readonly { id: string; at: Vector3; along: Vector3 }[] =>
      torches,
    dispose() {
      disposed = true;
      for (const kit of kits.values()) if (kit !== "loading") kit.dispose();
      kits.clear();
      for (const e of extra) e.dispose();
      glow?.dispose();
    },
  };
}
