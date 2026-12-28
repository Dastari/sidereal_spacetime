/**
 * The lockers, cold stores and safes of a ship open while somebody is at them: their own doors swing
 * out, and behind them are shelves instead of a solid block. The doors are the triangles of the drawn
 * piece itself, so they keep its colours, wear and lamps. Presentation only.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { DARK, partsOf, RIB, Solid, type Box } from "./crate-lid";
import { hideRanges, wholeIndices, type IndexRange } from "./hidden-ranges";
import { litLike } from "./lit-like";
import { setMeshRole } from "./mesh-roles";
import { leafSlides, swinging } from "./open-crate";
import { openings } from "./openings";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "./pbr-light-budget";
import { storagesOf } from "./ship-racks";

/** Metres in the frame of the drawing: x to its right, y up, z to the front. */
interface Cupboard {
  w: number;
  top: number;
  front: number;
  back: number;
  /** Its doors, over the floor. */
  from: number;
  to: number;
  /** Where each door turns: one on the left, or both sides. */
  hinges: readonly number[];
  shelves: readonly number[];
  /** Between these two heights a load goes in. */
  bay: readonly [number, number];
}
/** By design. The numbers come from the drawings (`station_furnish/cabin.py`). */
export const CUPBOARDS: Readonly<Record<string, Cupboard>> = {
  "shipyard.equipment.wall-locker": {
    ...{ w: 0.807, top: 1.7, front: 0.268, back: -0.308 },
    ...{
      from: 0.1,
      to: 1.66,
      hinges: [-0.389, 0.389],
      shelves: [0.62, 1.14],
      bay: [0.62, 1.1],
    },
  },
  "cabin.locker.suit": {
    ...{ w: 1, top: 1.92, front: 0.22, back: -0.23 },
    ...{
      from: 0.1,
      to: 1.88,
      hinges: [-0.482, 0.482],
      shelves: [0.36, 1.52],
      bay: [0.36, 1.48],
    },
  },
  "cabin.cold-store": {
    ...{ w: 0.5, top: 1.72, front: 0.26, back: -0.31 },
    ...{
      from: 0.59,
      to: 1.69,
      hinges: [-0.235],
      shelves: [0.98, 1.34],
      bay: [0.98, 1.31],
    },
  },
  "cabin.safe": {
    ...{ w: 0.61, top: 0.8, front: 0.27, back: -0.3 },
    ...{
      from: 0.09,
      to: 0.76,
      hinges: [-0.262],
      shelves: [0.42],
      bay: [0.42, 0.74],
    },
  },
};
/** A door swings so far, radians. */
const OPENS = 1.78;
/** A part of a door ends at most so far behind the front of the case, metres. */
const IN_FRONT = 0.03;
/** The work is at most so far from the outside of the furniture, metres. */
const NEAR_M = 0.4;
/** The lining: its thickness, and from the outside of the case to it. */
const LINING = 0.022,
  CASE = 0.02;
/** Warm light under the top, linear. */
const LAMP = [1, 0.86, 0.62];

interface Source {
  mesh: Mesh;
  ranges: IndexRange[];
}
/** One cut of a batch, as triangles of the corners it takes from there. */
interface Cut {
  mesh: Mesh;
  /** Their places in the batch. */
  corners: readonly number[];
  indices: number[];
}

/** The same corners, as they lie in the buffers of the batch. */
function meshOf(name: string, { mesh, corners, indices }: Cut) {
  const scene = mesh.getScene(),
    engine = scene.getEngine(),
    geometry = new Geometry(Geometry.RandomId(), scene);
  for (const kind of mesh.getVerticesDataKinds()) {
    const from = mesh.getVertexBuffer(kind)!,
      data = from.getData();
    if (!data || from.getIsInstanced()) continue;
    const view = Array.isArray(data) ? Float32Array.from(data) : data,
      bytes = ArrayBuffer.isView(view)
        ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
        : new Uint8Array(view),
      stride = from.byteStride,
      own = new Uint8Array(corners.length * stride);
    corners.forEach((corner, n) => {
      const at = from.byteOffset + corner * stride;
      own.set(bytes.subarray(at, at + stride), n * stride);
    });
    geometry.setVerticesBuffer(
      new VertexBuffer(
        engine,
        own,
        kind,
        false,
        true,
        stride,
        false,
        0,
        from.getSize(),
        from.type,
        from.normalized,
        true,
      ),
      corners.length,
    );
  }
  geometry.setIndices(Uint32Array.from(indices), corners.length);
  const part = new Mesh(name, scene);
  geometry.applyToMesh(part);
  part.material = mesh.material;
  part.sideOrientation = mesh.sideOrientation;
  return part;
}

