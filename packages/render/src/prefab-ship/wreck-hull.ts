/**
 * The hull of a lost ship: bites out of its edge, a crack across its back, holes where the large pieces broke
 * off, bent frames inside of them, and burnt paint. So a wreck reads as one from near and from far, also for
 * somebody who comes an hour later.
 *
 * Only a picture: the plan of the ship and all that stops people and shots stay as they are. Each mesh of a
 * design is torn once, in small steps, and every wreck of that design shows it. The torn mesh hangs below the
 * whole one, as in `remote-dark.ts`, and follows its detail levels.
 */
import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexBuffer as Buffers } from "@babylonjs/core/Buffers/buffer";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import {
  Matrix,
  Quaternion,
  type Vector3,
} from "@babylonjs/core/Maths/math.vector";
import type { EvaShipModel, P2 } from "@sidereal/sim/eva";
import { canAppear } from "../appear-fade";
import { moldedLightRig } from "../molded-plastic";
import { A_STEP, unpacked, type Corner } from "./cut-piece";
import { cloneShipMaterial, finishRow, hasShipFinishes } from "./ship-finishes";
import type { Wears } from "./paint-ahead";
import { darkCover } from "./remote-dark";
import { createJoinedWreck } from "./joined-wreck";
import { noise } from "./torn-metal";
import { inTear, tearsNear, type Tear } from "./wreck-tears";

/** Smooth noise over the plan, 0 to 1. */
export function cloud(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    ease = (t: number) => t * t * (3 - 2 * t),
    u = ease(x - i),
    v = ease(z - j),
    at = (a: number, b: number) => noise(a * 7.31 + b * 57.7),
    low = at(i, j) + (at(i + 1, j) - at(i, j)) * u,
    high = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
  return low + (high - low) * v;
}
/** So far round a hole the paint is burnt. */
const scorchM = (radiusM: number) => 0.08 * radiusM + 0.9;
/** How burnt the paint is here, 0 to 1. */
export function charAt(
  tears: readonly Tear[],
  radiusM: number,
  x: number,
  z: number,
  engines: readonly P2[] = [],
) {
  let gap = Infinity;
  for (const { at, reach } of tears)
    gap = Math.min(gap, Math.hypot(x - at[0], z - at[1]) - reach * 0.7);
  const near = Math.max(0, 1 - gap / scorchM(radiusM)),
    patches = cloud(x / 2.6, z / 2.6) * 0.65 + cloud(x / 0.9, z / 0.9) * 0.35;
  // What was in the engines burnt out through them.
  const drive = engines.some(([ex, ey]) => Math.hypot(x - ex, z + ey) < 2.4);
  return Math.min(
    1,
    Math.max(0, near * 0.95 + (patches - (drive ? 0.12 : 0.36)) * 1.7),
  );
}

