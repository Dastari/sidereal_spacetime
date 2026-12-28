import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { Material } from "@babylonjs/core/Materials/material";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { shadowBankRevision } from "./shadow-transform-refresh";

/** Pictures without a change before the parts are merged, and before they are merged again. */
const CALM = 90;
/** Script time for each picture while they are merged, milliseconds. */
const SLICE_MS = 1.2;
/** So many corners between two pauses. */
const CORNERS = 4096;

interface Part {
  mesh: Mesh;
  geometry: Mesh["geometry"];
  indices: unknown;
  material: Material | null;
}

/** Which sides of its faces throw the shadow. Undefined: it has to be drawn by itself. */
function sidesOf(mesh: Mesh) {
  const { material } = mesh;
  if (
    !material ||
    material.shadowDepthWrapper ||
    material.needAlphaBlendingForMesh(mesh) ||
    material.needAlphaTestingForMesh(mesh)
  )
    return;
  return [
    material.backFaceCulling,
    material.cullBackFaces,
    material.fillMode,
    material._getEffectiveOrientation(mesh),
  ].join();
}

/**
 * The parts of a ship that stand still, merged for the shadow map alone. People move a little in every
 * picture, so the map is drawn again in every picture, and each part of the ship was a draw of its own in it.
 * The merged meshes have the same corners, normals and sides: the shadow is the same. The camera, the glow and
 * the pointer never meet them. The light still fits itself to the parts. A part that changes or disappears
 * brings all of them back at once, and they are merged again later.
 */
