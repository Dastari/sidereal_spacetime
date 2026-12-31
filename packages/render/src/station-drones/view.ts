/**
 * The arena's combat drones on screen (#490). Every part of a drone type is one
 * mesh drawn once for all drones of that type, so twenty drones cost no more
 * draw calls than one of each. A guard or two seen from far are drawn whole
 * instead: that is fewer still. Server rows decide; this only shows them.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  DRONE_TYPES,
  DRONES,
  MAX_DRONES,
  type DroneType,
} from "@sidereal/sim/drones";
import {
  createSignalBars,
  WATCH_LAMPS,
  type SignalBar,
} from "../signal-lights";
import { sendThinInstances } from "../thin-instance-send";
import { PATTERN_ATTRIBUTE } from "../surface-pattern";
import { hashFloats } from "../station-people/outfit-cache";
import {
  chargePeopleBudget,
  peopleBudgetRemainingMs,
  waitPeopleTurn,
} from "../station-people/people-budget";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { framePassed } from "../mesh-readiness";
import { droneItemId } from "./actions";
import { joinDrone, type JoinedDrone } from "./joined";
import { droneBar, droneTheme, markDronePart, signalOf } from "./faction-paint";
import {
  loadDroneModel,
  PAINT_SLOTS,
  standInModel,
  type DroneModel,
} from "./model";
import { dronePaint } from "./paint";
import {
  createDroneMotion,
  type DroneLight,
  type DronePose,
  type DroneRow,
} from "./motion";

/** Wrecks lie among the next wave for a moment. */
const CAPACITY = MAX_DRONES * 2;
/** So many of a type and paint are drawn whole when the far models do. */
const WHOLE = 2;
export const DRONE_ACCENT: Readonly<Record<DroneType, string>> = {
  scout: "#2fd6c3",
  trooper: "#4aa8ff",
  shield: "#9ad53a",
  sniper: "#b57bff",
  brute: "#ff8f2e",
};
const LIGHTS: Record<DroneLight, string> = {
  calm: "#2fa8ff",
  aim: "#ffea00",
  fire: "#ff0a04",
  off: "#1a1f27",
};
/** The warning a player reads first from the game's height: coloured light on
 * the floor, this many times as wide as the drone, this bright. */
const POOL_WIDE = 3.1;
const POOL: Record<DroneLight, number> = {
  calm: 0.3,
  aim: 1.1,
  fire: 0.9,
  off: 0,
};
const linear = (hex: string) => {
  const c = Color3.FromHexString(hex).toLinearSpace();
  return [c.r, c.g, c.b] as const;
};

/** The colour each vertex has from the strip, linear. */
function paintOf(mesh: Mesh, albedo: Uint8Array) {
  const uvs = mesh.getVerticesData("uv") ?? [],
    out = new Float32Array(mesh.getTotalVertices() * 4).fill(1);
  for (let i = 0; i < uvs.length / 2; i++) {
    const slot = Math.min(
      PAINT_SLOTS.length - 1,
      Math.max(0, Math.floor(uvs[i * 2]! * PAINT_SLOTS.length)),
    );
    for (let k = 0; k < 3; k++)
      out[i * 4 + k] = (albedo[slot * 4 + k]! / 255) ** 2.2;
  }
  return out;
}