const MATT = 1 - finishRow("rubber") / 16;
interface TornMesh {
  positions: Float32Array;
  data: Map<string, { values: Float32Array; size: number }>;
  indices: Uint32Array;
}
/** One mesh without what lies in the holes. `place` brings it into the frame of the ship. */
export function* tornMesh(
  from: Mesh,
  place: Matrix,
  tears: readonly Tear[],
  burn?: (x: number, z: number) => number,
  /** The colours name the finish of the surface in their fourth number: nothing of a wreck is polished. */
  finishes = false,
  /** How bright its paint still is. */
  tone = 1,
): Generator<void, TornMesh | undefined> {
  const count = from.getTotalVertices(),
    indices = from.getIndices(),
    data: TornMesh["data"] = new Map();
  if (!indices) return;
  for (const kind of from.getVerticesDataKinds()) {
    const buffer = from.getVertexBuffer(kind) as VertexBuffer | null,
      raw = buffer?.getData();
    // What is told for each copy is not of a corner.
    if (!buffer || !raw || buffer.getIsInstanced()) continue;
    const size = buffer.getSize();
    data.set(kind, {
      values: yield* unpacked(buffer, raw, count, size),
      size,
    });
    yield;
  }
  const positions = data.get(Buffers.PositionKind)?.values;
  if (!positions) return;
  const plan = new Float32Array(count * 2),
    { m } = place;
  for (let i = 0; i < count; i++) {
    if (i && i % (4 * A_STEP) === 0) yield;
    const x = positions[i * 3]!,
      y = positions[i * 3 + 1]!,
      z = positions[i * 3 + 2]!;
    plan[i * 2] = x * m[0]! + y * m[4]! + z * m[8]! + m[12]!;
    plan[i * 2 + 1] = x * m[2]! + y * m[6]! + z * m[10]! + m[14]!;
  }
  const kept: number[] = [],
    made: Corner[] = [];
  const corner = (one: Corner) => {
    const n = one.indexOf(1, 3);
    return n < 0 ? count + made.push(one) - 1 : one[n - 3]!;
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    if (t && t % (3 * A_STEP) === 0) yield;
    const a = indices[t]!,
      b = indices[t + 1]!,
      c = indices[t + 2]!,
      ax = plan[a * 2]!,
      az = plan[a * 2 + 1]!,
      bx = plan[b * 2]!,
      bz = plan[b * 2 + 1]!,
      cx = plan[c * 2]!,
      cz = plan[c * 2 + 1]!;
    let shapes: Corner[][] | undefined;
    for (const { at, reach, sides } of tears) {
      if (
        Math.min(ax, bx, cx) > at[0] + reach ||
        Math.max(ax, bx, cx) < at[0] - reach ||
        Math.min(az, bz, cz) > at[1] + reach ||
        Math.max(az, bz, cz) < at[1] - reach
      )
        continue;
      const next: Corner[][] = [];
      for (const shape of shapes ?? [
        [
          [a, b, c, 1, 0, 0],
          [a, b, c, 0, 1, 0],
          [a, b, c, 0, 0, 1],
        ] as Corner[],
      ]) {
        let rest = shape;
        const outside: Corner[][] = [];
        for (const [p, q, d] of sides) {
          const away = (k: Corner) =>
              k[3] * (ax * p + az * q) +
              k[4] * (bx * p + bz * q) +
              k[5] * (cx * p + cz * q) -
              d,
            inner: Corner[] = [],
            outer: Corner[] = [];
          rest.forEach((one, i) => {
            const to = rest[(i + 1) % rest.length]!,
              f = away(one),
              g = away(to);
            (f <= 0 ? inner : outer).push(one);
            if (f <= 0 === g <= 0) return;
            const k = f / (f - g),
              mix = (n: 3 | 4 | 5) => one[n] + (to[n] - one[n]) * k,
              cut: Corner = [a, b, c, mix(3), mix(4), mix(5)];
            inner.push(cut);
            outer.push(cut);
          });
          if (outer.length > 2) outside.push(outer);
          rest = inner;
          if (rest.length < 3) break;
        }
        // Beside the hole after all: it stays in one piece.
        if (rest.length < 3) next.push(shape);
        else next.push(...outside);
      }
      shapes = next;
      if (!shapes.length) break;
    }
    if (!shapes) kept.push(a, b, c);
    else
      for (const shape of shapes) {
        const at = shape.map(corner);
        for (let i = 2; i < at.length; i++)
          kept.push(at[0]!, at[i - 1]!, at[i]!);
      }
  }
  yield;
  const total = count + made.length;
  for (const [kind, one] of data) {
    const { values, size } = one,
      all = new Float32Array(total * size);
    all.set(
      values.length > count * size ? values.subarray(0, count * size) : values,
    );
    yield;
    for (const [i, [a, b, c, u, v, w]] of made.entries()) {
      if (i && i % A_STEP === 0) yield;
      for (let k = 0; k < size; k++)
        all[(count + i) * size + k] =
          values[a * size + k]! * u +
          values[b * size + k]! * v +
          values[c * size + k]! * w;
    }
    data.set(kind, { values: all, size });
    yield;
  }
  // A part of one colour has it in its material, and burns as well.
  if (burn && !data.has(Buffers.ColorKind)) {
    data.set(Buffers.ColorKind, {
      values: new Float32Array(total * 4).fill(1),
      size: 4,
    });
    yield;
  }
  const paint = burn && data.get(Buffers.ColorKind);
  if (paint)
    for (let i = 0; i < total; i++) {
      if (i && i % 500 === 0) yield;
      let x = plan[i * 2]!,
        z = plan[i * 2 + 1]!;
      if (i >= count) {
        const [a, b, c, u, v, w] = made[i - count]!;
        x = plan[a * 2]! * u + plan[b * 2]! * v + plan[c * 2]! * w;
        z = plan[a * 2 + 1]! * u + plan[b * 2 + 1]! * v + plan[c * 2 + 1]! * w;
      }
      const { values, size } = paint,
        at = i * size,
        black = burn(x, z) * 0.93,
        [r, g, b] = [values[at]!, values[at + 1]!, values[at + 2]!],
        grey = (r + g + b) / 3;
      // The rest of the paint is dull, but tells whose ship it was.
      values[at] =
        (r * 0.72 + grey * 0.28) * 0.58 * tone * (1 - black) + 0.02 * black;
      values[at + 1] =
        (g * 0.72 + grey * 0.28) * 0.56 * tone * (1 - black) + 0.0175 * black;
      values[at + 2] =
        (b * 0.72 + grey * 0.28) * 0.56 * tone * (1 - black) + 0.018 * black;
      if (finishes) values[at + 3] = MATT;
    }
  return {
    ...{ data, indices: Uint32Array.from(kept) },
    positions: data.get(Buffers.PositionKind)!.values,
  };
}

