import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { ConstructionRenderInput } from "./construction-instance";
import { framePassed } from "./mesh-readiness";
import { GAME_PBR_LIGHT_LIMIT } from "./pbr-light-budget";
import { shaderBudget } from "./shader-budget";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
} from "./webgpu-pipeline-prewarm";

export interface EvaReturnTarget {
  source: ConstructionRenderInput;
  ownerShipId: string;
  begin: boolean;
  /** True while floating in EVA (strict quiet slices); false when docked right behind a station collar. */
  quiet?: boolean;
}

export interface EvaReturnClaim<T> {
  ready: Promise<T>;
  loaded: boolean;
  cancel(): void;
}

export interface EvaReturnLoadControl {
  readonly quiet: boolean;
  urgent(): boolean;
  /** Runs immediately when the player boards so suspended slices wake without waiting for rAF. */
  onUrgent(listener: () => void): () => void;
}

export interface EvaReturnOptions<T extends { dispose(): void }> {
  /** Builds the owner's ship in quiet slices out of view when it is not parked yet. */
  load?: (
    source: ConstructionRenderInput,
    control: EvaReturnLoadControl,
  ) => Promise<T>;
}

const sourceKey = (source: ConstructionRenderInput) =>
  JSON.stringify([
    source.instanceId,
    source.deckId,
    source.documentJson,
    source.furnishingsJson ?? "",
    String(source.furnishingRevision ?? ""),
  ]);

/** One hidden, owner-only render assembly for the player's own ship. Stays kept
 * while the ship is near, docked at the same station or the return ship, and is
 * released only when really far away, ownership ends or the ship changes. Never
 * retains a visitor's deck, cargo, crew, selection, input handlers or collision. */
