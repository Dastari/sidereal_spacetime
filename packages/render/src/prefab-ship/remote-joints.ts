import { sharedByModels } from "../appear-fade";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { jointVertices } from "./helm-detail-batches";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { articulateParts } from "../orbital-parts";
import { playback } from "../orbital-motion";
import { moldedLightRig } from "../molded-plastic";
import { withTriangles } from "./borrowed-corners";

/** Conservative local-space bounds covering the full rotation sweep (plus recoil margin)
 * of every articulated joint around its pivot, so piecewise vertex uploads never need per-frame
 * `extractMinAndMax` and frustum culling never clips a turned turret or scanner. */
function jointSweepBounds(sources: readonly Mesh[]): BoundingInfo | undefined {
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  const MARGIN_M = 0.5;
  for (const source of sources) {
    const p = source.getVerticesData("position");
    if (!p?.length) continue;
    const pivot = source.getPivotPoint(),
      cx = pivot.x,
      cy = pivot.y,
      cz = pivot.z;
    let maxR2 = 0;
    for (let i = 0; i < p.length; i += 3) {
      const dx = p[i]! - cx,
        dy = p[i + 1]! - cy,
        dz = p[i + 2]! - cz,
        r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > maxR2) maxR2 = r2;
    }
    const maxR = Math.sqrt(maxR2);
    const r = maxR + Math.max(MARGIN_M, maxR * 0.5);
    if (cx - r < minX) minX = cx - r;
    if (cy - r < minY) minY = cy - r;
    if (cz - r < minZ) minZ = cz - r;
    if (cx + r > maxX) maxX = cx + r;
    if (cy + r > maxY) maxY = cy + r;
    if (cz + r > maxZ) maxZ = cz + r;
  }
  if (!Number.isFinite(minX)) return undefined;
  return new BoundingInfo(
    new Vector3(minX, minY, minZ),
    new Vector3(maxX, maxY, maxZ),
  );
}

export interface RemoteJoints<T> {
  stationary: T[];
  joints: { parts: T[]; source: Mesh | undefined }[];
  shared: Mesh | undefined;
  sharedOf(wanted: (joint: number) => boolean): Mesh | undefined;
  updateShared(dt: number, needsMesh?: boolean, reach?: number): void;
}

/** A published mount may have several independent pivots (e.g. yaw and
 * recoil) with multiple paint and lamp finishes each. Never include those
 * triangles in the static relief, even when a joint is stationary. */
