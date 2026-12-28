import { sharedByModels } from "../appear-fade";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { jointVertices } from "./helm-detail-batches";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { articulateParts } from "../orbital-parts";
import { playback } from "../orbital-motion";

/** A published mount may have several independent pivots (e.g. yaw and
 * recoil) with multiple paint and lamp finishes each. Never include those
 * triangles in the static relief, even when a joint is stationary. */
export function splitRemoteJoints<T extends { mesh: Mesh }>(
  parts: T[],
  merge: (meshes: Mesh[]) => Mesh | undefined,
) {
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
  const joints = Array.from(groups.values(), (parts) => ({
    parts,
    source: merge(parts.map((p) => p.mesh)),
  }));
  // Idle contacts share a single animated draw, including a single vertex
  // upload per family. A firing contact switches to the independent pivots.
  const rigid = joints.flatMap((j) => (j.source ? [j.source] : []));
  const shared =
    rigid.length > 1 && rigid.length === joints.length
      ? merge(joints.flatMap((j) => j.parts.map((p) => p.mesh)))
      : undefined;
  const advance = shared
    ? articulateParts(rigid, { ...playback(), mountHeadings: new Map() })
    : undefined;
  const write = shared ? jointVertices(shared, rigid, true) : undefined;
  let frame = -1;
  function updateShared(dt: number) {
    if (!shared || !advance || !write) return;
    const now = shared.getScene().getFrameId();
    if (frame === now) return;
    frame = now;
    advance(dt);
    write();
  }
  return { stationary, joints, shared, updateShared };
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
  let bank: ReturnType<typeof splitRemoteJoints<T>> | undefined;
  let missing = new Set<string>();
  let individual = false;
  let previous: boolean | undefined;
  let dead = false,
    posed = false;
  const update = (dt: number, tick = true) => {
    if (!bank) return;
    if (tick && bank.shared && !dead) bank.updateShared(dt);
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
      dead = on;
    },
    lost(ids: readonly string[]) {
      missing = new Set(ids.map((id) => "mount:" + id));
      previous = undefined;
    },
    show(
      split: ReturnType<typeof splitRemoteJoints<T>>,
      parent: TransformNode,
      close: boolean,
    ) {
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
      for (const carrier of carriers) {
        const gone = missing.has(carrier.mount);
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
      for (const [id, angle] of accepted)
        if (Number.isFinite(angle)) headings.set(id, angle);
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
