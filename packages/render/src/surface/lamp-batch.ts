/**
 * (#2969) All standing lamps of a room or ship as one mesh in the one material. Whoever drives a lamp (power, damage,
 * charge, load, theme) goes on setting its own mesh and material: those are not drawn any more, but the halo and
 * these controls read them. Once a frame their colours are compared, and what changed goes into the palette of the
 * ship, 16 bytes a lamp. So a blinking lamp changes no material, no draw and no shader.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { createCompactMesh } from "../compact-geometry";
import { hideRanges, type IndexRange } from "../hidden-ranges";
import { setMeshRole } from "../mesh-roles";
import { isRotor, type Playback } from "../orbital-motion";
import { hideInBatch } from "../prefab-ship/helm-detail-batches";
import { gunKitPiece } from "../gun-kit/pieces";
import { InstrumentGlass } from "../prefab-ship/instrument-glass";
import { restsWithPart } from "../prefab-ship/off-lamps";
import type { ChargeBars } from "../prefab-ship/store-lights";
import { isHiddenByRoom } from "../ship-glow-occluders";
import type { ShipSurfaces } from "./ship-surfaces";
import { putSurface } from "./surface-batch";
import { LAMP_ROW } from "./surface-code";

interface Range extends IndexRange {
  object: string;
  role: string;
  piece: string;
}
/** One part of the picture that can shine by itself. */
interface Slot {
  source: Mesh;
  /** The machine it belongs to: switched off or broken, its lamps are dark. */
  mount?: string;
  /** One bar of a store. */
  bar?: number;
  bars?: ChargeBars;
  at: number;
  /** Cached glass plugin per last-seen material to avoid per-frame pluginManager lookups. */
  cachedMat: PBRMaterial | null;
  cachedGlass: InstrumentGlass | null | undefined;
  /** Lens and light, as they were sent last. */
  sent: Float64Array;
}

/** The dark lens of a machine that rests, as in `offLamps`. */
const RESTING = [0.03, 0.035, 0.045, 0.45] as const;
const mountOf = (object: string) =>
  /^(?:mount|propulsion|core):/.test(object)
    ? object.replace(/^(?:propulsion|core):/, "mount:")
    : undefined;
const barsOf = (mesh: Mesh) =>
  mesh.metadata?.chargeBars as ChargeBars | undefined;
const glassOf = (material: PBRMaterial) =>
  material.pluginManager?.getPlugin("InstrumentGlass") as
    InstrumentGlass | null | undefined;
const shines = ({ r, g, b }: Color3) => r > 0 || g > 0 || b > 0;

/** Joint tags whose meshes never move their transform (only material emission/albedo).
 * Excludes tractor projectors (which aim powerEdge0) and weapon mounts. */
export function isStationaryLampJoint(
  joint: unknown,
  piece?: unknown,
): boolean {
  if (typeof joint !== "string" || !joint) return false;
  const model = typeof piece === "string" ? piece : "";
  if (
    /^module\.tractor-projector\./.test(model) ||
    (model && !!gunKitPiece(model.replace(/^module\./, "")))
  )
    return false;
  return (
    joint === "shieldLamp" ||
    joint === "scanBase" ||
    /^power(?:Edge|Gauge|Pulse|Trace)\d+$/.test(joint)
  );
}

/** Stands still, is opaque, and has nothing but a colour. */
function fits(mesh: AbstractMesh): mesh is Mesh {
  const m = mesh.material,
    meta = mesh.metadata;
  if (
    !(mesh instanceof Mesh) ||
    !(m instanceof PBRMaterial) ||
    !meta?.authoredStudy?.placementRanges?.length ||
    meta.surface ||
    // Those have a mesh of their own (`batchDriveLights`).
    meta.driveSource
  )
    return false;
  const stationaryJoint =
    !!meta.orbitalJoint &&
    !meta.gunLamp &&
    isStationaryLampJoint(
      meta.orbitalJoint,
      meta.orbitalPiece ?? meta.authoredStudy.placementRanges[0]?.piece,
    );
  if (meta.orbitalJoint && !stationaryJoint) return false;
  const q = mesh.rotationQuaternion;
  const identityQuat =
    !q || (q.x === 0 && q.y === 0 && q.z === 0 && Math.abs(q.w) === 1);
  return (
    m.metadata?.moldedFinish === "emissive" &&
    !isRotor(m.name) &&
    shines(m.emissiveColor) &&
    m.alpha === 1 &&
    !m.unlit &&
    !m.needAlphaBlendingForMesh(mesh) &&
    !m.needAlphaTesting() &&
    !m
      .getActiveTextures()
      .some(
        (t) =>
          t !== m.reflectionTexture && t !== mesh.getScene().environmentTexture,
      ) &&
    mesh.isEnabled(false) &&
    mesh.visibility === 1 &&
    !!mesh.layerMask &&
    !mesh.hasThinInstances &&
    !mesh.instances.length &&
    !mesh.isVerticesDataPresent("color") &&
    // Lamps in the walls take the light of the room, and turn red when it has no air.
    !mesh.isVerticesDataPresent("cabinWeights") &&
    mesh.isVerticesDataPresent("normal") &&
    (mesh.subMeshes.length === 1 || !!barsOf(mesh)) &&
    mesh.position.equalsToFloats(0, 0, 0) &&
    mesh.scaling.equalsToFloats(1, 1, 1) &&
    identityQuat &&
    mesh.rotation.equalsToFloats(0, 0, 0) &&
    // Stationary lamp-only joints had an identity quaternion and pivot attached by
    // `articulateParts` before `joinLamps`; with identity rotation/scale/position,
    // T(pivot) * I * T(-pivot) === I.
    (!mesh.isUsingPivotMatrix() || stationaryJoint) &&
    mesh.getTotalIndices() > 0
  );
}
/** Lamps under the same light, seen from the same sides, can be one mesh. */
function family(mesh: Mesh) {
  const m = mesh.material as PBRMaterial;
  return JSON.stringify([
    ...[mesh.parent?.uniqueId, mesh.layerMask, mesh.renderingGroupId],
    ...[mesh.sideOrientation, mesh.receiveShadows, !!mesh.metadata.sheltered],
    ...[m.backFaceCulling, m.twoSidedLighting],
    mesh
      .getScene()
      .lights.filter((l) => l.includedOnlyMeshes.includes(mesh))
      .map((l) => l.uniqueId),
  ]);
}