/** Parts of one material each are polished metal or glossy plastic. On a wreck they are matt: the same material
 * with other numbers, so that no shader has to be built for it. */
const mattOf = new WeakMap<PBRMaterial, PBRMaterial>();
function matt(material: PBRMaterial) {
  if (
    hasShipFinishes(material) ||
    /glass|decal|relief|^remote-dark/.test(material.name)
  )
    return material;
  let made = mattOf.get(material);
  if (!made) {
    made = cloneShipMaterial(material);
    const { sameAs } = material.metadata ?? {};
    made.metadata = sameAs ? { sameAs: `matt|${sameAs}` } : null;
    made.metallic = 0;
    made.roughness = made.metallicTexture ? 1 : 0.8;
    made.specularIntensity = 0.4;
    made.environmentIntensity = material.environmentIntensity * 0.6;
    made.clearCoat.intensity = 0;
    mattOf.set(material, made);
    const own = made;
    material.onDisposeObservable.addOnce(() => own.dispose(false, false));
  }
  return made;
}

interface Kept {
  mesh?: Mesh;
  /** What it was made of. The far version of a ship gets its shape and its paint some time after it is seen. */
  material: Material | null;
  corners: number;
  /** A ship of single meshes leaves out the triangles of a part that it lost. */
  triangles: number;
  /** There is nothing left of it. */
  gone?: boolean;
}
/** Torn meshes by whole mesh and its place in the ship. */
const torn = new WeakMap<Mesh, Map<string, Kept>>();
const placeKey = ({ m }: Matrix) => Array.from(m, (n) => n.toFixed(2)).join();

/** The one that has the shape: ships near by are copies of one design, the own ship is made of single meshes. */
const shapeOf = (mesh: AbstractMesh) =>
  mesh instanceof InstancedMesh ? mesh.sourceMesh : (mesh as Mesh);

