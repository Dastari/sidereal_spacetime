import type { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { litLike } from "../lit-like";
import {
  MOLDED_FINISH_KEY,
  moldedLightRig,
  SURFACE_FINISHES,
} from "../molded-plastic";
import { hasShipFinishes } from "./ship-finishes";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { compactExteriorSteps } from "./compact-exterior";
import { SHIP_PIECE } from "./cut-piece";
import { formationLightsSteps } from "./formation-lights";
import { inHelmBatch } from "./helm-detail-batches";
import { shipBatchesEnabled } from "./ship-palette";

/** Points across, below which the outside of the own ship is one mesh; twice, for coming and going. */
const SMALL = [152, 176] as const;
/** Script time for each picture while the mesh is made, milliseconds. */
const SLICE_MS = 1.2;
/** So many parts are compared in each picture: all of them within about ten pictures. */
const LOOKS = 12;
/** Pictures without a change before a changed ship is merged again. */
const CALM = 90;
/** Pictures that the merged hull of `helmDetail` gets to come first. */
const PATIENCE = 240;

/** What a part looked like when it was merged. */
interface Part {
  mesh: Mesh;
  mask: number;
  material: Mesh["material"];
  geometry: Mesh["geometry"];
  indices: unknown;
  position: Buffer | null | undefined;
  colour: Buffer | null | undefined;
  tint: Color3;
}
const lookOf = (mesh: Mesh): Part => ({
  mesh,
  mask: mesh.layerMask,
  material: mesh.material,
  geometry: mesh.geometry,
  indices: mesh.getIndices(),
  position: bufferOf(mesh, "position"),
  colour: bufferOf(mesh, "color"),
  tint: tintOf(mesh)?.clone() ?? Color3.White(),
});
const bufferOf = (mesh: Mesh, kind: string) =>
  mesh.getVertexBuffer(kind)?._buffer;
const tintOf = (mesh: Mesh) =>
  (mesh.material as Partial<PBRMaterial> | null)?.albedoColor;

/** The merged paint names the finish of each part. A part with values of its own keeps its own paint, and so
 * does one with a picture on it, like the shutters of a dark ship: of that only the white under it was merged. */
const finishKnown = (paint: PBRMaterial) => {
  if (paint.albedoTexture || paint.clipPlane) return false;
  const finish =
    SURFACE_FINISHES[
      paint.metadata?.[MOLDED_FINISH_KEY] as keyof typeof SURFACE_FINISHES
    ];
  return (
    !finish ||
    hasShipFinishes(paint) ||
    (paint.metallic === finish.metallic && paint.roughness === finish.roughness)
  );
};

/**
 * The outside of the own ship while it is small in the picture: the same surfaces in the same paint, in one
 * or two meshes, and its lamps in another, which follows the light of each engine. What turns, glass, marks and
 * flames stay as they are. Any change of a
 * part (a lost gun, a hole, new paint) brings the ship itself back at once, and it is merged again later.
 * Its parts keep their place in the glow, the shadows and under the pointer: only the camera passes them by.
 */
export function farOutside(
  root: TransformNode,
  detail:
    | { readonly active: boolean; readonly sources: ReadonlySet<Mesh> }
    | undefined,
  now = () => performance.now(),
) {
  const scene = root.getScene();
  if (!shipBatchesEnabled(scene)) return;
  let making: Generator<void, void> | undefined,
    /** The parts that are being merged. */
    merging: readonly Mesh[] = [],
    made: Mesh[] = [],
    parts: Part[] = [],
    /** Batches of the same parts for the middle distance. */
    batches: { mesh: Mesh; mask: number }[] = [],
    active = false,
    engines = false,
    middle = false,
    calm = CALM,
    waited = 0,
    extent = 0,
    next = 0,
    disposed = false;

  /** Takes the merged meshes out of the lists of the lights again. */
  const unlight: (() => void)[] = [];
  const eligible = (mesh: unknown): mesh is Mesh =>
    mesh instanceof Mesh &&
    !mesh.isDisposed() &&
    mesh.name !== SHIP_PIECE &&
    // Without paint there is nothing to merge, and nothing to ask for its finish.
    !!mesh.material &&
    mesh.isVisible &&
    mesh.visibility === 1 &&
    mesh.getTotalIndices() > 0 &&
    !mesh.hasThinInstances &&
    !mesh.instances?.length &&
    !mesh.skeleton &&
    !mesh.metadata?.orbitalJoint &&
    !mesh.metadata?.gunLamp &&
    !mesh.metadata?.drivePalette &&
    !mesh.metadata?.ionExhaust &&
    !mesh.metadata?.helmBatch &&
    !mesh.metadata?.helmDetail &&
    // Its corners move: a landing gear.
    !bufferOf(mesh, "position")?.isUpdatable() &&
    // The lamps of an engine may be in a batch of their own already.
    (mesh.layerMask !== 0 ||
      inHelmBatch(mesh) ||
      !!mesh.metadata?.driveSource) &&
    (mesh.isEnabled() ||
      (!!detail?.sources.has(mesh) && !!mesh.parent?.isEnabled()));
  const drop = () => {
    show(false);
    for (const back of unlight.splice(0)) back();
    for (const mesh of made) {
      const { material } = mesh;
      mesh.dispose();
      // Its panel lines are the picture of the ship itself: that stays.
      material?.dispose(false, false);
    }
    made = [];
    parts = [];
    making?.return();
    making = undefined;
    merging = [];
  };
  /** Whoever else showed a part since then keeps the last word. */
  const mask = (it: { mesh: Mesh; mask: number }, far: boolean) => {
    if (far) it.mask = it.mesh.layerMask;
    if (far || it.mesh.layerMask === 0) it.mesh.layerMask = far ? 0 : it.mask;
  };
  function show(far: boolean) {
    if (active === far) return;
    active = far;
    middle = !!detail?.active;
    if (far)
      batches = root
        .getChildMeshes()
        .filter(
          (m): m is Mesh =>
            m instanceof Mesh &&
            // The guns keep turning in theirs.
            ((m.metadata?.helmBatch && !m.alwaysSelectAsActiveMesh) ||
              !!m.metadata?.helmDetail ||
              (engines && !!m.metadata?.drivePalette)),
        )
        .map((mesh) => ({ mesh, mask: 0 }));
    for (const it of [...parts, ...batches])
      if (!it.mesh.isDisposed()) mask(it, far);
    if (!far) batches = [];
    for (const mesh of made) mesh.setEnabled(far);
  }
  function* build(): Generator<void, void> {
    const sources = root.getChildMeshes().filter(eligible);
    if (sources.length < 8) return;
    merging = sources;
    // As they are now: a part that changes meanwhile is found right after.
    const looks = new Map(sources.map((mesh) => [mesh, lookOf(mesh)]));
    // The model of a Wayfarer is kept out of one light that its doors are in: one mesh for each way of being lit.
    const groups = new Map<string, Mesh[]>(),
      merged: { mesh: Mesh; replaced: ReadonlySet<Mesh> }[] = [];
    for (const mesh of sources) {
      const paint = mesh.material as PBRMaterial;
      if (mesh.metadata?.driveSource || !finishKnown(paint)) continue;
      const key = [
        mesh.receiveShadows,
        paint.twoSidedLighting,
        paint.backFaceCulling,
        ...mesh.lightSources.map((l) => l.uniqueId),
      ].join();
      groups.set(key, [...(groups.get(key) ?? []), mesh]);
    }
    for (const group of groups.values()) {
      const paint = yield* compactExteriorSteps(group, false, root);
      if (!paint) continue;
      made.push(paint.mesh);
      merged.push(paint);
      yield;
    }
    const lamps = yield* formationLightsSteps(
      sources.filter((m) => !merged.some(({ replaced }) => replaced.has(m))),
      false,
      root,
    );
    if (lamps) {
      made.push(lamps.mesh);
      merged.push(lamps);
    }
    // Their batches rest only when every one of their lamps is in the new mesh.
    engines = sources.every(
      (m) => !m.metadata?.driveSource || lamps?.replaced.has(m),
    );
    yield;
    for (const { mesh, replaced } of merged) {
      const [like] = replaced,
        { sideOrientation } = mesh;
      unlight.push(litLike(mesh, like!));
      Object.assign(mesh, { sideOrientation });
      mesh.layerMask =
        [...replaced].map((m) => looks.get(m)!.mask).find(Boolean) ??
        0x0fffffff;
      mesh.receiveShadows = like!.receiveShadows;
      mesh.parent = root;
      mesh.metadata = {
        role: mesh === lamps?.mesh ? "equipment" : "hull",
        farOutside: true,
      };
      mesh.setEnabled(false);
      mesh.isVisible = true;
    }
    moldedLightRig(scene).include(made);
    enqueueWebGPUPipelinePrewarm(scene, made, "ship-bank");
    // Last: from here on it can be shown.
    parts = merged.flatMap(({ replaced }) =>
      [...replaced].map((mesh) => looks.get(mesh)!),
    );
  }
  /** Whether the next few parts still look as they did. */
  function same() {
    for (let i = 0; i < Math.min(LOOKS, parts.length); i++) {
      const { mesh, ...was } = parts[(next = (next + 1) % parts.length)]!;
      if (
        mesh.isDisposed() ||
        !mesh.isVisible ||
        mesh.visibility !== 1 ||
        (active && mesh.layerMask !== 0) ||
        !(
          mesh.isEnabled(false) ||
          (detail?.active && detail.sources.has(mesh))
        ) ||
        mesh.material !== was.material ||
        mesh.geometry !== was.geometry ||
        mesh.getIndices() !== was.indices ||
        bufferOf(mesh, "position") !== was.position ||
        bufferOf(mesh, "color") !== was.colour ||
        !(tintOf(mesh)?.equals(was.tint) ?? true)
      )
        return false;
    }
    return true;
  }
  const across = () => {
    let far = 0;
    const middle = root.getAbsolutePosition();
    for (const mesh of root.getChildMeshes(false, (m) => m.isEnabled())) {
      mesh.computeWorldMatrix(true);
      const { centerWorld, radiusWorld } =
        mesh.getBoundingInfo().boundingSphere;
      if (mesh.getTotalVertices())
        far = Math.max(
          far,
          Math.hypot(centerWorld.x - middle.x, centerWorld.z - middle.z) +
            radiusWorld,
        );
    }
    return 2 * far;
  };
  return {
    get active() {
      return active;
    },
    /** True when the ship is drawn in another way from now on. */
    update(pixelsPerMetre: number): boolean {
      if (disposed) return false;
      // The hull of the middle distance came or went meanwhile: hide what is there now.
      if (active && middle !== !!detail?.active) {
        show(false);
        show(true);
      }
      // Asked only when even a small ship could be small enough.
      if (pixelsPerMetre > 12) {
        const was = active;
        show(false);
        return was;
      }
      extent ||= across();
      const small = pixelsPerMetre * extent < SMALL[active ? 1 : 0];
      if (parts.length && !same()) {
        const was = active;
        drop();
        calm = 0;
        return was;
      }
      // A part that is thrown away meanwhile has no corners or paint left to read.
      if (making && merging.some((m) => m.isDisposed() || !m.material)) {
        drop();
        calm = 0;
        return false;
      }
      calm++;
      if (small && !parts.length && calm > CALM) {
        // The parts are merged as they are once the middle distance has settled.
        if (detail && !detail.active && waited++ < PATIENCE) return false;
        making ??= build();
        const until = now() + SLICE_MS;
        do {
          if (!making.next().done) continue;
          making = undefined;
          merging = [];
          // Nothing to merge on this ship: do not try in every picture.
          if (!parts.length) calm = -3600;
          break;
        } while (now() < until);
        return false;
      }
      if (small === active) return false;
      if (small && (!parts.length || !made.every((m) => m.isReady(true))))
        return false;
      show(small);
      return true;
    },
    dispose() {
      disposed = true;
      drop();
    },
  };
}
