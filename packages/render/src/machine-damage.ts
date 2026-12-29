import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "./mesh-roles";
import { freshTear, noteTear } from "./torn-machines";

interface Surface {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  indexStart?: number;
  indexCount?: number;
  transform?: Matrix;
  moving?: boolean;
}

const paints = new WeakMap<Scene, PBRMaterial>();
function tornMetal(scene: Scene) {
  let paint = paints.get(scene);
  if (!paint) {
    paint = new PBRMaterial("scorched steel", scene);
    paint.backFaceCulling = false;
    paint.twoSidedLighting = true;
    paint.roughness = 0.82;
    paint.metallic = 0.08;
    paint.zOffset = -1;
    paints.set(scene, paint);
  }
  return paint;
}

/** The same vertex layout and material as a cover, but no broken model or
 * visible draw. Cover the ship rig, plain exterior and sheltered room lighting. */
export function damageShaderSamples(scene: Scene) {
  const data = new VertexData();
  data.positions = [0, 0, 0, 1, 0, 0, 0, 0, 1];
  data.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0];
  data.colors = Array(12).fill(1);
  data.indices = [0, 2, 1];
  return ["ship", "outside", "station"].map((kind) => {
    const mesh = new Mesh("damage shader " + kind, scene);
    mesh.setEnabled(false);
    mesh.isVisible = mesh.isPickable = false;
    if (kind === "station") {
      // The cabin ceiling replaces the exterior lights on this layer.
      mesh.layerMask |= 0x10000000;
      mesh._resyncLightSources();
    }
    data.applyToMesh(mesh);
    mesh.material = tornMetal(scene);
    return setMeshRole(mesh, "equipment");
  });
}

const steel = [0.29, 0.33, 0.38],
  edge = [0.71, 0.74, 0.77],
  char = [0.013, 0.011, 0.014],
  looms = [
    [0.68, 0.19, 0.039],
    [0.12, 0.26, 0.39],
    [0.64, 0.48, 0.14],
  ],
  inside = [0.042, 0.051, 0.067];

/** Sample the actual upper surface. A shared paint batch can contain many
 * machines, so only the index ranges of this mount take part. */
function* roof(surfaces: Surface[]) {
  const low = new Vector3(Infinity, Infinity, Infinity),
    high = low.negate();
  const point = new Vector3();
  function* visit(
    f: (a: Vector3, b: Vector3, c: Vector3) => void,
    staticOnly = false,
  ) {
    let left = 128;
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3();
    for (const {
      positions,
      indices,
      indexStart = 0,
      indexCount = indices.length,
      transform,
      moving,
    } of surfaces) {
      if (staticOnly && moving) continue;
      const read = (i: number, out: Vector3) => {
        const j = indices[i]! * 3;
        point.set(positions[j]!, positions[j + 1]!, positions[j + 2]!);
        if (transform) Vector3.TransformCoordinatesToRef(point, transform, out);
        else out.copyFrom(point);
      };
      for (let i = indexStart; i < indexStart + indexCount; i += 3) {
        read(i, a);
        read(i + 1, b);
        read(i + 2, c);
        f(a, b, c);
        if (!--left) {
          yield;
          left = 128;
        }
      }
    }
  }
  yield* visit((a, b, c) => {
    low.minimizeInPlace(a).minimizeInPlace(b).minimizeInPlace(c);
    high.maximizeInPlace(a).maximizeInPlace(b).maximizeInPlace(c);
  });
  const span = high.subtract(low);
  if (Math.min(span.x, span.z) < 0.01) return;
  // Project once onto a small grid. Keep the first metal seen from above,
  // including stepped lids, recessed fans and the crowns of cylindrical tanks.
  const n = 24,
    heights = new Float32Array(n * n).fill(-Infinity);
  const dx = span.x / n,
    dz = span.z / n,
    x0 = low.x + dx / 2,
    z0 = low.z + dz / 2;
  yield* visit((a, b, c) => {
    const bx = b.x - a.x,
      bz = b.z - a.z,
      cx = c.x - a.x,
      cz = c.z - a.z,
      det = bx * cz - bz * cx;
    if (Math.abs(det) < 1e-10) return;
    const left = Math.ceil((Math.min(a.x, b.x, c.x) - x0) / dx),
      right = Math.floor((Math.max(a.x, b.x, c.x) - x0) / dx),
      top = Math.ceil((Math.min(a.z, b.z, c.z) - z0) / dz),
      bottom = Math.floor((Math.max(a.z, b.z, c.z) - z0) / dz);
    for (let z = top; z <= bottom; z++)
      for (let x = left; x <= right; x++) {
        const u = x0 + x * dx - a.x,
          v = z0 + z * dz - a.z;
        const s = (u * cz - v * cx) / det,
          t = (v * bx - u * bz) / det;
        if (s >= 0 && t >= 0 && s + t <= 1) {
          const i = x + z * n;
          heights[i] = Math.max(
            heights[i]!,
            a.y + s * (b.y - a.y) + t * (c.y - a.y),
          );
        }
      }
  });
  let best = -Infinity,
    at = 0;
  heights.forEach((y, i) => {
    const score =
      (y - low.y) / Math.max(0.01, span.y) -
      Math.hypot((i % n) - 15, Math.floor(i / n) - 14) / n;
    if (score > best) {
      best = score;
      at = i;
    }
  });
  if (!Number.isFinite(best)) return;
  const x = at % n,
    z = Math.floor(at / n);
  return {
    x: x0 + x * dx,
    y: heights[at]!,
    z: z0 + z * dz,
    span,
    visit,
    high,
    height: (u: number, v: number) => {
      const a = Math.round(x + u / dx),
        b = Math.round(z + v / dz);
      return a < 0 || b < 0 || a >= n || b >= n
        ? -Infinity
        : heights[a + b * n]!;
    },
  };
}