export function* splitRemoteJoints<T extends { mesh: Mesh }>(
  parts: T[],
  merge: (meshes: Mesh[]) => Generator<void, Mesh | undefined>,
): Generator<void, RemoteJoints<T>> {
  const stationary: T[] = [];
  const groups = new Map<string, T[]>();
  for (const part of parts) {
    const meta = part.mesh.metadata;
    const placement = meta?.authoredStudy?.placementRanges?.[0]?.object;
    if (!meta?.orbitalJoint || !placement || !meta.orbitalFrame) {
      stationary.push(part);
      continue;
    }
    const key = JSON.stringify([placement, meta.orbitalJoint]);
    const group = groups.get(key) ?? [];
    group.push(part);
    groups.set(key, group);
  }
  const joints: RemoteJoints<T>["joints"] = [];
  for (const parts of groups.values()) {
    const source = yield* merge(parts.map((p) => p.mesh));
    joints.push({ parts, source });
  }
  // Idle contacts share a single animated draw, including a single vertex
  // upload per family. A firing contact switches to the independent pivots.
  const rigid = joints.flatMap((j) => (j.source ? [j.source] : []));
  const shared =
    rigid.length > 1 && rigid.length === joints.length
      ? yield* merge(joints.flatMap((j) => j.parts.map((p) => p.mesh)))
      : undefined;
  const advance = shared
    ? articulateParts(rigid, { ...playback(), mountHeadings: new Map() })
    : undefined;
  const write = shared ? jointVertices(shared, rigid, true, true) : undefined;
  // Compute conservative static sweep bounds once AFTER jointVertices initializes
  // the dynamic position buffer (setVerticesData resets bounding info), so piecewise
  // dynamic uploads skip per-frame extractMinAndMax without clipping turned joints (#3265).
  const sweepBounds = shared ? jointSweepBounds(rigid) : undefined;
  if (shared && sweepBounds) {
    shared.setBoundingInfo(
      new BoundingInfo(
        sweepBounds.minimum.clone(),
        sweepBounds.maximum.clone(),
      ),
    );
  }
  /** Where the triangles of each joint begin and end in the shared mesh. */
  let end = 0;
  const spans = joints.map(({ parts }) => {
    const start = end;
    for (const { mesh } of parts) end += mesh.getTotalIndices();
    return [start, end] as const;
  });
  /** The shared mesh with these joints alone. It moves with it. */
  function sharedOf(wanted: (joint: number) => boolean) {
    if (!shared) return;
    const all = shared.getIndices()!,
      indices = Uint32Array.from(
        spans.flatMap(([from, to], i) =>
          wanted(i) ? Array.from(all.slice(from, to)) : [],
        ),
      ),
      mesh = withTriangles(shared, shared.name + ":rest", indices);
    if (sweepBounds) {
      mesh.setBoundingInfo(
        new BoundingInfo(
          sweepBounds.minimum.clone(),
          sweepBounds.maximum.clone(),
        ),
      );
    }
    moldedLightRig(mesh.getScene()).include([mesh]);
    return mesh;
  }
  let frame = -1;
  let writtenFrame = -1;
  let writtenReach = Infinity;
  function updateShared(dt: number, needsMesh = true, reach = 0) {
    if (!shared || !advance || !write) return;
    const now = shared.getScene().getFrameId();
    if (frame !== now) {
      frame = now;
      advance(dt);
      writtenFrame = -1;
      writtenReach = Infinity;
    }
    if (!needsMesh) return;
    if (writtenFrame === now && reach >= writtenReach) return;
    writtenFrame = now;
    writtenReach = reach;
    write(reach);
  }
  return { stationary, joints, shared, sharedOf, updateShared };
}

/** Each contact owns its own animation clock and bearings. The rigid mesh
 * also parents the native finishes up close so their pose survives zoom. */
