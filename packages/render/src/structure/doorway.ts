import { FromHalfFloat } from "@babylonjs/core/Misc/halfFloat";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import {
  deriveInterior,
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { DOOR_FLOOR_M, type PrefabDoorSpec } from "../prefab-ship/doors";
import { setMeshRole } from "../mesh-roles";
import { staysSolid } from "../see-player";
import type { ShipPart } from "./ship-buffers";

/** Only deck structure has these ranges. Never use an exterior's catalogue
 * rooms, an old visit, furnishings, actors or a second room as a source. */
export const deckParts = new WeakMap<
  AbstractMesh,
  {
    doc: ShipPrefabDocumentV1;
    catalog: PrefabComponentCatalog;
    part: ShipPart;
  }
>();

export interface EntryDeck {
  root: TransformNode;
  door: string;
}

/** Layers are concatenated, with disjoint vertices. Locate a layer's indices
 * without walking the triangles of the whole ship. */
function firstIndex(indices: ShipPart["indices"], vertex: number) {
  let lo = 0,
    hi = indices.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (indices[mid]! < vertex) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface Geometry {
  positions: number[];
  colors: number[];
  indices: number[];
}

function copyRoom(
  target: Geometry,
  mesh: AbstractMesh,
  part: ShipPart,
  room: string,
  spec: PrefabDoorSpec,
) {
  // setCompactColors keeps RGBA half-floats. Decode just the room instead of
  // asking Babylon to expand all of a large ship's floor and wall colours.
  const paint = mesh.getVertexBuffer("color")?.getData();
  if (!(paint instanceof Uint16Array)) return;
  const { spans, positions: p, indices: triangles } = part;
  const { positions, colors, indices } = target;
  const [cx, cy] = spec.center,
    [nx, ny] = spec.normal;
  for (let i = 0; i < spans.length; i++) {
    const { layer, start } = spans[i]!;
    if (layer.zone !== room) continue;
    const end = spans[i + 1]?.start ?? p.length / 3;
    const offset = positions.length / 3 - start;
    const until = firstIndex(triangles, end);
    for (let j = firstIndex(triangles, start); j < until; j++)
      indices.push(offset + triangles[j]!);
    for (let v = start; v < end; v++) {
      const x = p[3 * v]!,
        y = p[3 * v + 1]!,
        z = p[3 * v + 2]!;
      positions.push(x, y, z);
      const distance = (cx - x) * nx + (cy + z) * ny;
      const light =
        (part.weights?.[4 * v + 3] ?? 0.6) *
        Math.max(0.22, 0.76 - distance * 0.12);
      colors.push(
        Math.sqrt(FromHalfFloat(paint[v * 4]!) * light) * 0.78,
        Math.sqrt(FromHalfFloat(paint[v * 4 + 1]!) * light) * 0.87,
        Math.sqrt(FromHalfFloat(paint[v * 4 + 2]!) * light),
        1,
      );
    }
  }
}

function entryRoom(
  deck: TransformNode,
  hull: ShipPrefabDocumentV1,
  spec: PrefabDoorSpec,
) {
  const [cx, cy] = spec.center,
    [nx, ny] = spec.normal;
  if (deck.isDisposed() || Math.abs(nx) + Math.abs(ny) !== 1) return;
  const parts = deck.getChildMeshes().filter((m) => deckParts.has(m));
  const source = parts.length && deckParts.get(parts[0]!);
  if (
    !source ||
    source.doc.id !== hull.id ||
    source.doc.revision !== hull.revision
  )
    return;
  const { doc, catalog } = source;
  const [ox, oy] = prefabOrigin(doc);
  const opening = deriveInterior(doc, 0, catalog).doors.find(
    (d) => d.exterior && d.id === spec.id,
  );
  if (
    !opening ||
    Math.abs((opening.a[0] + opening.b[0]) / 2 - ox - cy) > 1e-5 ||
    Math.abs((opening.a[1] + opening.b[1]) / 2 - oy + cx) > 1e-5
  )
    return;
  const room = doc.rooms.find(
    (r) => r.deck === 0 && opening.rooms.includes(r.id),
  );
  if (!room || room.id.startsWith("unseen-")) return;
  // Project the opposite corners onto the jamb and inward axes. Only a room
  // flush with the doorway may replace its backing.
  const [a, b, c, d] = room.rect;
  const corners = [
    [oy - b - cx, a - ox - cy],
    [oy - d - cx, c - ox - cy],
  ] as const;
  const along = corners.map(([x, y]) => x * ny - y * nx);
  const inward = corners.map(([x, y]) => -x * nx - y * ny);
  if (Math.min(...inward) !== 0 || Math.max(...inward) <= 0) return;
  const target: Geometry = { positions: [], colors: [], indices: [] };
  let floorSeen = false;
  for (const mesh of parts) {
    const piece = deckParts.get(mesh)!;
    if (piece.doc !== doc) continue;
    const count = target.indices.length;
    copyRoom(target, mesh, piece.part, room.id, spec);
    if (piece.part.kind === "floor" && target.indices.length > count)
      floorSeen = true;
  }
  if (!floorSeen) return;
  return {
    ...target,
    left: Math.min(...along),
    right: Math.max(...along),
    depth: Math.max(...inward),
  };
}

/** One opaque draw behind the moving leaves. A recessed reveal by default,
 * or the real floor and inward wall faces of the prepared entry room. The
 * dark shell stops sight at the next door even when its state is withheld. */
export function doorwayMesh(
  parent: TransformNode,
  hull: ShipPrefabDocumentV1,
  spec: PrefabDoorSpec,
  deck?: TransformNode,
) {
  const room = deck && entryRoom(deck, hull, spec);
  const [cx, cy] = spec.center,
    [nx, ny] = spec.normal;
  // Back the jambs by a texel and stay behind the leaves and sill.
  const half = spec.span / 2 - 4 / 16;
  const { positions, colors, indices, left, right, depth } = room ?? {
    positions: [] as number[],
    colors: [] as number[],
    indices: [] as number[],
    left: -half,
    right: half,
    depth: 0.32,
  };
  const floor = DOOR_FLOOR_M - 0.01,
    top = 36 / 16;
  const base = positions.length / 3;
  for (const inside of [0.09, depth]) {
    for (const [u, h] of [
      [left, floor],
      [right, floor],
      [right, top],
      [left, top],
    ] as const) {
      positions.push(cx + ny * u - nx * inside, h, -cy + nx * u + ny * inside);
      const k = inside === depth ? (h === floor ? 0.11 : 0.055) : 0.17;
      colors.push(k * 0.55, k * 0.71, k, 1);
    }
  }
  for (const [a, b, c, d] of [
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ] as const) {
    indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
  }
  const scene = parent.getScene();
  const mesh = new Mesh(`doorway:${spec.id}:${room ? "room" : "inset"}`, scene);
  const data = new VertexData();
  data.positions = positions;
  data.colors = colors;
  data.indices = indices;
  data.applyToMesh(mesh);
  const material = new StandardMaterial(mesh.name, scene);
  material.disableLighting = true;
  material.emissiveColor.set(1, 1, 1);
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.parent = parent;
  setMeshRole(mesh, "equipment");
  staysSolid(mesh);
  mesh.onDisposeObservable.addOnce(() => material.dispose());
  return mesh;
}