/** Shows the torn hull of one ship instead of its whole one. */
export function createWreckHull(
  root: TransformNode,
  skip: TransformNode,
  tears: () => readonly Tear[],
  { radiusM, engines = [] }: Pick<EvaShipModel, "radiusM" | "engines">,
) {
  const drives = engines.map(({ at: [x, y], lengthM }): P2 => [
    x,
    y - lengthM / 2,
  ]);
  const twins = new Map<
    AbstractMesh,
    { twin?: AbstractMesh; kept?: Kept; mask: number; on: boolean }
  >();
  const ours = new WeakSet<AbstractMesh>();
  /** The holes that burn the paint of a place. */
  let burnt: ReturnType<typeof tearsNear> | undefined;
  let work: Generator<void, void> | undefined;
  const scene = root.getScene();
  /** What of it is drawn together. */
  const joined = createJoinedWreck(
    root,
    () =>
      [...twins.values()].flatMap(({ twin, on }) =>
        on && twin instanceof InstancedMesh ? [twin] : [],
      ),
    ours,
  );
  const wanted = () =>
    root
      .getChildMeshes()
      .filter(
        (mesh) =>
          !ours.has(mesh) &&
          (mesh instanceof InstancedMesh || single(mesh)) &&
          !mesh.isDescendantOf(skip) &&
          (mesh.layerMask !== 0 || !!twins.get(mesh)?.on) &&
          !!shapeOf(mesh).material &&
          shapeOf(mesh).getTotalIndices() > 0,
      );
  /** Of the own ship. Its rooms are switched off while it is seen from outside; its doors only burn. */
  const single = (mesh: AbstractMesh) =>
    mesh instanceof Mesh &&
    mesh.isVisible &&
    mesh.isEnabled() &&
    // Fans that are drawn together are blown out; what else is drawn so is inside.
    (!mesh.hasThinInstances || !!mesh.metadata?.instancedJoints) &&
    !mesh.name.startsWith("prefab-doors:") &&
    mesh.metadata?.role !== "remote";
  const jointOf = (mesh: AbstractMesh): boolean =>
    !!mesh.metadata?.orbitalJoint ||
    (mesh.parent !== root &&
      !!(mesh.parent as AbstractMesh | null)?.metadata?.orbitalJoint);
  /** Where the machine stands that a moving part belongs to, in the ship. */
  const standOf = ({ metadata, parent }: AbstractMesh): Vector3 | undefined =>
    (
      (metadata?.orbitalFrame ?? parent?.metadata?.orbitalFrame) as
        Matrix | undefined
    )?.getTranslation();
  const sizeOf = (mesh: AbstractMesh) =>
    mesh.getBoundingInfo().boundingSphere.radiusWorld;
  /** A copy goes, a shape is kept for the next time. */
  const drop = (twin?: AbstractMesh) => {
    if (twin instanceof InstancedMesh) twin.dispose();
    else twin?.setEnabled(false);
  };
  const keys = new WeakMap<AbstractMesh, string>();
  function keyOf(mesh: AbstractMesh) {
    let key = keys.get(mesh);
    if (key) return key;
    key = jointOf(mesh)
      ? "joint"
      : placeKey(
          mesh
            .computeWorldMatrix(true)
            .multiply(root.computeWorldMatrix(true).clone().invert()),
        );
    keys.set(mesh, key);
    return key;
  }
  const keptOf = (mesh: AbstractMesh) => {
    const from = shapeOf(mesh),
      kept = torn.get(from)?.get(keyOf(mesh));
    return kept?.material === from.material &&
      kept?.corners === from.getTotalVertices() &&
      kept.triangles === from.getTotalIndices()
      ? kept
      : undefined;
  };
  /** The outer doors are the ship's own, each in the colour of its board: only their paint burns. */
  const doors = new Map<PBRMaterial, Color3>();
  function burnDoors() {
    for (const { name, material } of root.getChildMeshes())
      if (
        name.startsWith("prefab-doors:") &&
        material instanceof PBRMaterial &&
        !doors.has(material)
      ) {
        doors.set(material, material.albedoColor.clone());
        material.albedoColor.scaleInPlace(0.3);
      }
  }
  function* make(mesh: AbstractMesh): Generator<void, void> {
    const from = shapeOf(mesh),
      key = keyOf(mesh);
    let known = torn.get(from);
    if (!known) torn.set(from, (known = new Map()));
    if (keptOf(mesh)) return;
    const { material } = from,
      of = {
        ...{ material, corners: from.getTotalVertices() },
        triangles: from.getTotalIndices(),
      };
    if (from.hasThinInstances)
      return void known.set(key, { ...of, gone: true });
    const joint = key === "joint",
      stand = joint && standOf(mesh),
      holes = joint ? [] : tears(),
      place = mesh
        .getWorldMatrix()
        .multiply(root.getWorldMatrix().clone().invert());
    // The simple version has few corners: soot at one of them darkens a whole side, and from far away the
    // ship would be lost in the dark.
    const near = (burnt ??= tearsNear(tears(), scorchM(radiusM)));
    const far = /relief|^proxy/.test(material?.name ?? "");
    let found = yield* tornMesh(
      ...([from, place, holes] as const),
      // A part that moves is burnt all over, whichever way it looks.
      joint
        ? (x, z) => 0.3 + 0.5 * cloud(x * 1.7, z * 1.7)
        : (x, z) => charAt(near(x, z), radiusM, x, z, drives) * (far ? 0.3 : 1),
      material instanceof PBRMaterial && hasShipFinishes(material),
      far ? 1.25 : 1,
    );
    // What carried it is torn away: it does not hang there on its own.
    if (stand && tears().some((one) => inTear(one, stand.x, stand.z)))
      found = undefined;
    // Somebody else was quicker, or the ship is gone.
    if (keptOf(mesh) || from.isDisposed()) return;
    const before = known.get(key)?.mesh;
    if (!found?.indices.length) {
      known.set(key, { ...of, gone: true });
      return void before?.dispose(false, false);
    }
    const made = canAppear(new Mesh(`${from.name}:torn`, scene));
    for (const [kind, { values, size }] of found.data) {
      made.setVerticesData(kind, values, false, size);
      yield;
    }
    made.setIndices(found.indices);
    made.parent = from.parent;
    // A lamp keeps its own, which goes dark with the ship.
    made.material =
      material instanceof PBRMaterial && darkCover(from) !== "lamp"
        ? matt(material)
        : material;
    made.sideOrientation = from.sideOrientation;
    made.hasVertexAlpha = from.hasVertexAlpha;
    made.receiveShadows = from.receiveShadows;
    made.isVisible = made.isPickable = false;
    // The simple version of a ship names the paint it wears without its lights.
    made.metadata = {
      role: mesh === from ? from.metadata?.role : "remote",
      unlit: from.metadata?.unlit,
    };
    moldedLightRig(scene).include([made]);
    from.onDisposeObservable.addOnce(() => {
      if (known.get(key)?.mesh === made) known.delete(key);
      made.dispose(false, false);
    });
    known.set(key, { ...of, mesh: made });
    before?.dispose(false, false);
  }
  return {
    /** What the torn hull will need a shader for, and the pieces that fly off, before anything is torn. */
    wears(pieces?: string): Wears[] {
      return wanted().flatMap((mesh) => {
        if (mesh.hasThinInstances) return [];
        const from = shapeOf(mesh),
          single = mesh === from,
          cover = darkCover(from),
          torn: Wears = {
            mesh,
            role: single ? from.metadata?.role : "remote",
            coloured: true,
            // The light of its engines goes out before it breaks.
            material: cover === "engines" ? from.metadata?.unlit : undefined,
          },
          piece: Wears = { mesh, role: pieces, coloured: true };
        // Lamps and panes are not on a piece. What is torn of them on a ship near by is their dark twin,
        // which has its shaders already (remote-dark.ts).
        if (cover === "lamp" || cover === "glass") return single ? [torn] : [];
        return cover === "joint" && !single ? [piece] : [torn, piece];
      });
    },
    /** Whether the graphics card can draw all that is torn. */
    built() {
      let all = true;
      for (const mesh of wanted())
        if (keptOf(mesh)?.mesh?.isReady(true, shapeOf(mesh) !== mesh) === false)
          all = false;
      return all;
    },
    /** Whether anything of it is in the picture. */
    can: () => wanted().length > 0,
    /** The next steps of tearing it. Undefined when all that is drawn now is there. */
    work() {
      if (work) return work;
      // The largest first: the hull before its lamps.
      const [next] = wanted()
        .filter((mesh) => !keptOf(mesh))
        .sort((a, b) => sizeOf(b) - sizeOf(a));
      if (!next) return;
      return (work = (function* () {
        yield* make(next);
        work = undefined;
      })());
    },
    /** Afterwards: fewer drawings for the same picture. */
    join: joined.work,
    /** Call in each picture from the moment it breaks. What is not torn yet is not shown. Says whether other
     * meshes are shown now. */
    show() {
      let news = joined.show();
      burnDoors();
      for (const mesh of wanted()) {
        const kept = keptOf(mesh);
        let row = twins.get(mesh);
        if (!row) {
          row = { mask: mesh.layerMask, on: false };
          twins.set(mesh, row);
          mesh.onDisposeObservable.addOnce(() => twins.delete(mesh));
          // A lamp or a pane is hidden by its dark twin in this picture, which then is what is torn.
          if (!kept) continue;
        }
        if (kept && row.kept !== kept) {
          news = true;
          row.kept = kept;
          drop(row.twin);
          row.twin = undefined;
          // One of a kind is shown itself: a copy of it would need a shader of its own.
          const alone = shapeOf(mesh) === mesh,
            twin = alone
              ? kept.mesh
              : kept.mesh?.createInstance(`${mesh.name}:torn`);
          if (twin) {
            ours.add(twin);
            twin.parent = mesh;
            twin.isPickable = false;
            // The list of its parts belongs to the whole mesh, by the order of its triangles.
            twin.metadata = alone
              ? { role: mesh.metadata?.role, torn: true }
              : { ...mesh.metadata, torn: true };
            if (alone) {
              twin.setEnabled(true);
              twin.isVisible = true;
            }
            const stand = jointOf(mesh) && standOf(mesh);
            if (stand) {
              // Out of its bearing, all parts of one machine together.
              const h = noise(stand.x * 3.1 + stand.z * 7.7),
                now = mesh
                  .computeWorldMatrix(true)
                  .multiply(root.computeWorldMatrix(true).clone().invert()),
                lean = Matrix.Translation(-stand.x, -stand.y, -stand.z)
                  .multiply(
                    Matrix.RotationYawPitchRoll(
                      (h - 0.5) * 0.9,
                      0.08 + 0.14 * h,
                      (h - 0.5) * 0.5,
                    ),
                  )
                  .multiply(Matrix.Translation(stand.x, stand.y, stand.z));
              twin.rotationQuaternion = new Quaternion();
              now
                .multiply(lean)
                .multiply(Matrix.Invert(now))
                .decompose(
                  twin.scaling,
                  twin.rotationQuaternion,
                  twin.position,
                );
            }
            twin.layerMask = row.mask;
            row.twin = twin;
          }
        }
        if (!row.on) {
          news = row.on = true;
          row.mask = mesh.layerMask;
          mesh.layerMask = 0;
          if (row.twin) row.twin.layerMask = row.mask;
        }
        const { twin } = row;
        if (!twin) continue;
        const visible =
          mesh.isVisible &&
          !(twin instanceof InstancedMesh && joined.has(twin));
        if (twin.isVisible === visible) continue;
        twin.isVisible = visible;
        joined.changed();
      }
      if (news) joined.changed();
      return news;
    },
    /** Whole again. */
    hide() {
      work?.return();
      work = undefined;
      joined.clear();
      for (const [mesh, row] of twins) {
        if (row.on) mesh.layerMask = row.mask;
        drop(row.twin);
      }
      twins.clear();
      for (const [paint, colour] of doors) paint.albedoColor.copyFrom(colour);
      doors.clear();
    },
  };
}
export type WreckHull = ReturnType<typeof createWreckHull>;
