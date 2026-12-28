import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** All colours of the joined drawing live on the same rig with identity
 * local transforms. Keep a separate box for the tighter silhouette. */
export class JoinedBounds extends BoundingInfo {
  private readonly previous = this.boundingBox.getWorldMatrix().clone();
  override update(world: Matrix) {
    // Babylon writes new values into the same matrix, even within one frame.
    if (!this.isLocked && !this.previous.equals(world))
      super.update(this.previous.copyFrom(world));
  }
}

type Group = { pass?: object; first: number };
const groups = new WeakMap<AbstractMesh, Group>();

/** These are only candidates. An outfit may change geometry, move relative
 * to the body or leave the shadow list entirely before the next fit. */
export function groupCrewBounds(meshes: AbstractMesh[], model: TransformNode) {
  const matches = new Map<string, Mesh>();
  for (const mesh of meshes) {
    if (!(mesh instanceof Mesh)) continue;
    // glTF puts a geometry-free Mesh above each imported outfit. Keep the
    // transform and its point in the light fit, but no camera can draw it.
    if (mesh.parent === model && mesh.name === "__root__" && !mesh.geometry)
      mesh.layerMask = 0;
    groups.delete(mesh);
    const box = localBox(mesh);
    if (!box) continue;
    const key = [
      box.minimum.x,
      box.minimum.y,
      box.minimum.z,
      box.maximum.x,
      box.maximum.y,
      box.maximum.z,
    ].join();
    const peer = matches.get(key);
    if (peer) {
      const group = groups.get(peer) ?? { first: 0 };
      groups.set(peer, group);
      groups.set(mesh, group);
    } else matches.set(key, mesh);
  }
}

// Babylon 9.40: getBoundingInfo() eagerly transforms all eight corners.
// Read the local endpoints before that happens. A custom path or missing
// box always goes through the ordinary light fit.
function localBox(mesh: Mesh) {
  if (
    mesh.getBoundingInfo !== Mesh.prototype.getBoundingInfo ||
    mesh._masterMesh ||
    mesh.doNotSyncBoundingInfo
  )
    return;
  const info = (mesh as unknown as { _boundingInfo?: BoundingInfo })
    ._boundingInfo;
  return info && !info.isLocked ? info.boundingBox : undefined;
}

/** Only the min/max projection needs a set of distinct boxes. The map
 * itself still draws its original casters, in order, with all their parts. */
export class CrewSun extends DirectionalLight {
  private readonly fit: AbstractMesh[] = [];
  protected override _setDefaultAutoExtendShadowProjectionMatrix(
    matrix: Matrix,
    view: Matrix,
    casters: AbstractMesh[],
  ) {
    const pass = {},
      fit = this.fit;
    fit.length = 0;
    for (const mesh of casters) {
      const group = groups.get(mesh);
      if (group) {
        const first = fit[group.first];
        if (group.pass !== pass) {
          group.pass = pass;
          group.first = fit.length;
        } else if (
          first &&
          first.worldMatrixFromCache.equals(mesh.worldMatrixFromCache)
        ) {
          const a = localBox(first as Mesh),
            b = localBox(mesh as Mesh);
          if (
            a &&
            b &&
            a.minimum.equals(b.minimum) &&
            a.maximum.equals(b.maximum)
          )
            continue;
        }
      }
      fit.push(mesh);
    }
    super._setDefaultAutoExtendShadowProjectionMatrix(matrix, view, fit);
    fit.length = 0;
  }
}