/** One opaque draw only while damaged. The folded skin stays attached at the
 * seam. At zero HP the other lip tears out and the severed loom hangs free.
 * No light, texture, or edit to the shared original; its smoke and sparks are in torn-machines.ts. */
function* buildCover(
  parent: TransformNode,
  surfaces: Surface[],
  broken: boolean,
  id: string,
) {
  const top = yield* roof(surfaces);
  if (!top) return;
  const { span } = top,
    r =
      Math.min(
        span.x,
        span.z,
        Math.max(span.y * 1.35, 0.45 * Math.min(span.x, span.z)),
      ) * (broken ? 0.28 : 0.16);
  // Keep both view banks and both stages of this tear consistent.
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++)
    seed = Math.imul(seed ^ id.charCodeAt(i), 16777619) >>> 0;
  const copper = looms[seed % looms.length]!;
  const angle = (((seed % 89) - 44) * Math.PI) / 180;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const across = top.high.x - top.x < top.high.z - top.z;
  const rise = Math.min(1, (span.y * 0.24) / r);
  const local = (x: number, z: number) => {
    const u = cos * x - sin * z,
      v = sin * x + cos * z;
    return across ? ([v, -u] as const) : ([u, v] as const);
  };
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const point = (x: number, y: number, z: number, paint: number[]) => {
    const [u, v] = local(x, z);
    positions.push(top.x + u * r, top.y + y * r, top.z + v * r);
    colors.push(...paint, 1);
    return positions.length / 3 - 1;
  };
  function quad(a: number, b: number, c: number, d: number) {
    indices.push(a, b, c, a, c, d);
  }
  // Burn the actual neighbouring facets, including the shoulder visible
  // from outside. Stop at a fixed triangle budget even on a capital ship.
  const centre = new Vector3(),
    ab = new Vector3(),
    ac = new Vector3();
  yield* top.visit((a, b, c) => {
    if (indices.length >= 3 * 360) return;
    centre
      .copyFrom(a)
      .addInPlace(b)
      .addInPlace(c)
      .scaleInPlace(1 / 3);
    const x = (centre.x - top.x) / r,
      z = (centre.z - top.z) / r,
      depth = (top.y - centre.y) / r;
    const d = x * x + z * z + depth * depth * 0.62;
    if (d > 2.9 + 0.42 * Math.sin(11 * x + 7 * z)) return;
    a.subtractToRef(b, ab);
    a.subtractToRef(c, ac);
    Vector3.CrossToRef(ab, ac, centre);
    // Do not spend triangles on the small bevels inside a housing.
    if (centre.lengthSquared() < r ** 4 * 0.000025) return;
    const n = positions.length / 3;
    const shade = 0.016 + 0.019 * d;
    for (const v of [a, b, c]) {
      positions.push(v.x, v.y, v.z);
      colors.push(shade * 1.2, shade, shade, 1);
    }
    indices.push(n, n + 1, n + 2);
  }, true);
  const sides = 15;
  const hub = point(0, 0.028, 0, char);
  let previous: number[] = [];
  for (const radius of [0.57, 0.84, 1.12]) {
    const row = Array.from({ length: sides }, (_, i) => {
      const angle = (i * 2 * Math.PI) / sides,
        reach = radius * (1 + 0.16 * Math.sin(i * 17));
      const x = reach * Math.cos(angle),
        z = reach * Math.sin(angle);
      const h = (top.height(...local(x * r, z * r)) - top.y) / r;
      const y =
        radius < 0.6 ? 0.024 : Math.min(0.05, Math.max(-0.55, h) + 0.03);
      return point(x, y, z, radius > 1 ? inside : char);
    });
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (!previous.length) indices.push(hub, row[j]!, row[i]!);
      else quad(previous[i]!, previous[j]!, row[j]!, row[i]!);
    }
    previous = row;
  }
  // A sheet folds at the hinge, then creases again along its torn edge.
  function flap(side: number, lift: number, length: number) {
    let last: number[] = [];
    for (let j = 0; j <= 6; j++) {
      const z = (j / 3 - 1) * length,
        tear = 0.18 * Math.sin(j * 4.7 + (seed % 31));
      const row = [
        point(side * 0.57, -0.46, z, char),
        point(side * 0.56, 0.03, z, inside),
        point(side * 0.86, lift * 0.55, z, j === 1 || j === 5 ? edge : steel),
        point(side * (0.65 + tear), lift * (1 + tear), z + 0.09, steel),
        point(side * (0.61 + tear), lift * (1.07 + tear), z + 0.09, edge),
      ];
      if (j)
        for (let i = 1; i < row.length; i++)
          quad(last[i - 1]!, last[i]!, row[i]!, row[i - 1]!);
      last = row;
    }
  }
  flap(-1, broken ? 0.78 * rise : 0.37 * rise, 0.72);
  if (broken) flap(1, 0.43 * rise, 0.5);
  // The severed ends of three cooling ribs pick out the dark interior from above.
  for (const z of [-0.33, -0.06, 0.21]) {
    quad(
      point(-0.46, 0.05, z, inside),
      point(0.47, 0.05, z, inside),
      point(0.47, 0.1, z + 0.06, steel),
      point(-0.46, 0.1, z + 0.06, steel),
    );
  }
  function wire(path: [number, number, number][], thickness: number) {
    let last: number[] = [];
    for (const [i, [x, y, z]] of path.entries()) {
      const paint =
        i === path.length - 1 ? edge : i === path.length - 2 ? char : copper;
      const row = Array.from({ length: 5 }, (_, j) => {
        const a = (2 * Math.PI * j) / 5;
        return point(
          x + Math.cos(a) * thickness,
          y + Math.sin(a) * thickness,
          z + Math.sin(a) * thickness,
          paint,
        );
      });
      if (i)
        for (let j = 0; j < 5; j++)
          quad(last[j]!, last[(j + 1) % 5]!, row[(j + 1) % 5]!, row[j]!);
      last = row;
    }
  }
  wire(
    [
      [-0.31, -0.21, -0.5],
      [-0.28, 0.16, -0.41],
      [0.02, 0.22, -0.13],
      [0.14, 0.13, 0.19],
      [0.28, -0.18, 0.47],
    ],
    0.07,
  );
  if (broken && seed % 4 !== 0) {
    const end = Math.min(
      2,
      (across ? top.high.x - top.x : top.high.z - top.z) / (r * cos) + 0.09,
    );
    wire(
      [
        [0.19, -0.3, -0.45],
        [0.22, 0.21, -0.25],
        [-0.18, 0.36, 0.28],
        [-0.36, 0.28, 0.7],
        [-0.2, 0.08, end],
        [-0.13, -0.32, end + 0.08],
        [-0.26, -0.77, end + 0.04],
        [-0.24, -0.94, end + 0.07],
      ],
      0.062,
    );
  }
  if (parent.isDisposed()) return;
  const scene = parent.getScene(),
    mesh = new Mesh("torn machine cover", scene);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.normals = [];
  VertexData.ComputeNormals(positions, indices, data.normals);
  data.applyToMesh(mesh);
  mesh.material = tornMetal(scene);
  mesh.parent = parent;
  mesh.isPickable = false;
  setMeshRole(mesh, "equipment");
  noteTear({
    ...{ mesh, broken, radius: r },
    at: new Vector3(top.x, top.y, top.z),
  });
  return mesh;
}