/** The corners of the ranges, in the frame of the cupboard. */
function blockOf({ mesh, ranges }: Source, home: Matrix) {
  const all = wholeIndices(mesh)!,
    corners: number[] = [],
    known = new Map<number, number>(),
    indices: number[] = [];
  for (const { indexStart, indexCount } of ranges)
    for (let i = indexStart; i < indexStart + indexCount; i++) {
      const corner = all[i]!;
      let own = known.get(corner);
      if (own === undefined) {
        known.set(corner, (own = corners.length));
        corners.push(corner);
      }
      indices.push(own);
    }
  const buffer = mesh.getVertexBuffer(VertexBuffer.PositionKind)!,
    data = buffer.getData()!,
    raw = new Float32Array(corners.length * 3),
    positions = new Float32Array(raw.length),
    to = mesh.computeWorldMatrix(true).multiply(home),
    p = new Vector3();
  corners.forEach((corner, n) => {
    VertexBuffer.ForEach(
      data,
      buffer.byteOffset + corner * buffer.byteStride,
      buffer.byteStride,
      3,
      buffer.type,
      3,
      buffer.normalized,
      (value, i) => (raw[n * 3 + i] = value),
    );
    Vector3.TransformCoordinatesFromFloatsToRef(
      raw[n * 3]!,
      raw[n * 3 + 1]!,
      raw[n * 3 + 2]!,
      to,
      p,
    );
    p.toArray(positions, n * 3);
  });
  return { mesh, corners, raw, positions, indices };
}

