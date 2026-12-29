/**
 * The outline of a thing as far as it shows in the picture (#916). A few points
 * of it are looked at from the camera, two in each frame: what stands in front of
 * one of them covers the line there, and a thing without one that shows has none.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createSight } from "./in-sight";
import { createObjectOutline, OUTLINE_SLACK_M } from "./object-outline";

const POINTS = 14,
  EACH_FRAME = 2;

interface Watched {
  mesh: Mesh;
  /** Its own place, or a share of its box for a body that moves in itself. */
  own?: Vector3;
  up?: number;
  shows: boolean;
  before?: AbstractMesh;
}
function pointsOf(meshes: readonly Mesh[]): Watched[] {
  const each = Math.max(1, Math.round(POINTS / meshes.length)),
    step = Math.max(1, Math.floor((meshes.length * each) / POINTS));
  return meshes
    .flatMap((mesh): Watched[] => {
      if (mesh.skeleton)
        return [0.15, 0.5, 0.85].map((up) => ({ mesh, up, shows: true }));
      const p = mesh.getVerticesData("position"),
        indices = mesh.getIndices();
      if (!p || !indices?.length) return [];
      return Array.from({ length: each }, (_, i) => {
        const corner =
          indices[Math.floor(((i + 0.5) / each) * indices.length)]! * 3;
        return {
          mesh,
          own: Vector3.FromArray(p, corner),
          shows: true,
        };
      });
    })
    .filter((_, i) => i % step === 0);
}

export function createSeenOutline(scene: Scene) {
  const outline = createObjectOutline(scene),
    sight = createSight(scene),
    way = Vector3.Zero(),
    at = Vector3.Zero(),
    eye = Vector3.Zero();
  /** By the list of its meshes. */
  let watched = new Map<readonly Mesh[], { points: Watched[]; next: number }>();
  function look(point: Watched) {
    const { mesh, own, up } = point,
      camera = scene.activeCamera;
    if (!camera || mesh.isDisposed()) return;
    if (own)
      Vector3.TransformCoordinatesToRef(own, mesh.computeWorldMatrix(true), at);
    else {
      const { minimumWorld, maximumWorld } = mesh.getBoundingInfo().boundingBox;
      minimumWorld.addToRef(maximumWorld, at).scaleInPlace(0.5);
      at.y = minimumWorld.y + (maximumWorld.y - minimumWorld.y) * up!;
    }
    eye.copyFrom(camera.globalPosition);
    at.subtractToRef(eye, way);
    const far = way.length();
    way.scaleInPlace(1 / far);
    const { mesh: before } = sight(
      eye,
      way,
      Math.max(0.01, far - OUTLINE_SLACK_M),
    );
    point.shows = !before;
    point.before = before;
  }
  const drawn = () => {
    const seen = [...watched].filter(
        ([, { points, next }]) =>
          !points.length ||
          (next >= points.length && points.some(({ shows }) => shows)),
      ),
      before = new Set(
        seen.flatMap(([, { points }]) =>
          points.flatMap(({ before }) =>
            before &&
            !(before instanceof InstancedMesh) &&
            !(before as Mesh).hasThinInstances
              ? [before]
              : [],
          ),
        ),
      );
    outline.select(
      seen.flatMap(([meshes]) => meshes),
      [...before],
    );
  };
  return {
    preview: outline.preview,
    /** The meshes of each thing; the same list while a thing stays the same. */
    select(things: readonly (readonly Mesh[])[], paced = false) {
      const next = new Map<
        readonly Mesh[],
        { points: Watched[]; next: number }
      >();
      for (const meshes of things) {
        if (!meshes.length) continue;
        let known = watched.get(meshes);
        if (!known) {
          known = { points: pointsOf(meshes), next: 0 };
          // A large machine can touch several cold triangle indexes. Use the
          // normal two rays per frame, withholding the line until every point
          // has been checked. An incomplete sample is not a hidden object.
          if (paced)
            known.next = -1; // Leave the opening frame to the window.
          else {
            known.points.forEach(look);
            known.next = known.points.length;
          }
        }
        next.set(meshes, known);
      }
      watched = next;
      drawn();
    },
    /** Once a frame. */
    update() {
      if (!watched.size) return;
      let changed = false;
      for (const state of watched.values()) {
        if (state.next < 0) {
          state.next = 0;
          continue;
        }
        for (let i = 0; i < Math.min(EACH_FRAME, state.points.length); i++) {
          const point = state.points[state.next++ % state.points.length]!,
            was = point.before;
          look(point);
          changed ||=
            state.next === state.points.length ||
            (state.next > state.points.length && was !== point.before);
        }
      }
      if (changed) drawn();
    },
    /** Nothing of it shows. */
    hidden(meshes: readonly Mesh[]) {
      const state = watched.get(meshes);
      return (
        !!state?.points.length &&
        state.next >= state.points.length &&
        !state.points.some(({ shows }) => shows)
      );
    },
    dispose() {
      watched.clear();
      outline.dispose();
    },
  };
}