/** Single previews and independent machine views use the same builder. */
export function damagedCover(
  parent: TransformNode,
  surfaces: Surface[],
  broken: boolean,
  id: string,
) {
  const work = buildCover(parent, surfaces, broken, id);
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

function moves(mesh: AbstractMesh) {
  return (
    !!mesh.metadata?.orbitalJoint ||
    /^rotor(~\d+)?$/.test(mesh.material?.name ?? "")
  );
}

export function machineCover(
  root: TransformNode,
  meshes: readonly AbstractMesh[],
  broken: boolean,
  id: string,
) {
  const inverse = Matrix.Invert(root.computeWorldMatrix(true));
  return damagedCover(
    root,
    meshes.flatMap((mesh) => {
      if (!mesh.getTotalVertices() || !mesh.isEnabled(false) || !mesh.isVisible)
        return [];
      const transform = mesh.computeWorldMatrix(true).multiply(inverse);
      const positions = mesh.getVerticesData("position"),
        indices = mesh.getIndices();
      return positions && indices && Math.abs(transform.determinant()) > 1e-9
        ? [{ positions, indices, transform, moving: moves(mesh) }]
        : [];
    }),
    broken,
    id,
  );
}

interface Placement {
  object: string;
  piece: string;
  indexStart: number;
  indexCount: number;
}

export function takesCover(piece: string) {
  return (
    /^(drive|module|reactor)\./.test(piece) &&
    (piece.startsWith("drive.") ||
      piece.startsWith("module.armor-plate.") ||
      !/\.t[2-5]\./.test(piece))
  );
}

/** Look for a placement without fetching any vertex data on the hit path.
 * Only a public loss needs to know immediately whether to keep this model. */
function* placements(meshes: readonly AbstractMesh[], id: string) {
  const name = id.slice("mount:".length),
    drive = "propulsion:" + name,
    core = "core:" + name;
  for (const mesh of meshes) {
    if (
      !(mesh.parent instanceof TransformNode) ||
      mesh.isDisposed() ||
      mesh.metadata?.instancedJoints
    )
      continue;
    const ranges = mesh.metadata?.authoredStudy?.placementRanges as
      Placement[] | undefined;
    if (!ranges) continue;
    for (const range of ranges) {
      const { object, piece } = range;
      if (
        (object === id || object === drive || object === core) &&
        piece &&
        takesCover(piece)
      )
        yield { mesh, bank: mesh.parent, range };
    }
  }
}

/** Deck and flight batches have independent parents and visibility. Do not
 * touch their shared materials, index buffers, or neighbouring placements. */
function* mountCovers(
  meshes: readonly AbstractMesh[],
  id: string,
  broken: boolean,
) {
  const groups = new Map<
    TransformNode,
    { surfaces: Surface[]; yaw?: AbstractMesh }
  >();
  for (const { mesh, bank, range } of placements(meshes, id)) {
    const positions = mesh.getVerticesData("position"),
      indices = mesh.getIndices();
    if (!positions || !indices) continue;
    let group = groups.get(bank);
    if (!group) groups.set(bank, (group = { surfaces: [] }));
    if (mesh.metadata?.orbitalJoint === "yaw") group.yaw ??= mesh;
    group.surfaces.push({
      positions,
      indices,
      moving: moves(mesh),
      indexStart: range.indexStart,
      indexCount: range.indexCount,
    });
  }
  for (const [bank, { surfaces, yaw }] of groups) {
    const parent = yaw ?? bank;
    if (parent.isDisposed()) continue;
    const cover = yield* buildCover(parent, surfaces, broken, id);
    if (cover) yield cover;
  }
}

export function shipCovers(
  meshes: readonly AbstractMesh[],
  onCreate?: (mesh: Mesh) => void,
  /** The ship was seen whole before, so what breaks now is news. */
  known = false,
) {
  type MountDamage = {
    broken: boolean;
    /** It was seen whole, or less broken, before. */
    fresh: boolean;
    covers: Mesh[];
    work?: ReturnType<typeof mountCovers>;
  };
  const made = new Map<string, MountDamage>();
  const scene = meshes[0]?.getScene();
  let stop: (() => void) | undefined;
  // Share a slice between deck and flight. At most one new draw per ship
  // per frame, even if the whole salvo lands in one simulation step.
  function advance() {
    const until = performance.now() + 0.55;
    for (const row of made.values()) {
      while (row.work) {
        const step = row.work.next();
        if (step.done) row.work = undefined;
        else if (step.value) {
          row.covers.push(step.value);
          if (row.fresh) freshTear(step.value);
          onCreate?.(step.value);
          return;
        }
        if (performance.now() >= until) return;
      }
    }
    stop?.();
    stop = undefined;
  }
  function update(damage: ReadonlyMap<string, number>) {
    for (const [id, record] of made) {
      if (damage.has(id) && record.broken === (damage.get(id) === 1)) continue;
      for (const mesh of record.covers) mesh.dispose();
      made.delete(id);
    }
    for (const [id, loss] of damage) {
      if (made.has(id)) continue;
      const broken = loss === 1;
      made.set(id, {
        broken,
        fresh: known,
        covers: [],
        work: mountCovers(meshes, id, broken),
      });
      if (!stop && scene) {
        const observer = scene.onAfterRenderObservable.add(advance);
        stop = () => scene.onAfterRenderObservable.remove(observer);
      }
    }
    if (stop && ![...made.values()].some((row) => row.work)) {
      stop();
      stop = undefined;
    }
    known = true;
  }
  return {
    update,
    dispose() {
      stop?.();
      stop = undefined;
      for (const record of made.values()) {
        record.work = undefined;
        for (const mesh of record.covers) mesh.dispose();
      }
      made.clear();
    },
    shows(id: string) {
      const key = "mount:" + id,
        row = made.get(key);
      return (
        !!row &&
        (row.covers.length > 0 ||
          (!!row.work && !placements(meshes, key).next().done))
      );
    },
  };
}