export function createShipCupboards(
  scene: Scene,
  vessel: TransformNode,
  deck: {
    floor: number;
    doc: ShipPrefabDocumentV1;
    catalog: PrefabComponentCatalog;
  },
  hooks: { loaded?: (meshes: Mesh[]) => void; changed?: () => void } = {},
) {
  const places = [
      ...storagesOf(
        deck.doc,
        deck.catalog,
        (design) => design in CUPBOARDS,
      ).values(),
    ],
    /** In the frame of the ship. */
    poses = places.map(({ matrix }) =>
      matrix.multiply(Matrix.Translation(0, deck.floor, 0)),
    );
  let shown = false,
    finish: { lining: PBRMaterial; lamp: PBRMaterial } | undefined;
  type Open = NonNullable<ReturnType<typeof opened>>;
  const open = new Map<number, Open>();

  const materials = () => {
    if (finish) return finish;
    const lining = new PBRMaterial("cupboard-lining", scene),
      lamp = new PBRMaterial("cupboard-lamp", scene);
    lining.metallic = 0.1;
    lining.roughness = 0.6;
    setPbrLightBudget(lining, GAME_PBR_LIGHT_LIMIT);
    lamp.unlit = true;
    return (finish = { lining, lamp });
  };

  function opened(index: number) {
    const { design, drawnAs } = places[index]!,
      it = CUPBOARDS[design]!,
      sources: Source[] = [];
    for (const mesh of vessel.getChildMeshes(false)) {
      if (!(mesh instanceof Mesh) || !mesh.isEnabled()) continue;
      const ranges = (
        (mesh.metadata?.authoredStudy?.placementRanges ??
          []) as readonly (IndexRange & { object: string })[]
      ).filter(({ object }) => object === drawnAs);
      if (ranges.length && wholeIndices(mesh)) sources.push({ mesh, ranges });
    }
    if (!sources.length) return undefined;
    const place = poses[index]!,
      home = Matrix.Invert(place.multiply(vessel.computeWorldMatrix(true)));
    let blocks = sources.map((source) => blockOf(source, home));
    // Drawn smaller where its place is narrow.
    let wide = 0;
    for (const { positions } of blocks)
      for (let i = 0; i < positions.length; i += 3)
        wide = Math.max(wide, Math.abs(positions[i]!));
    const size = (2 * wide) / it.w;
    if (!(size > 0.5 && size < 1.3)) return undefined;
    if (Math.abs(size - 1) > 0.03) {
      const fit = home.multiply(Matrix.Scaling(1 / size, 1 / size, 1 / size));
      blocks = sources.map((source) => blockOf(source, fit));
    }

    const rest: Cut[] = [],
      doors: Cut[][] = it.hinges.map(() => []);
    let cased = false;
    for (const block of blocks) {
      const { mesh, corners: own, raw, positions, indices } = block,
        cut = (): Cut => ({ mesh, corners: own, indices: [] }),
        stays = cut(),
        swings = it.hinges.map(cut);
      for (const { triangles } of partsOf(raw, indices)) {
        const lo = [Infinity, Infinity, Infinity],
          hi = [-Infinity, -Infinity, -Infinity];
        for (const t of triangles)
          for (let n = 0; n < 3; n++)
            for (let k = 0; k < 3; k++) {
              const v = positions[indices[t + n]! * 3 + k]!;
              lo[k] = Math.min(lo[k]!, v);
              hi[k] = Math.max(hi[k]!, v);
            }
        const deep = it.front - it.back,
          isCase =
            hi[0]! - lo[0]! > it.w * 0.85 &&
            hi[1]! - lo[1]! > it.top * 0.8 &&
            hi[2]! - lo[2]! > deep * 0.8,
          isDoor =
            lo[2]! >= it.front - IN_FRONT &&
            lo[1]! >= it.from - 0.01 &&
            hi[1]! <= it.to + 0.02;
        cased ||= isCase;
        const to =
          isDoor && !isCase
            ? swings[it.hinges.length > 1 && lo[0]! + hi[0]! > 0 ? 1 : 0]!
            : stays;
        for (const t of triangles) {
          const corners = [0, 1, 2].map((n) => indices[t + n]!);
          // The front of the case is where one looks in.
          if (
            isCase &&
            corners.every(
              (c) => Math.abs(positions[c * 3 + 2]! - it.front) < 0.002,
            )
          )
            continue;
          to.indices.push(...corners);
        }
      }
      if (stays.indices.length) rest.push(stays);
      swings.forEach((one, n) => {
        if (one.indices.length) doors[n]!.push(one);
      });
    }
    if (!cased || doors.some((list) => !list.length)) return undefined;

    const root = new TransformNode("open-cupboard", scene),
      meshes: Mesh[] = [],
      undo: (() => void)[] = [];
    root.parent = vessel;
    root.rotationQuaternion = new Quaternion();
    Matrix.Scaling(size, size, size)
      .multiply(place)
      .decompose(root.scaling, root.rotationQuaternion, root.position);
    root.computeWorldMatrix(true);
    const like = sources[0]!.mesh;
    const dress = (part: Mesh, source: Mesh, glows: boolean) => {
      setMeshRole(part, "cargo");
      part.metadata = { ...part.metadata, partId: "open-cupboard" };
      undo.push(litLike(part, source, glows));
      meshes.push(part);
      return part;
    };
    /** Keeps the place it has in the ship, under `parent`. */
    const put = (cut: Cut, parent: TransformNode) => {
      const part = meshOf("open-cupboard", cut);
      part.parent = parent;
      part.rotationQuaternion = new Quaternion();
      cut.mesh
        .computeWorldMatrix(true)
        .multiply(Matrix.Invert(parent.computeWorldMatrix(true)))
        .decompose(part.scaling, part.rotationQuaternion, part.position);
      return dress(part, cut.mesh, true);
    };
    for (const cut of rest) put(cut, root);
    const built = (solid: Solid, parent: TransformNode, lamp = false) => {
      const part = new Mesh("open-cupboard-inside", scene);
      solid.data().applyToMesh(part);
      part.material = materials()[lamp ? "lamp" : "lining"];
      part.parent = parent;
      dress(part, like, false);
      part.sideOrientation = Material.CounterClockWiseSideOrientation;
    };

    // Inside: a lined case, shelves with a lighter edge, and a lamp under the top.
    const x = it.w / 2 - 0.014 - CASE,
      ix = x - LINING,
      back = it.back + CASE,
      z = it.front - 0.006,
      y0 = it.from - 0.012,
      y1 = it.to + 0.005,
      inside = new Solid(),
      lit = new Solid(),
      // Darker to the foot, for the lamp is at the top.
      shade = (y: number) => 1 + (1.6 * (y - y0)) / (y1 - y0);
    const lined = (box: Box) => {
      const [a, from, c, d, to, f] = box,
        steps = 5;
      for (let i = 0; i < steps; i++)
        inside.box(
          [
            a,
            from + ((to - from) * i) / steps,
            c,
            d,
            from + ((to - from) * (i + 1)) / steps,
            f,
          ],
          DARK,
          shade,
        );
    };
    lined([-x, y0, back, -ix, y1, z]);
    lined([ix, y0, back, x, y1, z]);
    lined([-ix, y0, back, ix, y1, back + LINING]);
    inside.box([-x, y0 - 0.02, back, x, y0, z], RIB, shade);
    inside.box([-x, y1, back, x, y1 + 0.02, z], RIB, shade);
    for (const s of [-1, 1])
      for (const at of [back + 0.12, z - 0.1])
        inside.box(
          s < 0
            ? [-ix, y0, at - 0.012, -ix + 0.008, y1, at + 0.012]
            : [ix - 0.008, y0, at - 0.012, ix, y1, at + 0.012],
          RIB,
          shade,
        );
    for (const at of it.shelves) {
      inside.box([-ix, at - 0.018, back, ix, at, z - 0.07], RIB, shade);
      inside.box(
        [-ix, at - 0.024, z - 0.07, ix, at + 0.006, z - 0.058],
        [0.26, 0.3, 0.38],
        shade,
      );
    }
    lit.box([-ix * 0.7, y1 - 0.012, z - 0.05, ix * 0.7, y1, z - 0.025], LAMP);
    built(inside, root);
    built(lit, root, true);

    const leaves = it.hinges.map((hinge, n) => {
      const node = new TransformNode("open-cupboard-door", scene),
        s = it.hinges.length > 1 && n ? 1 : -1;
      node.parent = root;
      node.position.set(hinge, 0, it.front + 0.012);
      node.computeWorldMatrix(true);
      for (const cut of doors[n]!) put(cut, node);
      // The back of the door, with a stiffener and a rail for small things.
      const inner = it.hinges.length > 1 ? 0.012 : Math.abs(hinge) - 0.014,
        across = (from: number, to: number): [number, number] =>
          from < to ? [from, to] : [to, from],
        [a, b] = across(
          s * 0.012 * -1,
          it.hinges.length > 1 ? s * inner - hinge : inner - hinge,
        ),
        door = new Solid(),
        low = it.from + 0.025,
        high = it.to - 0.025;
      door.box([a, low, -0.013, b, high, -0.004], RIB, () => 1.5);
      door.box(
        [a + 0.03, low + 0.04, -0.021, b - 0.03, low + 0.08, -0.013],
        DARK,
      );
      door.box(
        [a + 0.03, high - 0.08, -0.021, b - 0.03, high - 0.04, -0.013],
        DARK,
      );
      built(door, node);
      return {
        mesh: node,
        axis: "y" as const,
        opens: s * OPENS,
        slides: leafSlides(
          scene,
          root.computeWorldMatrix(true),
          [hinge, 0, it.front],
          Math.sign(hinge),
          it.w / it.hinges.length,
        ),
      };
    });
    for (const { mesh, ranges } of sources) hideRanges(mesh, root, ranges);
    const swing = swinging(
      () => root.computeWorldMatrix(true),
      {
        way: "front",
        hollow: {
          min: [-ix + 0.02, it.bay[0], back + LINING],
          max: [ix - 0.02, it.bay[1], it.front],
        },
      },
      leaves,
    );
    hooks.loaded?.(meshes);
    hooks.changed?.();
    return {
      ...swing,
      dispose() {
        for (const back of undo) back();
        for (const { mesh } of sources) hideRanges(mesh, root, []);
        for (const mesh of meshes) mesh.dispose(false, false);
        root.dispose(false, false);
        hooks.changed?.();
      },
    };
  }

  const stopOffering = openings(scene).offer((at) => {
    if (!shown) return undefined;
    const world = vessel.computeWorldMatrix(true);
    let best = -1,
      least = NEAR_M;
    poses.forEach((pose, index) => {
      const { w, front, back, top } = CUPBOARDS[places[index]!.design]!,
        p = Vector3.TransformCoordinates(
          at,
          Matrix.Invert(pose.multiply(world)),
        );
      if (p.y < -0.2 || p.y > top + 0.2) return;
      const away = Math.hypot(
        Math.max(0, Math.abs(p.x) - w / 2),
        Math.max(0, back - p.z, p.z - front),
      );
      if (away < least) [best, least] = [index, away];
    });
    if (best < 0) return undefined;
    let one = open.get(best);
    if (!one) {
      one = opened(best);
      if (one) open.set(best, one);
    }
    return one?.opening;
  });
  const watch = scene.onBeforeRenderObservable.add(() => {
    if (!open.size) return;
    const dt = scene.getEngine().getDeltaTime() / 1000;
    for (const [index, one] of open)
      if (!one.step(dt)) {
        open.delete(index);
        one.dispose();
      }
  });
  const shut = () => {
    for (const one of open.values()) one.dispose();
    open.clear();
  };
  return {
    update(visible: boolean) {
      if (shown && !visible) shut();
      shown = visible;
    },
    dispose() {
      stopOffering();
      scene.onBeforeRenderObservable.remove(watch);
      shut();
      finish?.lining.dispose();
      finish?.lamp.dispose();
    },
  };
}
