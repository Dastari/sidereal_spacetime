import { createCombatPicker } from "./combat-pick";
import { setMeshRole } from "./mesh-roles";
import { tracePhysicalBeam } from "./equipment/physical-beam";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";

/** Turn the presentation root on the shortest arc. A pointer exactly over
 * the body has no bearing, so keep the previous heading until it clears. */
export function crewCursorYaw(
  current: number,
  target: number | undefined,
  dt: number,
  reducedMotion = false,
) {
  if (target === undefined) return current;
  const delta = Math.atan2(
    Math.sin(target - current),
    Math.cos(target - current),
  );
  return current + delta * (reducedMotion ? 1 : -Math.expm1(-28 * dt));
}

export interface CombatAimOptions {
  /** Active walking floor elevation in the ship's renderer-local coordinates. */
  deckHeight?: number;
  /** Physical shoulder/muzzle position in render-world coordinates. */
  origin?: Vector3;
}

/** Positive ship-frame yaw faces renderer -Z; positive pitch aims upwards.
 * This is presentation intent only, never a hit or actor-transform authority.
 */
export function combatTargetDirection(
  target: Vector3,
  origin: Vector3,
  shipWorld: Matrix,
) {
  if (![...target.asArray(), ...origin.asArray()].every(Number.isFinite))
    return;
  const inverse = Matrix.Invert(shipWorld);
  const delta = Vector3.TransformCoordinates(target, inverse).subtract(
    Vector3.TransformCoordinates(origin, inverse),
  );
  const horizontal = Math.hypot(delta.x, delta.z);
  if (delta.lengthSquared() < 1e-10) return;
  return {
    horizontal,
    angle: Math.atan2(delta.x, -delta.z),
    pitch: Math.atan2(delta.y, horizontal),
    distance: Vector3.Distance(origin, target),
  };
}

/** Shots leave the middle of the body at this height above the deck. */
export const SHOT_HEIGHT_M = 1.3;
/** How far behind a surface the aim point sent to the server lies. */
const BEHIND_M = 0.5;
/** The same behind what the server knows to stop shots: it does stop there, and
 * a shot that grazes a wall reaches the middle of it only much further on. */
const BEHIND_SOLID_M = 2;
/**
 * The aim for the server. It ends a shot at the aim point, and only what is
 * nearer than that counts as struck. On a surface the point therefore goes on a
 * little along the same line, or the shot would stop a hair in front of it.
 */
export function deckAimOf(cursor: {
  angle: number;
  horizontal: number;
  height: number;
  surface: boolean;
  solid?: boolean;
}) {
  const height = Math.max(0, Math.min(4, cursor.height)),
    rise = (height - SHOT_HEIGHT_M) / Math.max(1e-4, cursor.horizontal),
    behind = !cursor.surface
      ? 0
      : Math.min(
          cursor.solid ? BEHIND_SOLID_M : BEHIND_M,
          rise < 0 ? -height / rise : rise > 0 ? (4 - height) / rise : Infinity,
        );
  return {
    aimAngle: cursor.angle,
    aimDistance: cursor.horizontal + behind,
    aimHeight: Math.max(0, Math.min(4, height + rise * behind)),
  };
}

/** The fallback plane follows the actor's actual deck, including ship offsets. */
function deckTarget(ray: Ray, shipWorld: Matrix, deckHeight: number) {
  if (!Number.isFinite(deckHeight)) return;
  const inverse = Matrix.Invert(shipWorld);
  const localOrigin = Vector3.TransformCoordinates(ray.origin, inverse);
  const localDirection = Vector3.TransformNormal(ray.direction, inverse);
  if (Math.abs(localDirection.y) < 1e-6) return;
  const distance = (deckHeight - localOrigin.y) / localDirection.y;
  if (distance < 0) return;
  return ray.origin.add(ray.direction.scale(distance));
}