/** The way back: `?surfaceLamps=0` leaves every lamp in its own mesh and material. */
const wanted = (search: string | undefined = globalThis.location?.search) =>
  new URLSearchParams(search ?? "").get("surfaceLamps") !== "0";

export function joinLamps(
  ship: ShipSurfaces,
  meshes: readonly AbstractMesh[],
  controls?: Playback,
) {
  if (!wanted()) return undefined;
  const groups = new Map<string, Mesh[]>();
  for (const mesh of meshes) {
    if (!fits(mesh)) continue;
    const key = family(mesh);
    groups.set(key, [...(groups.get(key) ?? []), mesh]);
  }
  const joined = [...groups.values()].flatMap((sources) =>
    sources.length > 1 ? (join(ship, sources, controls) ?? []) : [],
  );
  if (!joined.length) return undefined;
  const scene = ship.store.scene,
    // It comes after everything that drives the lamps, which asked first.
    observer = scene.onBeforeRenderObservable.add(() => {
      let changed = false;
      for (const one of joined) changed = one.update() || changed;
      if (changed) ship.store.send();
    });
  return {
    meshes: joined.map(({ mesh }) => mesh) as readonly Mesh[],
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const one of joined) one.dispose();
    },
  };
}

function join(ship: ShipSurfaces, sources: Mesh[], controls?: Playback) {
  const slots: Slot[] = [],
    whole = new VertexData(),
    ranges: Range[] = [],
    /** The triangles of each source. */
    parts: {
      source: Mesh;
      ranges: Range[];
      shown: boolean;
      hasBars: boolean;
    }[] = [],
    corners = sources.reduce((n, m) => n + m.getTotalVertices(), 0),
    count = sources.reduce((n, m) => n + m.getTotalIndices(), 0),
    positions = new Float32Array(corners * 3),
    normals = new Float32Array(corners * 3),
    indices = new Uint32Array(count),
    keys = new Uint8Array(corners * 4),
    first = sources[0]!;
  let corner = 0,
    index = 0;
  for (const source of sources) {
    const own = source.getIndices()!,
      bars = barsOf(source),
      height = source.getVerticesData("glassHeight"),
      placed = source.metadata.authoredStudy
        .placementRanges as readonly Range[],
      // Stationary lamp-only joints (`powerEdge*`, `shieldLamp`, `scanBase`) drive their own
      // off/broken lens color and intensity through their machine controllers.
      rests = !source.metadata.orbitalJoint && restsWithPart(source),
      byMount = new Map<string | undefined, number>(),
      take = (slot: Pick<Slot, "mount" | "bar">) => {
        const at = ship.lamp();
        if (at === undefined) return undefined;
        slots.push({
          ...{ source, ...slot, bars, at },
          cachedMat: null,
          cachedGlass: undefined,
          sent: new Float64Array(8).fill(NaN),
        });
        return at;
      };
    positions.set(source.getVerticesData("position")!, corner * 3);
    normals.set(source.getVerticesData("normal")!, corner * 3);
    for (let i = 0; i < own.length; i++) indices[index + i] = corner + own[i]!;
    const paint = (from: number, to: number, at: number) => {
      for (let i = from; i < to; i++) {
        const c = own[i]!;
        keys.set(
          [LAMP_ROW, at & 255, at >> 8, 255 * (height?.[c] ?? 0)],
          (corner + c) * 4,
        );
      }
    };
    let full = false;
    if (bars)
      for (let bar = 0; bar + 1 < bars.starts.length; bar++) {
        const at = take({ bar });
        if (at === undefined) full = true;
        else paint(bars.starts[bar]!, bars.starts[bar + 1]!, at);
      }
    else
      for (const { object, indexStart, indexCount } of placed) {
        const mount = rests ? mountOf(object) : undefined;
        let at = byMount.get(mount);
        if (at === undefined) {
          at = take({ mount });
          if (at !== undefined) byMount.set(mount, at);
        }
        if (at === undefined) full = true;
        else paint(indexStart, indexStart + indexCount, at);
      }
    if (full) {
      // More lamps than there are places: these stay as they are.
      for (const { at } of slots) ship.freeLamp(at);
      return undefined;
    }
    const mine = placed.map((r) => ({
      ...r,
      indexStart: index + r.indexStart,
    }));
    ranges.push(...mine);
    parts.push({ source, ranges: mine, shown: true, hasBars: !!bars });
    corner += source.getTotalVertices();
    index += own.length;
  }
  whole.positions = positions;
  whole.normals = normals;
  whole.indices = indices;
  const scene = first.getScene(),
    mesh = createCompactMesh(`${first.parent?.name}:lamps`, scene, whole);
  putSurface(
    mesh,
    keys,
    Uint16Array.from({ length: corners * 2 }, (_, i) => i % 2 && ship.paint),
    new Uint16Array(corners * 4),
  );
  mesh.parent = first.parent as TransformNode | null;
  const material = ship.lampMaterial(
    family(first),
    first.material as PBRMaterial,
  );
  mesh.material = material;
  mesh.sideOrientation = first.sideOrientation;
  mesh.receiveShadows = first.receiveShadows;
  mesh.renderingGroupId = first.renderingGroupId;
  mesh.layerMask = first.layerMask;
  mesh.isPickable = false;
  mesh.metadata = {
    ...(first.metadata.sheltered && { sheltered: true }),
    // The glow leaves it to its sources, and warms its shader up.
    ...{ helmBatch: true, lampJoin: true },
    authoredStudy: { placementRanges: ranges },
    roleRanges: ranges.map((r) => ({
      ...{ role: r.role, first: r.indexStart, count: r.indexCount },
    })),
  };
  setMeshRole(mesh, "equipment");
  for (const light of scene.lights)
    if (light.includedOnlyMeshes.includes(first))
      light.includedOnlyMeshes = [...light.includedOnlyMeshes, mesh];
  for (const source of sources) {
    source.layerMask = 0;
    hideInBatch(source);
    const unlit = barsOf(source)?.unlit;
    if (unlit) unlit.layerMask = 0;
  }
  const update = () => {
    if (mesh.isDisposed() || !mesh.parent?.isEnabled()) return false;
    for (let pi = 0; pi < parts.length; pi++) {
      // A torn winding, a dish that was shot away.
      const part = parts[pi]!,
        { source } = part,
        shown =
          !source.isDisposed() &&
          source.isEnabled(false) &&
          // The rooms that are not shown are cut out of the joined mesh itself (interior-scope/vessel-cull.ts).
          (source.isVisible || part.hasBars || isHiddenByRoom(source));
      if (shown === part.shown) continue;
      part.shown = shown;
      hideRanges(mesh, part, shown ? [] : part.ranges);
    }
    const faults = controls?.mountFaults;
    let changed = false;
    for (let si = 0; si < slots.length; si++) {
      const slot = slots[si]!,
        { source, mount, bar, bars, sent } = slot;
      let m = source.material as PBRMaterial | null;
      if (!m) continue;
      const lit = bar === undefined || !bars || bars.on[bar];
      if (!lit) m = bars!.out;
      let r: number,
        g: number,
        b: number,
        rough: number,
        er: number,
        eg: number,
        eb: number,
        cut: number;
      if (mount && faults?.get(mount) === "off") {
        r = RESTING[0];
        g = RESTING[1];
        b = RESTING[2];
        rough = RESTING[3];
        er = 0;
        eg = 0;
        eb = 0;
        cut = 0;
      } else {
        const lens = m.albedoColor,
          glow = m.emissiveColor,
          power = lit ? m.emissiveIntensity : 0;
        if (m !== slot.cachedMat) {
          slot.cachedMat = m;
          slot.cachedGlass = glassOf(m);
        }
        r = lens.r;
        g = lens.g;
        b = lens.b;
        rough = m.roughness ?? 1;
        er = glow.r * power;
        eg = glow.g * power;
        eb = glow.b * power;
        cut = slot.cachedGlass?.cutoff ?? 1;
      }
      if (
        sent[0] === r &&
        sent[1] === g &&
        sent[2] === b &&
        sent[3] === rough &&
        sent[4] === er &&
        sent[5] === eg &&
        sent[6] === eb &&
        sent[7] === cut
      )
        continue;
      sent[0] = r;
      sent[1] = g;
      sent[2] = b;
      sent[3] = rough;
      sent[4] = er;
      sent[5] = eg;
      sent[6] = eb;
      sent[7] = cut;
      ship.shine(slot.at, sent);
      changed = true;
    }
    return changed;
  };
  update();
  ship.store.send();
  return {
    ...{ mesh, update },
    dispose() {
      for (const { at } of slots) ship.freeLamp(at);
      mesh.dispose();
      ship.freeMaterial(material);
    },
  };
}