export function mergeStillCasters(
  shadow: ShadowGenerator,
  /** All of them stand still in `frame`. */
  sources: readonly Mesh[],
  frame: TransformNode,
  now = () => performance.now(),
) {
  const scene = frame.getScene(),
    map = shadow.getShadowMap();
  if (!map || map.getCustomRenderList) return { dispose() {} };
  let making: Generator<void, void> | undefined,
    parts: Part[] = [],
    merged: Mesh[] = [],
    replaced = new Set<AbstractMesh>(),
    revision = 0,
    calm = 0;
  const shown = (mesh: Mesh) =>
    !mesh.isDisposed() &&
    mesh.isEnabled() &&
    mesh.isVisible &&
    mesh.visibility === 1;
  const eligible = (mesh: Mesh) =>
    shown(mesh) &&
    !mesh.skeleton &&
    !mesh.morphTargetManager &&
    !mesh.hasThinInstances &&
    !mesh.instances.length &&
    !mesh.metadata?.orbitalJoint &&
    mesh.getTotalIndices() > 0 &&
    mesh.isVerticesDataPresent("normal") &&
    !mesh.getVertexBuffer("position")!.isUpdatable();
  const revisionNow = () =>
    sources.reduce((sum, mesh) => sum + shadowBankRevision(mesh), 0);
  const same = () =>
    revision === revisionNow() &&
    parts.every(
      ({ mesh, geometry, indices, material }) =>
        shown(mesh) &&
        mesh.geometry === geometry &&
        mesh.getIndices() === indices &&
        mesh.material === material,
    );
  const drop = () => {
    making?.return();
    making = undefined;
    // Their paint is that of the ship.
    for (const mesh of merged) mesh.dispose(false, false);
    merged = [];
    parts = [];
    replaced = new Set();
    calm = 0;
  };
  function* build(): Generator<void, void> {
    revision = revisionNow();
    const groups = new Map<string, Mesh[]>(),
      toFrame = new Matrix(),
      place = new Matrix(),
      point = new Vector3();
    for (const mesh of sources) {
      const sides = eligible(mesh) ? sidesOf(mesh) : undefined;
      if (sides === undefined) continue;
      // A mirrored part would show its other sides.
      if (
        mesh.computeWorldMatrix().determinant() *
          frame.computeWorldMatrix().determinant() <=
        0
      )
        continue;
      groups.set(sides, [...(groups.get(sides) ?? []), mesh]);
      parts.push({
        mesh,
        geometry: mesh.geometry,
        indices: mesh.getIndices(),
        material: mesh.material,
      });
    }
    yield;
    const made: Mesh[] = [];
    try {
      for (const group of groups.values()) {
        const total = (of: (mesh: Mesh) => number) =>
          group.reduce((sum, mesh) => sum + of(mesh), 0);
        const data = new VertexData(),
          positions = new Float32Array(
            total((mesh) => mesh.getTotalVertices()) * 3,
          ),
          normals = new Float32Array(positions.length),
          indices = new Uint32Array(total((mesh) => mesh.getTotalIndices()));
        let corner = 0,
          index = 0;
        for (const mesh of group) {
          const at = mesh.getVerticesData("position")!,
            to = mesh.getVerticesData("normal")!,
            order = mesh.getIndices()!,
            count = mesh.getTotalVertices();
          for (let i = 0; i < order.length; i++)
            indices[index++] = order[i]! + corner;
          for (let done = 0; done < count; done += CORNERS) {
            // The ship may have moved since the last pause.
            frame.computeWorldMatrix().invertToRef(toFrame);
            mesh.computeWorldMatrix().multiplyToRef(toFrame, place);
            for (let i = done; i < Math.min(count, done + CORNERS); i++) {
              Vector3.TransformCoordinatesFromFloatsToRef(
                at[i * 3]!,
                at[i * 3 + 1]!,
                at[i * 3 + 2]!,
                place,
                point,
              );
              point.toArray(positions, (corner + i) * 3);
              Vector3.TransformNormalFromFloatsToRef(
                to[i * 3]!,
                to[i * 3 + 1]!,
                to[i * 3 + 2]!,
                place,
                point,
              );
              point.normalize().toArray(normals, (corner + i) * 3);
            }
            yield;
          }
          corner += count;
        }
        const mesh = new Mesh("ship-shadow-casters", scene);
        made.push(mesh);
        // Kept out of every list of the scene: only the shadow map draws it.
        scene.removeMesh(mesh);
        mesh.isPickable = false;
        mesh.layerMask = 0;
        mesh.doNotSyncBoundingInfo = true;
        data.positions = positions;
        data.normals = normals;
        data.indices = indices;
        data.applyToMesh(mesh);
        mesh.material = group[0]!.material;
        mesh.sideOrientation = group[0]!.sideOrientation;
        yield;
      }
      merged = made.splice(0);
      replaced = new Set(parts.map(({ mesh }) => mesh));
    } finally {
      for (const mesh of made) mesh.dispose(false, false);
    }
  }
  const step = scene.onBeforeRenderObservable.add(() => {
    if (merged.length || !scene.shadowsEnabled) return;
    if (!frame.isEnabled() || calm++ < CALM) return;
    making ??= build();
    const until = now() + SLICE_MS;
    do {
      if (!making.next().done) continue;
      making = undefined;
      if (!parts.length || !same()) drop();
      break;
    } while (now() < until);
  });
  const list = (
    _: number,
    all: readonly (AbstractMesh | undefined)[] | null,
    count: number,
  ) => {
    if (!merged.length || !all) return null;
    if (!same()) {
      drop();
      return null;
    }
    const out: AbstractMesh[] = [];
    for (let i = 0; i < count; i++) {
      const mesh = all[i];
      if (mesh && !replaced.has(mesh)) out.push(mesh);
    }
    for (const mesh of merged) {
      mesh.freezeWorldMatrix(frame.computeWorldMatrix());
      out.push(mesh);
    }
    return out;
  };
  map.getCustomRenderList = list as unknown as NonNullable<
    typeof map.getCustomRenderList
  >;
  return {
    dispose() {
      scene.onBeforeRenderObservable.remove(step);
      if (map.getCustomRenderList === (list as unknown))
        map.getCustomRenderList = null;
      drop();
    },
  };
}