export function createEvaReturn<T extends { dispose(): void }>(
  options?: EvaReturnOptions<T>,
) {
  interface Slot {
    source: ConstructionRenderInput;
    ownerShipId: string;
    key: string;
    ready: Promise<T>;
    value?: T;
    markUrgent(): void;
    cancelled: boolean;
  }
  let slot: Slot | undefined;
  let failedKey: string | undefined;

  function disposeSlot(target: Slot) {
    target.cancelled = true;
    const value = target.value;
    target.value = undefined;
    if (value) value.dispose();
  }

  function clear() {
    if (!slot) return;
    const old = slot;
    slot = undefined;
    disposeSlot(old);
  }

  const matchesSource = (
    current: Slot | undefined,
    next: ConstructionRenderInput | undefined,
    ownerShipId: string | undefined,
  ) =>
    !!current &&
    !!next &&
    ownerShipId === current.ownerShipId &&
    ownerShipId === current.source.instanceId &&
    current.source.instanceId === next.instanceId &&
    current.source.deckId === next.deckId &&
    current.source.documentJson === next.documentJson &&
    current.source.furnishingsJson === next.furnishingsJson &&
    current.source.furnishingRevision === next.furnishingRevision;

  function start(
    source: ConstructionRenderInput,
    ownerShipId: string,
    quiet: boolean,
  ) {
    if (!options?.load) return;
    const key = sourceKey(source);
    let urgent = false;
    const listeners = new Set<() => void>();
    const markUrgent = () => {
      if (urgent) return;
      urgent = true;
      for (const listener of [...listeners]) listener();
      listeners.clear();
    };
    const control: EvaReturnLoadControl = {
      quiet,
      urgent: () => urgent,
      onUrgent(listener) {
        if (urgent) {
          listener();
          return () => {};
        }
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const ready = options.load(source, control);
    const own: Slot = {
      source,
      ownerShipId,
      key,
      ready,
      markUrgent,
      cancelled: false,
    };
    slot = own;
    ready.then(
      (value) => {
        if (own.cancelled) {
          value.dispose();
          return;
        }
        own.value = value;
      },
      (error: unknown) => {
        if (slot !== own) return;
        slot = undefined;
        if (!own.cancelled) {
          failedKey = key;
          console.warn("Own ship could not be prepared ahead", error);
        }
      },
    );
  }

  return {
    clear,
    /** Ready (already built) assembly matching this owned ship. */
    has(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ) {
      return !!slot?.value && matchesSource(slot, next, ownerShipId);
    },
    /** True when the ready own-ship deck for `shipId` is already built and parked. */
    readyFor(shipId: string) {
      return !!slot?.value && slot.source.instanceId === shipId;
    },
    /** The ready parked assembly, or undefined while empty or still preparing. */
    get value() {
      return slot?.value;
    },
    /** Keep only an assembly owned by `ownerShipId`; drop immediately otherwise. */
    retainOnly(ownerShipId: string | undefined) {
      if (slot && (!ownerShipId || slot.ownerShipId !== ownerShipId)) clear();
    },
    /** Park the player's already-built own ship when stepping off it. */
    park(
      source: ConstructionRenderInput,
      value: T,
      ownerShipId: string = source.instanceId,
    ) {
      if (ownerShipId !== source.instanceId) {
        value.dispose();
        return;
      }
      clear();
      failedKey = undefined;
      slot = {
        source,
        ownerShipId,
        key: sourceKey(source),
        ready: Promise.resolve(value),
        value,
        markUrgent() {},
        cancelled: false,
      };
    },
    /** Keep a parked/loading own ship while `target` stays valid; start preparing
     * in quiet slices when `begin` is true; release when `target` is undefined. */
    want(target?: EvaReturnTarget) {
      const valid =
        target && target.ownerShipId === target.source.instanceId
          ? target
          : undefined;
      if (!valid) {
        clear();
        failedKey = undefined;
        return;
      }
      const key = sourceKey(valid.source);
      if (key !== failedKey) failedKey = undefined;
      if (matchesSource(slot, valid.source, valid.ownerShipId)) return;
      clear();
      if (valid.begin && failedKey === undefined)
        start(valid.source, valid.ownerShipId, valid.quiet ?? true);
    },
    /** Take an already-built own ship (sync hit). Clears mismatches. */
    take(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ) {
      if (!slot) return;
      if (!matchesSource(slot, next, ownerShipId)) {
        clear();
        return;
      }
      if (!slot.value) return;
      const { value } = slot;
      slot = undefined;
      return value;
    },
    /** Claim either a ready parked own ship or an in-flight sliced preparation
     * (marking it urgent so remaining slices finish at once). Never clears the
     * parked own ship when loading a station or non-owned vessel. */
    claim(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ): EvaReturnClaim<T> | undefined {
      if (!slot || !next || !ownerShipId) return;
      if (!matchesSource(slot, next, ownerShipId)) {
        if (slot.ownerShipId === ownerShipId) clear();
        return;
      }
      const own = slot;
      slot = undefined;
      if (own.value) {
        const value = own.value;
        own.value = undefined;
        return {
          ready: Promise.resolve(value),
          loaded: true,
          cancel() {
            own.cancelled = true;
          },
        };
      }
      own.markUrgent();
      return {
        ready: own.ready,
        loaded: false,
        cancel() {
          disposeSlot(own);
        },
      };
    },
  };
}

/** The lamps of a hidden ship are off with it. Asks for the shader that the mesh has with those that will
 * reach it, and hands its pipeline over at once: back in the dark the mesh asks for the other one again. */
function checkMeshWithRoomLights(
  mesh: AbstractMesh,
  roomLights: readonly PointLight[],
): boolean {
  const scene = mesh.getScene(),
    base = mesh._lightSources,
    savedLen = base.length,
    mat = mesh.material,
    everyCall = mat?.checkReadyOnEveryCall;
  for (const l of roomLights)
    if (
      base.length < GAME_PBR_LIGHT_LIMIT &&
      !l.isDisposed() &&
      !base.includes(l) &&
      l.canAffectMesh(mesh)
    )
      base.push(l);
  const added = base.length > savedLen;
  if (added) mesh._markSubMeshesAsLightDirty();
  try {
    if (mat) mat.checkReadyOnEveryCall = true;
    if (!mesh.isReady(true)) return false;
    if (!added) enqueueWebGPUPipelinePrewarm(scene, mesh, "eva");
    else
      getWebGPUPipelinePrewarm(scene)?.enqueueOutsideVariant(
        mesh,
        "eva",
        mesh.subMeshes.map((sub) => sub.effect),
        base.slice(),
      );
    return true;
  } finally {
    if (mat) mat.checkReadyOnEveryCall = everyCall!;
    base.length = savedLen;
    if (added) mesh._markSubMeshesAsLightDirty();
  }
}

/** Progressively warm shaders and WebGPU pipelines of a hidden prepared ship
 * in quiet pictures and before spare effects, using the exact deck room-light
 * count that boarding will assign so stepping aboard needs no shader recompile. */
export async function warmPreparedShip(
  scene: Scene,
  root: TransformNode,
  current: () => boolean,
) {
  const meshes = root.getChildMeshes().filter((mesh) => {
    if (
      !mesh.isEnabled(false) ||
      mesh.getTotalVertices() <= 0 ||
      (!mesh.hasThinInstances && mesh.isVerticesDataPresent("world0"))
    )
      return false;
    for (let p = mesh.parent; p && p !== root; p = p.parent)
      if (!p.isEnabled(false)) return false;
    return true;
  });
  if (!meshes.length) return;
  const roomLights = scene.lights.filter(
    (l): l is PointLight =>
      l instanceof PointLight && l.isDescendantOf(root) && l.isEnabled(false),
  );
  const budget = shaderBudget(scene);
  let waiting = meshes;
  for (let turn = 0; turn < 200 && waiting.length; turn++) {
    await framePassed(scene);
    if (!current() || scene.isDisposed || root.isDisposed()) return;
    const left: AbstractMesh[] = [];
    for (const mesh of waiting) {
      while (current() && !scene.isDisposed && budget.due("outside")) {
        const at = scene.getFrameId();
        await framePassed(scene);
        if (at === scene.getFrameId()) break;
      }
      if (!current() || scene.isDisposed || root.isDisposed()) return;
      if (mesh.isDisposed()) continue;
      const started = performance.now();
      const ready = checkMeshWithRoomLights(mesh, roomLights);
      budget.charge(started);
      if (!ready) left.push(mesh);
    }
    waiting = left;
  }
}