export function remoteJointMotion<T extends { mesh: Mesh }>(
  full: TransformNode,
  id: string,
  instantiate: (parts: T[], parent: TransformNode, id: string) => void,
) {
  const scene = full.getScene();
  const headings = new Map<string, number>();
  const controls = { ...playback(), mountHeadings: headings };
  let drive: ReturnType<typeof articulateParts>;
  let node: TransformNode | undefined;
  const carriers: {
    mesh: InstancedMesh;
    source: Mesh;
    parts: T[];
    mount: string;
    detail?: TransformNode;
  }[] = [];
  let idle: InstancedMesh | undefined;
  let bank: RemoteJoints<T> | undefined;
  let missing = new Set<string>();
  /** What has turned on its own once. The rest has the pose of every idle ship and is drawn together. */
  const turned = new Set<string>();
  let rest: Mesh | undefined;
  const dropRest = () => {
    rest?.dispose();
    rest = undefined;
  };
  full.onDisposeObservable.addOnce(dropRest);
  let individual = false;
  let previous: boolean | undefined;
  let dead = false,
    posed = false;
  const update = (dt: number, tick = true, reach = 0) => {
    if (!bank) return;
    const usesShared = !!(
      idle?.isEnabled(false) ||
      (node?.isEnabled(false) && rest)
    );
    if (tick && bank.shared && !dead) bank.updateShared(dt, usesShared, reach);
    if (!node?.isEnabled()) return;
    if (dead && posed) return;
    posed = true;
    if (individual || !bank.shared) drive?.(dt);
    if (!bank.shared) return;
    // Switching one turret to an independent bearing must not reset the
    // spin phase of every unrelated scanner, rotor and fan on the hull.
    for (const { mesh, source, mount } of carriers) {
      if (headings.has(mount) || controls.activeMounts?.has(mount)) continue;
      mesh.position.copyFrom(source.position);
      mesh.rotationQuaternion!.copyFrom(source.rotationQuaternion!);
    }
  };
  return {
    /** On a wreck nothing turns any more: each part stays as it stands. */
    stop(on: boolean) {
      if (on === dead) return;
      dead = on;
      // On a wreck each one leans its own way.
      previous = undefined;
    },
    lost(ids: readonly string[]) {
      missing = new Set(ids.map((id) => "mount:" + id));
      previous = undefined;
    },
    show(split: RemoteJoints<T>, parent: TransformNode, close: boolean) {
      const { joints, shared } = split;
      if (!joints.length) return;
      bank = split;
      if (!missing.size && !individual && !close && shared) {
        if (!idle) {
          idle = shared.createInstance("remote-ship-" + id + "--moving");
          idle.metadata = {
            role: "remote",
            remoteShipId: id,
            remoteJoints: true,
          };
          idle.isVisible = true;
          idle.isPickable = false;
          sharedByModels(idle);
        }
        if (idle.parent !== parent) idle.parent = parent;
        if (!idle.isEnabled(false)) idle.setEnabled(true);
        if (node?.isEnabled(false)) node.setEnabled(false);
        return;
      }
      if (idle?.isEnabled(false)) idle.setEnabled(false);
      if (!node) {
        node = new TransformNode(full.name + ":joints", scene);
        posed = false;
        sharedByModels(node);
        for (const { source, parts } of joints) {
          if (!source) {
            // Unsupported materials stay native, with their original bounds.
            instantiate(parts, node, id);
            continue;
          }
          const mesh = source.createInstance(
            "remote-ship-" + id + "--" + source.name,
          );
          mesh.metadata = { ...source.metadata, remoteShipId: id };
          mesh.parent = node;
          mesh.isPickable = false;
          mesh.position.setAll(0);
          const mount =
            source.metadata.authoredStudy.placementRanges[0].object.replace(
              /^propulsion:/,
              "mount:",
            );
          carriers.push({ mesh, source, parts, mount });
        }
        drive = articulateParts(node.getChildMeshes(), controls);
      }
      if (node.parent !== parent) node.parent = parent;
      if (!node.isEnabled(false)) node.setEnabled(true);
      if (previous === close) return;
      previous = close;
      dropRest();
      const rests = ({ mount }: (typeof carriers)[number]) =>
        !turned.has(mount) && !missing.has(mount);
      // With joints that could not be merged there is no shared mesh, and the lists have the same order.
      const together =
        !close && !dead && !!shared && carriers.filter(rests).length > 1;
      if (together) {
        rest = split.sharedOf((i) => rests(carriers[i]!))!;
        const copy = rest.createInstance("remote-ship-" + id + "--resting");
        copy.metadata = {
          role: "remote",
          remoteShipId: id,
          remoteJoints: true,
        };
        copy.parent = node;
        copy.isVisible = true;
        copy.isPickable = false;
      }
      for (const carrier of carriers) {
        const gone = missing.has(carrier.mount) || (together && rests(carrier));
        carrier.mesh.setEnabled(!gone);
        if (gone) continue;
        if (close && !carrier.detail) {
          carrier.detail = new TransformNode(full.name + ":finishes", scene);
          carrier.detail.parent = carrier.mesh;
          instantiate(carrier.parts, carrier.detail, id);
        }
        carrier.detail?.setEnabled(close);
        carrier.mesh.isVisible = !close;
      }
    },
    hide() {
      if (idle?.isEnabled(false)) idle.setEnabled(false);
      if (node?.isEnabled(false)) node.setEnabled(false);
    },
    update,
    activeMounts(
      active: ReadonlySet<string>,
      accepted: ReadonlyMap<string, number>,
      kicks?: ReadonlyMap<string, number>,
    ) {
      const known = turned.size;
      for (const [id, angle] of accepted)
        if (Number.isFinite(angle)) {
          headings.set(id, angle);
          turned.add(id);
        }
      for (const id of active) turned.add(id);
      if (turned.size !== known) previous = undefined;
      individual = active.size > 0 || headings.size > 0;
      controls.activeMounts = active;
      controls.mountKicks = kicks;

      if (node?.isEnabled()) update(0, false);
    },
    releaseDetail() {
      // An active shell can outlive the native cohort's residency budget.
      for (const carrier of carriers) {
        carrier.detail?.dispose();
        carrier.detail = undefined;
      }
      previous = undefined;
    },
    dispose() {
      dropRest();
      idle?.dispose();
      idle = undefined;
      bank = undefined;
      node?.dispose();
      node = undefined;
      drive = undefined;
      carriers.length = 0;
      previous = undefined;
    },
  };
}
