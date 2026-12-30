import { BODY_SIZE } from "@sidereal/content/body-size";
import { STAR_KINDS } from "@sidereal/content/stars";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";

const largestStar = Math.max(...STAR_KINDS.map((star) => star.radiusM));
/** Keep the far side of even a giant in view from directly above and at the helm's oblique angle. */
export function outsideRange() {
  return Math.max(
    1600,
    BODY_SIZE.clearM + (BODY_SIZE.sink + 2) * largestStar * BODY_SIZE.star,
  );
}

export function updateBodyRangePlane(camera: Camera | null, plane: Plane) {
  if (!camera || camera.maxZ <= 0) return undefined;
  camera.getViewMatrix();
  camera.getProjectionMatrix();
  Frustum.GetFarPlaneToRef(camera.getTransformationMatrix(), plane);
  return plane;
}

export function updateBodyFrustumPlanes(
  camera: Camera | null,
  planes: Plane[],
): readonly Plane[] | undefined {
  if (!camera || camera.maxZ <= 0) return undefined;
  camera.getViewMatrix();
  camera.getProjectionMatrix();
  const halfZRange = Boolean(camera.getScene()?.getEngine()?.isNDCHalfZRange);
  Frustum.GetPlanesToRef(camera.getTransformationMatrix(), planes, halfZRange);
  return planes;
}

/** Tight sphere-against-6-planes frustum check for hiding off-screen bodies
 * while keeping them retained in memory so panning back has zero rebuild cost. */
export function sphereInFrustum(
  center: Vector3,
  radius: number,
  planes?: readonly Plane[],
) {
  if (!planes) return true;
  for (let i = 0; i < planes.length; i++) {
    if (planes[i].dotCoordinate(center) < -radius) return false;
  }
  return true;
}

/** Conservative envelope includes rings, atmosphere billboards and weather.
 * This is range admission only; ordinary mesh frustum culling stays in place. */
export function bodyWithinRenderRange(
  center: Vector3,
  radius: number,
  projectedRadius: number,
  far?: Plane,
) {
  const envelope = radius * 8;
  return (
    projectedRadius * 8 >= 0.125 &&
    (!far || far.dotCoordinate(center) >= -envelope)
  );
}
export function setBodyRenderEnabled(
  node: TransformNode | undefined,
  enabled: boolean,
) {
  if (node && node.isEnabled(false) !== enabled) node.setEnabled(enabled);
}