/** Local aiming and laser feedback, never a damage/hit authority source. */
export function createCombatAim(
  scene: Scene,
  canvas: HTMLCanvasElement,
  ship: TransformNode,
  occluders: AbstractMesh[],
  visibleSurface?: (mesh: AbstractMesh) => boolean,
) {
  let pointer: { x: number; y: number } | undefined;
  const pick = createCombatPicker(scene);
  const blockers = new Set(occluders);
  /** Extra geometry-free clip (prefab ships: the compiled structure the server also tests). */
  let clip:
    | ((
        origin: Vector3,
        direction: Vector3,
        range: number,
      ) => number | undefined)
    | undefined;
  /** Surfaces known without their meshes: a station's walls and furniture, drones. */
  let surfaceAlong:
    ((origin: Vector3, direction: Vector3) => number | undefined) | undefined;
  /** Rails and other glass to look through: meant only where nothing is hit behind it. */
  let clearAlong: typeof surfaceAlong;
  const beam = CreateBox("rifle-laser-beam", { size: 1 }, scene);
  setMeshRole(beam, "effect");
  const dot = CreateSphere(
    "rifle-laser-target",
    { diameter: 0.085, segments: 6 },
    scene,
  );
  setMeshRole(dot, "effect");
  const material = new StandardMaterial("rifle-laser-light", scene);
  material.disableLighting = true;
  material.emissiveColor = new Color3(0.15, 1, 0.35);
  material.diffuseColor = Color3.Black();
  const spot = new StandardMaterial("aim-contact", scene);
  spot.disableLighting = true;
  spot.emissiveColor = new Color3(0.52, 1.7, 0.72);
  spot.diffuseColor = Color3.Black();
  material.alpha = 0.36;
  beam.material = material;
  dot.material = spot;
  for (const mesh of [beam, dot]) {
    mesh.isPickable = false;
    mesh.setEnabled(false);
  }

  function aim(localX: number, localY: number, options: CombatAimOptions = {}) {
    if (!pointer || !scene.activeCamera) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const engine = scene.getEngine();
    // Babylon converts picking coordinates by 1 / hardwareScalingLevel itself.
    // First map the displayed CSS rectangle into that input coordinate space;
    // this also handles renderer resolution scaling and CSS-transformed canvases.
    const scaling = engine.getHardwareScalingLevel();
    const x =
      ((pointer.x - rect.left) / rect.width) *
      engine.getRenderWidth() *
      scaling;
    const y =
      ((pointer.y - rect.top) / rect.height) *
      engine.getRenderHeight() *
      scaling;
    const ray = scene.createPickingRay(
      x,
      y,
      Matrix.Identity(),
      scene.activeCamera,
    );
    const known = surfaceAlong?.(ray.origin, ray.direction);
    const picked =
      blockers.size || visibleSurface
        ? pick(
            ray,
            (mesh) =>
              mesh.isEnabled() &&
              (blockers.has(mesh) || !!visibleSurface?.(mesh)) &&
              mesh.isVisible &&
              mesh.visibility >= 0.995,
            known,
          )
        : undefined;
    const pane =
      known === undefined && !picked
        ? clearAlong?.(ray.origin, ray.direction)
        : undefined;
    const solid =
      pane !== undefined ||
      (known !== undefined &&
        (!picked || known <= Vector3.Distance(ray.origin, picked)));
    const hit = solid
      ? ray.origin.add(ray.direction.scale((pane ?? known)!))
      : picked;
    const shipWorld = ship.computeWorldMatrix(true);
    const deckHeight = options.deckHeight ?? 0;
    const surface = !!hit;
    const target = surface ? hit! : deckTarget(ray, shipWorld, deckHeight);
    if (!target) return;
    const origin =
      options.origin ??
      Vector3.TransformCoordinates(
        new Vector3(localX, deckHeight + SHOT_HEIGHT_M, -localY),
        shipWorld,
      );
    const direction = combatTargetDirection(target, origin, shipWorld);
    if (!direction) return;
    // Do not clamp the target towards the actor: that moves it off the cursor.
    // Weapon range limits the actual physical beam independently below.
    const height =
      Vector3.TransformCoordinates(target, Matrix.Invert(shipWorld)).y -
      deckHeight;
    return { ...direction, target, surface, solid, height };
  }

  return {
    meshes: [beam, dot],
    setClip(next: typeof clip) {
      clip = next;
    },
    /** Distance along the cursor's ray to such a surface. */
    setSurface(next: typeof surfaceAlong) {
      surfaceAlong = next;
    },
    setClear(next: typeof clearAlong) {
      clearAlong = next;
    },
    pointer(x: number, y: number) {
      pointer = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
    },
    aim,
    update(
      active: boolean,
      muzzle: { position: Vector3; direction: Vector3 } | undefined,
      _localX: number,
      _localY: number,
      _dt: number,
      range = 60,
      cursor?: Vector3,
      /** Where the server starts the shot, when it is not at the muzzle. The
       * laser then ends where that shot will, also beside a door or cover that
       * only one of the two lines passes. */
      shotFrom?: Vector3,
    ) {
      let target = cursor;
      if (target && shotFrom) {
        const way = target.subtract(shotFrom),
          length = way.length();
        const stop =
          length > 1e-6
            ? clip?.(shotFrom, way.scaleInPlace(1 / length), length)
            : undefined;
        if (stop !== undefined && stop < length)
          target = shotFrom.add(way.scaleInPlace(stop));
      }
      // The rig can lag or reach a joint limit. Keep the socket origin, never
      // let its orientation steer a shot past the cursor.
      const direction =
        target && muzzle ? target.subtract(muzzle.position) : undefined;
      const reach = direction ? Math.min(range, direction.length()) : range;
      const ray =
        active && muzzle
          ? tracePhysicalBeam(
              scene,
              {
                position: muzzle.position,
                direction: direction ?? muzzle.direction,
              },
              reach,
              blockers,
            )
          : undefined;
      if (!ray) {
        beam.setEnabled(false);
        dot.setEnabled(false);
        return;
      }
      const limit = shotFrom
        ? undefined
        : clip?.(ray.origin, ray.direction, reach);
      const length = Math.min(
        range,
        limit ?? range,
        Vector3.Distance(ray.origin, ray.end),
      );
      beam.setEnabled(length > 0.001);
      // A bright contact only belongs on a surface, never suspended in space.
      dot.setEnabled(length > 0.001 && length < range - 0.0001);
      if (!beam.isEnabled()) return;
      // Closer than the end of the barrel: only the contact shows.
      if (
        shotFrom &&
        target &&
        Vector3.Dot(ray.direction, target.subtract(shotFrom)) <= 0
      )
        beam.setEnabled(false);
      ray.direction.scaleToRef(length, dot.position);
      ray.origin.addToRef(dot.position, dot.position);
      Vector3.CenterToRef(ray.origin, dot.position, beam.position);
      beam.scaling.set(0.014, 0.014, length);
      beam.lookAt(dot.position);
    },
    dispose() {
      beam.dispose();
      dot.dispose();
      material.dispose();
      spot.dispose();
    },
  };
}