type BatchKind = "body" | "light" | "line" | "pool";
interface Batch {
  mesh: Mesh;
  matrices: Float32Array;
  colours: Float32Array;
  count: number;
  warmed: boolean;
  warmDeadline?: number;
}
/** The near and the far mesh of the same part. Only one of them is drawn. */
interface Shape {
  near: Batch;
  far?: Batch;
}
/** One drone without its fans, which turn all the time. */
interface Whole {
  body?: { batch: Batch; join: JoinedDrone };
  light?: { batch: Batch; join: JoinedDrone };
}
interface Kit {
  model: DroneModel;
  /** Its strip of colours, one for each paint slot. */
  albedo: Uint8Array;
  bodies: (Shape | undefined)[];
  lights: (Shape | undefined)[];
  /** World matrix of each part of the drone being placed. */
  at: Matrix[];
  /** The same against the drone itself, for one that is drawn whole. */
  own: Matrix[];
  /** Drones drawn whole in this picture, and their meshes, made when needed. */
  wholes: number;
  whole(n: number): Whole;
  made: Whole[];
  dispose(): void;
}
/** One part of a drone where it is drawn now. */
export interface DronePart {
  mesh: Mesh;
  instance: Matrix;
  /** Colour of each vertex, linear, four numbers. */
  paint: Float32Array;
}
export interface StationDronesOptions {
  /** Address of an exported model. Plain grey stand-ins without it. */
  modelUrl?: (type: DroneType) => string | undefined;
  /** Free length of the sniper's line in the station frame, metres. */
  reach?: (x: number, y: number, aim: number) => number;
  onMesh?: (mesh: Mesh, kind: BatchKind) => void;
}

export function createStationDrones(
  scene: Scene,
  /** Node in the station frame: x, height, -y. */
  parent: TransformNode,
  options: StationDronesOptions = {},
) {
  const motion = createDroneMotion();
  /** One kit for each type and paint. */
  const kits = new Map<string, Kit>();
  const loading = new Set<string>();
  const nodes = new Map<string, { floor: TransformNode; muzzle: Matrix }>();
  const lights = Object.fromEntries(
    Object.entries(LIGHTS).map(([k, hex]) => [k, linear(hex)]),
  ) as Record<DroneLight, readonly [number, number, number]>;
  let shown: readonly DronePose[] = [];
  let disposed = false,
    floorM = 0,
    far = false,
    glow: StandardMaterial | undefined,
    beam: StandardMaterial | undefined,
    line: Batch | undefined,
    pool: Batch | undefined,
    lamps: ReturnType<typeof createSignalBars> | undefined,
    lampsWarmed = true,
    lampsWarmDeadline: number | undefined;
  let bars: SignalBar[] = [];
  const many = new Map<Kit, number>();
  const here = new Set<string>();
  const prewarm = getWebGPUPipelinePrewarm(scene);
  const canPrewarm = () =>
    !disposed && !scene.isDisposed && !!prewarm?.supported;
  /** Drones somebody looks at, with the place of each of their parts. */
  const watched = new Map<
    string,
    { kit?: Kit; parts: DronePart[]; at: Matrix[]; asked: boolean }
  >();
  function watchedOf(p: DronePose, kit: Kit) {
    const seen = watched.get(p.id);
    if (!seen) return undefined;
    if (seen.kit !== kit) {
      seen.kit = kit;
      seen.at = kit.model.parts.map(() => new Matrix());
      seen.parts = kit.bodies.flatMap((shape, i) =>
        shape
          ? [
              {
                mesh: shape.near.mesh,
                instance: seen.at[i]!,
                paint: paintOf(shape.near.mesh, kit.albedo),
              },
            ]
          : [],
      );
    }
    // A part that came off is nowhere.
    for (const m of seen.at) Matrix.ScalingToRef(0, 0, 0, m);
    return seen;
  }

  const plain = (name: string, alpha = 1) => {
    const m = new StandardMaterial(name, scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.White();
    m.alpha = alpha;
    return m;
  };
  function batch(
    name: string,
    mesh: Mesh,
    material: Material,
    kind: BatchKind,
    /** How many times one drone has it. */
    each = 1,
  ): Batch {
    mesh.name = name;
    mesh.parent = parent;
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = false;
    // Instances move every frame: testing one box around them all is no gain.
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.metadata = { ...mesh.metadata, role: "effect" };
    const matrices = new Float32Array(CAPACITY * each * 16),
      colours = new Float32Array(CAPACITY * each * 4).fill(1);
    mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
    mesh.thinInstanceSetBuffer("color", colours, 4, false);
    // Never zero, only switched off: a mesh prepared while it has no copies
    // would be drawn without their colours later.
    mesh.thinInstanceCount = 1;
    mesh.setEnabled(false);
    options.onMesh?.(mesh, kind);
    const warmed = !canPrewarm() || prewarm!.ensureMeshReady([mesh], "scene");
    return { mesh, matrices, colours, count: 0, warmed };
  }
  function keyOf(data: VertexData) {
    return `${data.indices!.length}:${data.positions!.length}:${hashFloats(data.positions)}:${data.normals?.length ?? 0}:${hashFloats(data.normals)}:${data.uvs?.length ?? 0}:${hashFloats(data.uvs)}`;
  }
  function finishKit(
    type: DroneType,
    model: DroneModel,
    faction: string,
    material: Material,
    albedo: Uint8Array,
    shared: Map<string, Batch>,
    bodies: (Shape | undefined)[],
    lamps: (Shape | undefined)[],
  ): Kit {
    const made: Whole[] = [];
    const joined = (kind: "body" | "light", n: number) => {
      const pieces = (kind === "body" ? bodies : lamps).flatMap(
        (shape, part) =>
          shape && !model.parts[part]!.tags.includes("spin")
            ? [{ part, mesh: (shape.far ?? shape.near).mesh }]
            : [],
      );
      if (!pieces.length) return undefined;
      const join = joinDrone(scene, "whole", pieces, {
        [PATTERN_ATTRIBUTE]: 3,
      });
      return {
        join,
        batch: batch(
          `station-drone:${type}${faction}:whole.${kind}:${n}`,
          join.mesh,
          kind === "body" ? material : glow!,
          kind,
        ),
      };
    };
    return {
      model,
      albedo,
      bodies,
      lights: lamps,
      at: model.parts.map(() => new Matrix()),
      own: model.parts.map(() => new Matrix()),
      wholes: 0,
      made,
      whole: (n) =>
        (made[n] ??= { body: joined("body", n), light: joined("light", n) }),
      dispose() {
        for (const { body, light } of made) {
          body?.batch.mesh.dispose();
          light?.batch.mesh.dispose();
        }
        for (const b of shared.values()) b.mesh.dispose();
        material.dispose(false, true);
      },
    };
  }
  function build(type: DroneType, model: DroneModel, faction: string): Kit {
    glow ??= plain("station-drone-light");
    const theme = droneTheme(faction),
      { material, albedo } = dronePaint(
        scene,
        `station-drone-paint:${type}${faction}`,
        DRONE_ACCENT[type],
        theme,
      );
    // Four lift fans of one drone are one mesh, drawn once.
    const each = new Map<string, number>(),
      shared = new Map<string, Batch>();
    for (const p of model.parts) {
      for (const data of [p.body, p.light, p.far?.body, p.far?.light]) {
        if (!data) continue;
        const k = keyOf(data);
        each.set(k, (each.get(k) ?? 0) + 1);
      }
    }
    const make = (kind: "body" | "light") =>
      model.parts.map((part): Shape | undefined => {
        const one = (data: VertexData | undefined, level: string) => {
          if (!data) return undefined;
          const shape = keyOf(data),
            key = `${kind}${level}:${shape}`;
          let b = shared.get(key);
          if (!b) {
            const mesh = new Mesh(part.name, scene);
            // Models and stand-ins wind outward faces counter-clockwise, as glTF
            // does. Babylon's default would draw only their insides.
            mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
            data.applyToMesh(mesh);
            if (theme && kind === "body")
              markDronePart(mesh, type, part.name, theme);
            b = batch(
              `station-drone:${type}${faction}:${part.name}.${kind}${level}`,
              mesh,
              kind === "body" ? material : glow!,
              kind,
              each.get(shape),
            );
            shared.set(key, b);
          }
          return b;
        };
        const near = one(part[kind], "");
        return near && { near, far: one(part.far?.[kind], "1") };
      });
    return finishKit(
      type,
      model,
      faction,
      material,
      albedo,
      shared,
      make("body"),
      make("light"),
    );
  }
  async function buildAsync(
    type: DroneType,
    model: DroneModel,
    faction: string,
  ): Promise<Kit | undefined> {
    if (disposed || scene.isDisposed) return undefined;
    glow ??= plain("station-drone-light");
    const theme = droneTheme(faction),
      { material, albedo } = dronePaint(
        scene,
        `station-drone-paint:${type}${faction}`,
        DRONE_ACCENT[type],
        theme,
      );
    const each = new Map<string, number>(),
      shared = new Map<string, Batch>();
    const isStopped = () => disposed || scene.isDisposed;
    try {
      const startKeys = performance.now();
      for (const p of model.parts) {
        for (const data of [p.body, p.light, p.far?.body, p.far?.light]) {
          if (!data) continue;
          const k = keyOf(data);
          each.set(k, (each.get(k) ?? 0) + 1);
        }
      }
      chargePeopleBudget(scene, startKeys);
      const makeKind = async (
        kind: "body" | "light",
      ): Promise<(Shape | undefined)[] | undefined> => {
        const out: (Shape | undefined)[] = [];
        for (const part of model.parts) {
          const one = async (data: VertexData | undefined, level: string) => {
            if (!data) return undefined;
            const shape = keyOf(data),
              key = `${kind}${level}:${shape}`;
            let b = shared.get(key);
            if (!b) {
              if (
                scene.getFrameId() > 0 &&
                peopleBudgetRemainingMs(scene) <= 0.25
              ) {
                if (!(await waitPeopleTurn(scene, isStopped, false)))
                  return undefined;
              }
              if (isStopped()) return undefined;
              const startPart = performance.now();
              const mesh = new Mesh(part.name, scene);
              mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
              data.applyToMesh(mesh);
              if (theme && kind === "body")
                markDronePart(mesh, type, part.name, theme);
              b = batch(
                `station-drone:${type}${faction}:${part.name}.${kind}${level}`,
                mesh,
                kind === "body" ? material : glow!,
                kind,
                each.get(shape),
              );
              shared.set(key, b);
              chargePeopleBudget(scene, startPart);
            }
            return b;
          };
          const near = await one(part[kind], "");
          if (isStopped()) return undefined;
          const farBatch = near ? await one(part.far?.[kind], "1") : undefined;
          if (isStopped()) return undefined;
          out.push(near && { near, far: farBatch });
        }
        return out;
      };
      const bodies = await makeKind("body");
      if (!bodies || isStopped()) {
        for (const b of shared.values()) b.mesh.dispose();
        material.dispose(false, true);
        return undefined;
      }
      const lamps = await makeKind("light");
      if (!lamps || isStopped()) {
        for (const b of shared.values()) b.mesh.dispose();
        material.dispose(false, true);
        return undefined;
      }
      const kit = finishKit(
        type,
        model,
        faction,
        material,
        albedo,
        shared,
        bodies,
        lamps,
      );
      if (canPrewarm()) {
        const meshes = [...shared.values()].map((b) => b.mesh);
        const deadline = performance.now() + 2500;
        for (let i = 0; i < 60; i++) {
          if (isStopped()) {
            kit.dispose();
            return undefined;
          }
          if (
            prewarm!.ensureMeshReady(meshes, "scene") ||
            performance.now() >= deadline
          ) {
            for (const b of shared.values()) b.warmed = true;
            break;
          }
          await framePassed(scene);
        }
      }
      return kit;
    } catch {
      for (const b of shared.values()) b.mesh.dispose();
      material.dispose(false, true);
      return undefined;
    }
  }
  function kitOf(type: DroneType, faction = "") {
    const key = type + faction;
    let kit = kits.get(key);
    if (kit) return kit;
    kits.set(key, (kit = build(type, standInModel(type), faction)));
    const url = options.modelUrl?.(type);
    if (url && !loading.has(key)) {
      loading.add(key);
      void loadDroneModel(scene, url)
        .then(async (model) => {
          if (disposed || scene.isDisposed) return;
          const nextKit = await buildAsync(type, model, faction);
          if (!nextKit || disposed || scene.isDisposed) {
            nextKit?.dispose();
            return;
          }
          kits.get(key)?.dispose();
          kits.set(key, nextKit);
        })
        // Without its model a drone stays a grey one: it must still be seen.
        .catch(() => undefined);
    }
    return kit;
  }
  function put(b: Batch, m: Matrix, r: number, g: number, blue: number) {
    const count = b.count;
    if (count * 16 >= b.matrices.length) return;
    m.copyToArray(b.matrices, count * 16);
    const co = count * 4;
    b.colours[co] = r;
    b.colours[co + 1] = g;
    b.colours[co + 2] = blue;
    b.colours[co + 3] = 1;
    b.count = count + 1;
  }
  const level = (shape: Shape) => (far && shape.far) || shape.near;

  const turn = new Matrix(),
    other = new Matrix(),
    root = new Matrix();
  /** Turn of one part around its own pivot. */
  function partTurn(tags: readonly string[], name: string, p: DronePose) {
    if (tags.includes("spin")) return Matrix.RotationYToRef(p.fan, turn);
    if (tags.includes("tilt")) return Matrix.RotationXToRef(-p.pitch, turn);
    if (tags.includes("head")) return Matrix.RotationYToRef(-p.swing, turn);
    if (tags.includes("gun")) return Matrix.RotationYToRef(-p.swing, turn);
    if (tags.includes("brace"))
      return Matrix.RotationXToRef(-0.9 * (1 - p.brace), turn);
    if (tags.includes("guard"))
      return Matrix.RotationYToRef(
        name.endsWith(".l") ? p.open : name.endsWith(".r") ? -p.open : 0,
        turn,
      );
    Matrix.IdentityToRef(turn);
  }
  /** Where each part of a whole drone is, without those that came off. */
  const there: (Matrix | undefined)[] = [];
  function place(p: DronePose, whole: boolean) {
    const kit = kitOf(p.type, p.paint),
      { parts, muzzle } = kit.model,
      seen = watchedOf(p, kit);
    // Nose down, right side down, then the clockwise turn, seen from above.
    Matrix.RotationXToRef(-p.pitch, root);
    Matrix.RotationZToRef(-p.roll, other);
    root.multiplyToRef(other, root);
    Matrix.RotationYToRef(-p.yaw, other);
    root.multiplyToRef(other, root);
    root.setTranslationFromFloats(p.x, floorM + p.z, -p.y);
    const shine = (p.wreck ? 0.45 : p.hurt ? 0.8 : 1) + 2.2 * p.flash,
      light = lights[p.light];
    there.length = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const at = kit.at[i]!,
        [x, y, z] = part.pivot,
        { tags } = part;
      partTurn(tags, part.name, p);
      const gun = tags.includes("gun"),
        sunk = part.name === "guard.c" ? p.open * 0.2 : 0;
      // A kick along the barrel, whichever way it points.
      const back = gun ? p.recoil * 0.07 : 0;
      turn.setTranslationFromFloats(
        x - Math.sin(p.swing) * back,
        y - sunk,
        z + Math.cos(p.swing) * back,
      );
      turn.multiplyToRef(i ? kit.at[part.parent]! : root, at);
      if (whole) {
        if (i) turn.multiplyToRef(kit.own[part.parent]!, kit.own[i]!);
        else kit.own[i]!.copyFrom(turn);
      }
      const lost =
        (tags.includes("shed") && (p.hurt || p.wreck)) ||
        (tags.includes("wreck") && p.wreck) ||
        (tags.includes("guard") && !p.guarded);
      if (lost) continue;
      seen?.at[i]!.copyFrom(at);
      there[i] = kit.own[i];
      if (whole && !tags.includes("spin")) continue;
      const body = kit.bodies[i],
        lamp = kit.lights[i];
      if (body) put(level(body), at, shine, shine, shine);
      if (lamp)
        put(
          level(lamp),
          at,
          light[0] * p.glow,
          light[1] * p.glow,
          light[2] * p.glow,
        );
    }
    if (whole) {
      const { body, light: lamp } = kit.whole(kit.wholes++);
      if (body) {
        body.join.move(there);
        put(body.batch, root, shine, shine, shine);
      }
      if (lamp) {
        lamp.join.move(there);
        put(
          lamp.batch,
          root,
          light[0] * p.glow,
          light[1] * p.glow,
          light[2] * p.glow,
        );
      }
    }
    const signal = signalOf(p.signal),
      bar = signal && droneBar(p.type);
    if (bar)
      bars.push({
        matrix: bar.multiply(kit.at[0]!),
        state: p.wreck ? "off" : signal,
      });
    let node = nodes.get(p.id);
    if (!node) {
      const floor = new TransformNode(`station-drone:${p.id}`, scene);
      floor.parent = parent;
      nodes.set(p.id, (node = { floor, muzzle: new Matrix() }));
    }
    node.floor.position.set(p.x, floorM, -p.y);
    Matrix.TranslationToRef(...muzzle.at, turn);
    turn.multiplyToRef(kit.at[muzzle.part]!, node.muzzle);
    if (p.line) aimLine(p, node.muzzle);
    if (!p.wreck && POOL[p.light]) lightPool(p);
  }
  /** Light falling on the floor under a drone, in the colour of its lamps. */
  function lightPool(p: DronePose) {
    if (!pool) {
      const size = 64,
        data = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const away = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2),
            r = Math.min(1, away / (size / 2 - 1)),
            // Soft in the middle, with a brighter band that marks the edge.
            v =
              (1 - r) ** 1.5 * 0.8 +
              0.55 * Math.exp(-(((r - 0.8) / 0.07) ** 2)),
            byte = Math.round(255 * Math.min(1, r < 1 ? v : 0));
          const off = (y * size + x) * 4;
          data[off] = byte;
          data[off + 1] = byte;
          data[off + 2] = byte;
          data[off + 3] = 255;
        }
      const m = plain("station-drone-pool", 0.999);
      m.emissiveColor = Color3.Black();
      m.emissiveTexture = RawTexture.CreateRGBATexture(
        data,
        size,
        size,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      );
      m.alphaMode = Constants.ALPHA_ADD;
      m.disableDepthWrite = true;
      pool = batch(
        "station-drone:pool",
        CreateGround("pool", { width: 2, height: 2 }, scene),
        m,
        "pool",
      );
    }
    const wide = DRONES[p.type].radiusM * POOL_WIDE,
      bright = POOL[p.light] * p.glow,
      c = lights[p.light];
    Matrix.ScalingToRef(wide, 1, wide, root);
    root.setTranslationFromFloats(p.x, floorM + 0.03, -p.y);
    put(pool, root, c[0] * bright, c[1] * bright, c[2] * bright);
  }
  /** The sniper's warning: thin and yellow, then red once the aim is locked. */
  function aimLine(p: DronePose, from: Matrix) {
    if (!line) {
      beam = plain("station-drone-line", 0.55);
      line = batch(
        "station-drone:line",
        CreateBox("line", { size: 1 }, scene),
        beam,
        "line",
      );
    }
    const aim = motion.aim(p.id) ?? p.yaw,
      m = from.m,
      long = options.reach?.(p.x, p.y, aim) ?? DRONES.sniper.rangeM,
      wide = p.light === "fire" ? 0.05 : 0.022,
      sin = Math.sin(aim),
      cos = Math.cos(aim);
    Matrix.ScalingToRef(wide, wide, long, root);
    Matrix.RotationYToRef(-aim, other);
    root.multiplyToRef(other, root);
    root.setTranslationFromFloats(
      m[12]! + (sin * long) / 2,
      m[13]!,
      m[14]! - (cos * long) / 2,
    );
    const c = lights[p.light];
    put(line, root, c[0], c[1], c[2]);
  }
  const forEachBatch = (visit: (b: Batch) => void) => {
    for (const kit of kits.values()) {
      for (let i = 0; i < kit.bodies.length; i++) {
        const shape = kit.bodies[i];
        if (!shape) continue;
        visit(shape.near);
        if (shape.far) visit(shape.far);
      }
      for (let i = 0; i < kit.lights.length; i++) {
        const shape = kit.lights[i];
        if (!shape) continue;
        visit(shape.near);
        if (shape.far) visit(shape.far);
      }
      for (let i = 0; i < kit.made.length; i++) {
        const { body, light } = kit.made[i]!;
        if (body) visit(body.batch);
        if (light) visit(light.batch);
      }
    }
    if (line) visit(line);
    if (pool) visit(pool);
  };

  return {
    /** Once per frame. Names the meshes that are drawn, with how many of each. `now` in milliseconds of a steady clock, `dt` seconds. */
    update(
      rows: readonly DroneRow[],
      now: number,
      dt: number,
      /** Height of the arena's floor, and whether the far models do. */
      view: {
        floorM?: number;
        far?: boolean;
        /** Server clock in milliseconds: every player sees the same blink. */
        serverMs?: number;
        reducedFlash?: boolean;
      } = {},
    ) {
      if (disposed || (!rows.length && !nodes.size)) return "";
      let drawn = "";
      floorM = view.floorM ?? 0;
      far = !!view.far;
      forEachBatch((b) => {
        b.count = 0;
      });
      for (const [id, seen] of watched)
        if (seen.asked) seen.asked = false;
        else watched.delete(id);
      const poses = (shown = motion.step(rows, now, dt));
      bars.length = 0;
      many.clear();
      for (const kit of kits.values()) kit.wholes = 0;
      for (let i = 0; i < poses.length; i++) {
        const p = poses[i]!;
        const kit = kitOf(p.type, p.paint);
        many.set(kit, (many.get(kit) ?? 0) + 1);
      }
      for (let i = 0; i < poses.length; i++) {
        const p = poses[i]!;
        place(p, far && many.get(kitOf(p.type, p.paint))! <= WHOLE);
      }
      if (bars.length && !lamps) {
        lamps = createSignalBars(scene, WATCH_LAMPS);
        lamps.mesh.parent = parent;
        options.onMesh?.(lamps.mesh, "light");
        lampsWarmed =
          !canPrewarm() || prewarm!.ensureMeshReady([lamps.mesh], "scene");
      }
      if (lamps) {
        lamps.set(bars);
        lamps.update(view.serverMs ?? now, !!view.reducedFlash);
        if (bars.length && !lampsWarmed && canPrewarm()) {
          lampsWarmDeadline ??= now + 2500;
          if (
            prewarm!.ensureMeshReady([lamps.mesh], "scene") ||
            now >= lampsWarmDeadline
          ) {
            lampsWarmed = true;
          } else {
            lamps.mesh.setEnabled(false);
          }
        }
      }
      if (bars.length && lampsWarmed) drawn += `lamps x${bars.length} `;
      const warmActive = canPrewarm();
      forEachBatch((b) => {
        if (!b.count) {
          if (b.mesh.isEnabled()) b.mesh.setEnabled(false);
          return;
        }
        if (!b.warmed && warmActive) {
          b.warmDeadline ??= now + 2500;
          if (
            prewarm!.ensureMeshReady([b.mesh], "scene") ||
            now >= b.warmDeadline
          ) {
            b.warmed = true;
          }
        }
        if (!b.warmed) {
          if (b.mesh.isEnabled()) b.mesh.setEnabled(false);
          return;
        }
        if (!b.mesh.isEnabled()) b.mesh.setEnabled(true);
        b.mesh.thinInstanceCount = b.count;
        drawn += `${b.mesh.uniqueId}x${b.count} `;
        sendThinInstances(b.mesh, "matrix", b.matrices, 16, b.count);
        sendThinInstances(b.mesh, "color", b.colours, 4, b.count);
      });
      here.clear();
      for (let i = 0; i < poses.length; i++) here.add(poses[i]!.id);
      for (const [id, node] of nodes)
        if (!here.has(id)) {
          node.floor.dispose();
          nodes.delete(id);
        }
      return drawn;
    },
    /** The drones as they were drawn last. */
    poses: () => shown,
    at: (x: number, y: number) =>
      shown.some(
        (p) => Math.hypot(p.x - x, p.y - y) < DRONES[p.type].radiusM + 0.3,
      ),
    /** A drone as the shooter of a combat effect, for `createCombatFx`. */
    body(id: string) {
      const node = nodes.get(id),
        type = shown.find((p) => p.id === id)?.type,
        itemId = type && droneItemId(type);
      if (!node || !itemId) return undefined;
      return {
        root: node.floor,
        held: {
          itemId,
          muzzle() {
            const world = node.muzzle.multiply(parent.computeWorldMatrix(true));
            return {
              position: world.getTranslation(),
              direction: Vector3.TransformNormal(
                new Vector3(0, 0, -1),
                world,
              ).normalize(),
            };
          },
          playItem() {},
          reload() {},
        },
      };
    },
    /** Free distance over the ground along a ray in the station frame, for an
     * aim line. `z` and `rise`: its height, and how much it climbs a metre. */
    beam(
      x: number,
      y: number,
      dx: number,
      dy: number,
      range: number,
      z?: number,
      rise = 0,
    ) {
      let best: number | undefined;
      for (const p of shown) {
        if (p.wreck) continue;
        const along = (p.x - x) * dx + (p.y - y) * dy,
          off = Math.abs((p.x - x) * dy - (p.y - y) * dx),
          r = DRONES[p.type].radiusM;
        if (along <= 0 || off >= r) continue;
        const hit = along - Math.sqrt(r * r - off * off);
        // Over or under it, by the same measure as the server.
        if (
          z !== undefined &&
          Math.abs(z + rise * (hit + r) - p.z) > reachUp(p)
        )
          continue;
        if (hit < (best ?? range)) best = Math.max(0, hit);
      }
      return best;
    },
    /** The drone under the cursor's ray and the way to its middle, so that a
     * shot which goes that far has met it. `z` from the floor. */
    cursor(
      [x, y, z]: readonly [number, number, number],
      [dx, dy, dz]: readonly [number, number, number],
    ) {
      const flat = dx * dx + dy * dy;
      let best: { id: string; at: number } | undefined;
      if (flat < 1e-9) return best;
      for (const p of shown) {
        if (p.wreck) continue;
        const at = ((p.x - x) * dx + (p.y - y) * dy) / flat;
        if (
          at > 0 &&
          at < (best?.at ?? Infinity) &&
          Math.hypot(x + dx * at - p.x, y + dy * at - p.y) <
            DRONES[p.type].radiusM &&
          Math.abs(z + dz * at - p.z) <= reachUp(p)
        )
          best = { id: p.id, at };
      }
      return best;
    },
    /** The parts of one drone, kept where they are drawn, for its outline: the
     * same list until its model changes. Undefined before it is drawn the next
     * time and once it is gone. Ask in every frame to keep it. */
    parts(id: string): readonly DronePart[] | undefined {
      const seen = watched.get(id);
      if (seen) seen.asked = true;
      else if (shown.some((p) => p.id === id))
        watched.set(id, { parts: [], at: [], asked: true });
      return seen?.kit && shown.some((p) => p.id === id)
        ? seen.parts
        : undefined;
    },
    /** Load every type now, for a loading screen or a review. */
    prepare: () => {
      for (const type of DRONE_TYPES) kitOf(type);
    },
    dispose() {
      disposed = true;
      for (const kit of kits.values()) kit.dispose();
      for (const { floor } of nodes.values()) floor.dispose();
      line?.mesh.dispose();
      beam?.dispose();
      pool?.mesh.material?.dispose(false, true);
      pool?.mesh.dispose();
      lamps?.dispose();
      glow?.dispose();
      kits.clear();
      nodes.clear();
    },
  };
}
/** Half the height at which a shot still meets a drone. */
const reachUp = ({ type }: DronePose) => DRONES[type].halfHeightM + 0.1;
export type StationDrones = ReturnType<typeof createStationDrones>;
