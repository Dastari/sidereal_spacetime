import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Light } from "@babylonjs/core/Lights/light";
import { ShadowLight } from "@babylonjs/core/Lights/shadowLight";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginEvent } from "@babylonjs/core/Materials/materialPluginEvent";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import {
  selectLocalLights,
  type LightBudgetPoint,
  type LocalLightCandidate,
} from "./local-light-budget";
import { createOwnedTransformRefresh } from "./shadow-transform-refresh";
import { receiversRevisionOf } from "./draw-mesh-candidates";

// Unknown eligibility callbacks may mutate their peers. They retain the
// original live path for the entire update.
const stockEligibility = Light.prototype.canAffectMesh;
const stockTransformInformation =
  ShadowLight.prototype.computeTransformedInformation;
const stockAbsolutePosition = ShadowLight.prototype.getAbsolutePosition;
const stockLightDirty = AbstractMesh.prototype._markSubMeshesAsLightDirty;
const stockSubMeshesDirty = AbstractMesh.prototype["_markSubMeshesAsDirty"];
const stockDefinesLightDirty = MaterialDefines.prototype.markAsLightDirty;
function ownedDirtyHooks(mesh: AbstractMesh) {
  if (
    mesh._markSubMeshesAsLightDirty !== stockLightDirty ||
    mesh["_markSubMeshesAsDirty"] !== stockSubMeshesDirty
  )
    return false;
  const subMeshes = mesh.subMeshes;
  if (!subMeshes) return true;
  for (let i = 0; i < subMeshes.length; i++) {
    const wrappers = subMeshes[i]._drawWrappers;
    for (let j = 0; j < wrappers.length; j++) {
      const defines = wrappers[j]?.defines;
      if (
        defines &&
        (!(defines instanceof MaterialDefines) ||
          defines.markAsLightDirty !== stockDefinesLightDirty)
      )
        return false;
    }
  }
  return true;
}
type Proposal = { next: Light[]; incumbents: Map<number, ReadonlySet<string>> };
type ProposalTrie = {
  children?: Map<unknown, ProposalTrie>;
  proposal?: Proposal;
};
const GLOBALS_END = Symbol(),
  LOCALS_END = Symbol(),
  OTHER_END = Symbol(),
  CAPS_END = Symbol();
function stepTrie(node: ProposalTrie, key: unknown): ProposalTrie {
  let children = node.children;
  if (!children) {
    children = new Map();
    node.children = children;
  }
  let next = children.get(key);
  if (!next) {
    next = {};
    children.set(key, next);
  }
  return next;
}
function proposalSlot(
  root: ProposalTrie,
  globals: readonly Light[],
  locals: readonly Light[],
  localIds: readonly string[],
  other: readonly Light[],
  caps: readonly number[],
  incumbents: Map<number, ReadonlySet<string>> | undefined,
) {
  let node = root;
  for (let i = 0; i < globals.length; i++) node = stepTrie(node, globals[i]);
  node = stepTrie(node, GLOBALS_END);
  for (let i = 0; i < locals.length; i++) node = stepTrie(node, locals[i]);
  node = stepTrie(node, LOCALS_END);
  for (let i = 0; i < other.length; i++) node = stepTrie(node, other[i]);
  node = stepTrie(node, OTHER_END);
  for (let i = 0; i < caps.length; i++) {
    const cap = caps[i];
    node = stepTrie(node, cap);
    const capIncumbents = incumbents?.get(cap);
    // Only currently eligible candidates can receive incumbent hysteresis.
    if (localIds.length <= 30) {
      let mask = 0;
      if (capIncumbents) {
        for (let j = 0; j < localIds.length; j++)
          if (capIncumbents.has(localIds[j])) mask |= 1 << j;
      }
      node = stepTrie(node, mask);
    } else if (capIncumbents) {
      for (let j = 0; j < localIds.length; j++)
        node = stepTrie(node, capIncumbents.has(localIds[j]));
    } else {
      for (let j = 0; j < localIds.length; j++) node = stepTrie(node, false);
    }
  }
  return stepTrie(node, CAPS_END);
}

type EligibilityState = {
  included: Set<AbstractMesh>;
  excluded: Set<AbstractMesh>;
  includedSnapshot: AbstractMesh[];
  excludedSnapshot: AbstractMesh[];
  includeMask: number;
  excludeMask: number;
};

type LocalLightIndex = {
  localsSnapshot: Light[];
  unrestricted: number[];
  byMesh: Map<AbstractMesh, number[]>;
  version: number;
};

function syncMeshMembership(
  live: readonly AbstractMesh[],
  snapshot: AbstractMesh[],
  set: Set<AbstractMesh>,
): boolean {
  const len = live.length;
  let same = snapshot.length === len;
  for (let i = 0; same && i < len; i++) {
    if (snapshot[i] !== live[i]) same = false;
  }
  if (same) return false;
  snapshot.length = len;
  set.clear();
  for (let i = 0; i < len; i++) {
    const mesh = live[i];
    snapshot[i] = mesh;
    set.add(mesh);
  }
  return true;
}

function prepareEligibility(lights: readonly Light[], s: UpdateScratch) {
  for (let i = 0; i < lights.length; i++)
    if (lights[i].canAffectMesh !== stockEligibility) return undefined;
  const membership = s.membership;
  for (let i = 0; i < lights.length; i++) {
    const light = lights[i];
    let state = membership.get(light);
    if (!state) {
      state = {
        included: new Set(),
        excluded: new Set(),
        includedSnapshot: [],
        excludedSnapshot: [],
        includeMask: 0,
        excludeMask: 0,
      };
      membership.set(light, state);
    }
    if (
      syncMeshMembership(
        light.includedOnlyMeshes,
        state.includedSnapshot,
        state.included,
      )
    )
      s.includedVersion++;
    if (
      syncMeshMembership(
        light.excludedMeshes,
        state.excludedSnapshot,
        state.excluded,
      )
    )
      s.excludedVersion++;
    if (
      state.includeMask !== light.includeOnlyWithLayerMask ||
      state.excludeMask !== light.excludeWithLayerMask
    ) {
      s.maskVersion++;
      state.includeMask = light.includeOnlyWithLayerMask;
      state.excludeMask = light.excludeWithLayerMask;
    }
  }
  return (light: Light, mesh: AbstractMesh) => {
    const state = membership.get(light)!;
    return (
      (!state.included.size || state.included.has(mesh)) &&
      (!state.excluded.size || !state.excluded.has(mesh)) &&
      (!state.includeMask || (state.includeMask & mesh.layerMask) !== 0) &&
      (!state.excludeMask || (state.excludeMask & mesh.layerMask) === 0)
    );
  };
}

function syncLocalLightIndex(locals: readonly Light[], s: UpdateScratch) {
  const index = s.localIndex;
  if (
    index.version === s.includedVersion &&
    sameLights(index.localsSnapshot, locals)
  )
    return;
  index.localsSnapshot.length = locals.length;
  index.unrestricted.length = 0;
  index.byMesh.clear();
  const membership = s.membership;
  for (let i = 0; i < locals.length; i++) {
    const light = locals[i];
    index.localsSnapshot[i] = light;
    const included = membership.get(light)!.includedSnapshot;
    if (!included.length) {
      index.unrestricted.push(i);
    } else {
      for (let j = 0; j < included.length; j++) {
        const mesh = included[j];
        let list = index.byMesh.get(mesh);
        if (!list) {
          list = [i];
          index.byMesh.set(mesh, list);
        } else if (list[list.length - 1] !== i) {
          list.push(i);
        }
      }
    }
  }
  index.version = s.includedVersion;
}

function sameLights(a: readonly Light[], b: readonly Light[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameConcatLights(
  old: readonly Light[],
  globals: readonly Light[],
  locals: readonly Light[],
  other: readonly Light[],
): boolean {
  const gLen = globals.length;
  const lLen = locals.length;
  const oLen = other.length;
  if (old.length !== gLen + lLen + oLen) return false;
  let k = 0;
  for (let i = 0; i < gLen; i++) if (old[k++] !== globals[i]) return false;
  for (let i = 0; i < lLen; i++) if (old[k++] !== locals[i]) return false;
  for (let i = 0; i < oLen; i++) if (old[k++] !== other[i]) return false;
  return true;
}

function sameAllFitIncumbents(
  incumbents: Map<number, ReadonlySet<string>> | undefined,
  caps: readonly number[],
  localIds: readonly string[],
): boolean {
  if (!incumbents || incumbents.size !== caps.length) return false;
  const expectedSize = localIds.length;
  for (let ci = 0; ci < caps.length; ci++) {
    const set = incumbents.get(caps[ci]);
    if (!set || set.size !== expectedSize) return false;
    for (let i = 0; i < expectedSize; i++)
      if (!set.has(localIds[i])) return false;
  }
  return true;
}

function compareAsc(a: number, b: number): number {
  return a - b;
}

function materialContributionCap(
  material: Material | null,
  limit: number,
): number {
  const configured = material as
    | (Material & {
        maxSimultaneousLights?: number;
        disableLighting?: boolean;
      })
    | null;
  if (configured?.disableLighting) return 0;
  const cap = configured?.maxSimultaneousLights;
  return typeof cap === "number" && Number.isFinite(cap)
    ? Math.max(0, Math.floor(cap))
    : limit;
}

type SteadyOwnerRecord = {
  mesh: AbstractMesh;
  material: Material | null;
  subMaterials: (Material | null)[] | undefined;
  layerMask: number;
  overflows: boolean;
  lights: Light[];
};

type UpdateScratch = {
  clamped: Set<BudgetPbrMaterial>;
  materials: Set<Material>;
  enabled: Light[];
  enabledSet: Set<Light>;
  globals: Light[];
  locals: Light[];
  localIds: string[];
  other: Light[];
  candidates: LocalLightCandidate[];
  candidatePool: LocalLightCandidate[];
  owners: Set<AbstractMesh>;
  contributionCaps: number[];
  meshGlobals: Light[];
  meshLocals: Light[];
  meshLocalIds: string[];
  meshOther: Light[];
  admitted: Set<string>;
  admittedLights: Light[];
  remaining: Light[];
  remainingIds: Set<string>;
  eligibleCandidates: LocalLightCandidate[];
  membership: Map<Light, EligibilityState>;
  includedVersion: number;
  excludedVersion: number;
  maskVersion: number;
  localIndex: LocalLightIndex;
  prevEnabled: Light[];
  prevEnabledStates: EligibilityState[];
  prevGlobals: Light[];
  prevLocals: Light[];
  prevOther: Light[];
  prevLocalPos: Float64Array;
  topologyVer: number;
  lightPosVer: number;
  steadyValid: boolean;
  steadyUsesRef: readonly AbstractMesh[] | undefined;
  steadyUsesRev: number;
  steadyRegistryVer: number;
  steadyHasOverflow: boolean;
  steadyFx: number;
  steadyFy: number;
  steadyFz: number;
  steadyOwners: SteadyOwnerRecord[];
  meshSteady: WeakMap<
    AbstractMesh,
    {
      topologyVer: number;
      lightPosVer: number;
      material: Material | null;
      layerMask: number;
      overflows: boolean;
      fx: number;
      fy: number;
      fz: number;
      lights: Light[];
    }
  >;
};

function createUpdateScratch(): UpdateScratch {
  return {
    clamped: new Set(),
    materials: new Set(),
    enabled: [],
    enabledSet: new Set(),
    globals: [],
    locals: [],
    localIds: [],
    other: [],
    candidates: [],
    candidatePool: [],
    owners: new Set(),
    contributionCaps: [],
    meshGlobals: [],
    meshLocals: [],
    meshLocalIds: [],
    meshOther: [],
    admitted: new Set(),
    admittedLights: [],
    remaining: [],
    remainingIds: new Set(),
    eligibleCandidates: [],
    membership: new Map(),
    includedVersion: 0,
    excludedVersion: 0,
    maskVersion: 0,
    localIndex: {
      localsSnapshot: [],
      unrestricted: [],
      byMesh: new Map(),
      version: -1,
    },
    prevEnabled: [],
    prevEnabledStates: [],
    prevGlobals: [],
    prevLocals: [],
    prevOther: [],
    prevLocalPos: new Float64Array(0),
    topologyVer: 0,
    lightPosVer: 0,
    steadyValid: false,
    steadyUsesRef: undefined,
    steadyUsesRev: -1,
    steadyRegistryVer: -1,
    steadyHasOverflow: false,
    steadyFx: Number.NaN,
    steadyFy: Number.NaN,
    steadyFz: Number.NaN,
    steadyOwners: [],
    meshSteady: new WeakMap(),
  };
}

function clearTransientScratch(s: UpdateScratch) {
  s.clamped.clear();
  s.materials.clear();
  s.enabled.length = 0;
  s.enabledSet.clear();
  s.globals.length = 0;
  s.locals.length = 0;
  s.localIds.length = 0;
  s.other.length = 0;
  s.candidates.length = 0;
  s.owners.clear();
  s.contributionCaps.length = 0;
  s.meshGlobals.length = 0;
  s.meshLocals.length = 0;
  s.meshLocalIds.length = 0;
  s.meshOther.length = 0;
  s.admitted.clear();
  s.admittedLights.length = 0;
  s.remaining.length = 0;
  s.remainingIds.clear();
  s.eligibleCandidates.length = 0;
}

/** A shader contribution budget, separate from Graphics' enabled local lamps. */
export const GAME_PBR_LIGHT_LIMIT = 8;
/** Updates a reordered prefix may wait for its shader. A program that never
 * resolves then falls back to Babylon's own hot swap instead of starving. */
export const PBR_LIGHT_LAYOUT_WAIT = 600;
/** Updates a compiled probe is retained for the receiver's own draw to adopt. */
const LAYOUT_PROBE_HOLD = 120;
type LayoutProbe = { material: Material; source: SubMesh; probe: SubMesh };
type PendingLayout = {
  key: string;
  probes: LayoutProbe[];
  waited: number;
  committed: boolean;
};
type BudgetPbrMaterial = PBRBaseMaterial & { maxSimultaneousLights: number };
function isBudgetMaterial(
  material: Material | null,
): material is BudgetPbrMaterial {
  return (
    material instanceof PBRBaseMaterial &&
    "maxSimultaneousLights" in material &&
    typeof material.maxSimultaneousLights === "number"
  );
}
export type PbrLightCapabilities = Readonly<{
  backend: "webgpu" | "webgl2" | "unknown";
  stageBlocks?: number;
  vertexBlocks?: number;
  fragmentBlocks?: number;
  bindingPoints?: number;
}>;
const validLimit = (n: number | undefined): n is number =>
  n !== undefined && Number.isFinite(n) && Number.isInteger(n) && n > 0;

export function pbrLightLimit(caps: PbrLightCapabilities) {
  const limits =
    caps.backend === "webgpu"
      ? [caps.stageBlocks]
      : caps.backend === "webgl2"
        ? [caps.vertexBlocks, caps.fragmentBlocks, caps.bindingPoints]
        : [];
  if (!limits.length || !limits.every(validLimit)) return 4;
  const reserve = caps.backend === "webgpu" ? 4 : 2;
  return Math.max(
    0,
    Math.min(GAME_PBR_LIGHT_LIMIT, ...limits.map((n) => n! - reserve)),
  );
}

const capabilities = new WeakMap<AbstractEngine, PbrLightCapabilities>();
export function pbrLightCapabilities(
  engine: AbstractEngine,
): PbrLightCapabilities {
  const cached = capabilities.get(engine);
  if (cached) return cached;
  let caps: PbrLightCapabilities = { backend: "unknown" };
  if (engine.isWebGPU) {
    caps = {
      backend: "webgpu",
      stageBlocks: engine.getCaps().maxUniformBuffersPerShaderStage,
    };
  } else {
    // The canvas already belongs to this engine; this retrieves that context,
    // never requests a second canvas or rewrites Babylon's global caps.
    try {
      const gl = engine
        .getRenderingCanvas()
        ?.getContext("webgl2") as WebGL2RenderingContext | null;
      if (gl && typeof gl.getParameter === "function")
        caps = {
          backend: "webgl2",
          vertexBlocks: gl.getParameter(gl.MAX_VERTEX_UNIFORM_BLOCKS),
          fragmentBlocks: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_BLOCKS),
          bindingPoints: gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS),
        };
    } catch {
      /* Unavailable context: retain the conservative fallback. */
    }
  }
  capabilities.set(engine, caps);
  return caps;
}

/** Factories explicitly request their owned lighting; a frame clamp preserves
 * lower intentional requests while preventing later leases from exceeding caps. */
export function setPbrLightBudget(
  material: BudgetPbrMaterial,
  requested = material.maxSimultaneousLights,
) {
  const safeRequest = Number.isFinite(requested)
    ? Math.max(0, Math.floor(requested))
    : 4;
  const limit = Math.min(
    safeRequest,
    pbrLightLimit(pbrLightCapabilities(material.getScene().getEngine())),
  );
  if (material.maxSimultaneousLights !== limit)
    material.maxSimultaneousLights = limit;
  return limit;
}

type Registry = {
  protected: Map<Light, number>;
  locals: Map<Light, string>;
  materials: Set<Material>;
  revision: number;
  registryVersion: number;
};
const registries = new WeakMap<Scene, Registry>();
const activeControllers = new WeakSet<Scene>();
function registry(scene: Scene) {
  let r = registries.get(scene);
  if (!r) {
    r = {
      protected: new Map(),
      locals: new Map(),
      materials: new Set(),
      revision: 0,
      registryVersion: 0,
    };
    registries.set(scene, r);
  }
  return r;
}

/** Monotonic revision incremented when light budgets or receiver light lists change. */
export function pbrLightRevision(scene: Scene): number {
  return registries.get(scene)?.revision ?? 0;
}

/** Actual owner handles; lower order wins, independent of shadowEnabled. */
export function protectPbrLight(light: Light, order: number) {
  const r = registry(light.getScene());
  r.protected.set(light, order);
  r.registryVersion++;
  // The same order in the scene: a mesh made ready before `update` has seen it
  // would otherwise build its shaders once more for the order of `update`.
  light.renderPriority = 100 - order;
  light.onDisposeObservable.addOnce(() => {
    r.protected.delete(light);
    r.registryVersion++;
  });
}

/** The order in which the picture will have these lights, for shaders that are
 * built ahead. Without a budget it stays the one of Babylon. */
export function pbrLightOrder(scene: Scene, lights: readonly Light[]): Light[] {
  const order = registries.get(scene)?.protected;
  if (!order || !activeControllers.has(scene)) return [...lights];
  const at = (light: Light) => order.get(light) ?? Infinity;
  return [...lights].sort((a, b) => (at(a) < at(b) ? -1 : +(at(a) > at(b))));
}

export function registerLocalPbrLight(light: Light, id: string) {
  const r = registry(light.getScene());
  if (!id.trim()) throw new Error("PBR local light needs a stable owner ID");
  for (const [other, otherId] of r.locals)
    if (other !== light && !other.isDisposed() && otherId === id)
      throw new Error(`Duplicate PBR local light owner ${id}`);
  if (r.locals.get(light) === id) return;
  r.locals.set(light, id);
  r.registryVersion++;
  light.onDisposeObservable.addOnce(() => {
    r.locals.delete(light);
    r.registryVersion++;
  });
}

/** Orders the real mesh light arrays after all power/visibility/receiver owners.
 * No light enable, shadow, intensity or receiver-list ownership is taken here. */
export function createPbrLightBudget(
  scene: Scene,
  receivers: () => readonly AbstractMesh[] = () => scene.meshes,
  receiversAreDrawable = false,
) {
  if (activeControllers.has(scene))
    throw new Error("Scene already owns a PBR light budget");
  activeControllers.add(scene);
  const r = registry(scene);
  const previous = new WeakMap<
    AbstractMesh,
    Map<number, ReadonlySet<string>>
  >();
  let disposed = false;
  const limit = pbrLightLimit(pbrLightCapabilities(scene.getEngine()));
  // Babylon keeps drawing a receiver with its previous effect while a changed
  // light layout compiles (WebGL2 links asynchronously), yet binds the new
  // lights to that effect by slot. A point lamp in a spot slot is then read
  // through the wrong block layout, or its smaller buffer drops the draw. A
  // reordered prefix therefore compiles through detached submeshes first.
  const layouts = new Map<AbstractMesh, PendingLayout>();
  const releaseLayout = (mesh: AbstractMesh) => {
    for (const { probe } of layouts.get(mesh)?.probes ?? [])
      probe.resetDrawCache(undefined, true);
    layouts.delete(mesh);
  };
  const layoutReady = (
    mesh: AbstractMesh,
    next: readonly Light[],
    visible: number,
  ) => {
    const key = next
      .slice(0, visible)
      .map((light) => light.uniqueId)
      .join();
    let layout = layouts.get(mesh);
    if (layout?.key !== key || layout.committed) {
      releaseLayout(mesh);
      layout = { key, probes: [], waited: 0, committed: false };
      layouts.set(mesh, layout);
      const seen = new Set<Material>();
      for (const source of mesh.subMeshes ?? []) {
        const material = source.getMaterial() as
          (Material & { disableLighting?: boolean }) | null;
        if (!material || seen.has(material) || material.disableLighting)
          continue;
        seen.add(material);
        layout.probes.push({
          material,
          source,
          // Detached: never listed by the mesh, never drawn.
          probe: new SubMesh(
            source.materialIndex,
            0,
            0,
            0,
            0,
            mesh,
            undefined,
            false,
            false,
          ),
        });
      }
    }
    if (++layout.waited > PBR_LIGHT_LAYOUT_WAIT) return true;
    const lights = mesh.lightSources,
      current = [...lights];
    lights.splice(0, lights.length, ...next);
    let ready = true;
    try {
      for (const { material, source, probe } of layout.probes) {
        const effect = probe.effect;
        if (effect) {
          ready &&=
            effect.isReady() ||
            (!!effect.getCompilationError() && effect.allFallbacksProcessed());
          continue;
        }
        const instances = source._drawWrappers.some(
          (wrapper) => wrapper?._wasPreviouslyUsingInstances,
        );
        if (!material.isReadyForSubMesh(mesh, probe, instances)) ready = false;
      }
    } catch {
      // An unprobeable material keeps Babylon's stock behaviour.
      ready = true;
    } finally {
      lights.splice(0, lights.length, ...current);
    }
    return ready;
  };
  const guards = new Map<Material, () => void>();
  const clampedOnce = new WeakSet<Material>();
  const ignoredMaterials = new WeakSet<Material>();
  const pendingCaps = new Set<BudgetPbrMaterial>();
  let nonPbrCapDirty = false;
  const parentEnabled = new Map<unknown, boolean>();
  const guard = (material: Material) => {
    if (
      material.getScene() !== scene ||
      material instanceof MultiMaterial ||
      guards.has(material)
    )
      return;
    // A plain material is only held at the limit: glTF's completion loop would
    // raise it to the number of scene lights, and Babylon then writes out and
    // reads a light block for each of them in every new program.
    const pbr = material instanceof PBRBaseMaterial;
    const own = Object.getOwnPropertyDescriptor(
      material,
      "maxSimultaneousLights",
    );
    let descriptor = own;
    for (
      let prototype = Object.getPrototypeOf(material);
      !descriptor && prototype;
      prototype = Object.getPrototypeOf(prototype)
    )
      descriptor = Object.getOwnPropertyDescriptor(
        prototype,
        "maxSimultaneousLights",
      );
    if (!descriptor?.get || !descriptor.set || own?.configurable === false)
      return;
    if (pbr && !r.materials.has(material)) {
      r.materials.add(material);
      material.onDisposeObservable.addOnce(() => r.materials.delete(material));
    }
    const stockGet = descriptor.get,
      stockSet = descriptor.set;
    // Material's Created event runs in the base constructor. Do not read the subclass
    // accessor's uninitialized storage until a completed material is assigned.
    const get = () => stockGet.call(material);
    const set = (requested: number) => {
      // Every finished GLB raises all materials to the number of scene lights.
      // At once to the limit, or each lamp that came since builds them anew.
      const loader = requested > get() && requested === scene.lights.length;
      const bounded = Math.min(
        limit,
        loader
          ? limit
          : Number.isFinite(requested)
            ? Math.max(0, Math.floor(requested))
            : 4,
      );
      if (get() !== bounded) {
        const raw = material as unknown as {
          _blockDirtyMechanism?: boolean;
          _uniformBufferLayoutBuilt?: boolean;
          _activeEffect?: unknown;
        };
        // A brand-new PBR material that has never prepared an effect yet has no
        // ready submeshes to invalidate; skip Babylon's full scene.meshes scan.
        const skipDirty =
          pbr &&
          !material.isFrozen &&
          raw._uniformBufferLayoutBuilt === false &&
          !raw._activeEffect;
        if (skipDirty) {
          const before = raw._blockDirtyMechanism;
          raw._blockDirtyMechanism = true;
          try {
            stockSet.call(material, bounded);
          } finally {
            raw._blockDirtyMechanism = before;
          }
        } else {
          stockSet.call(material, bounded);
        }
        if (pbr) pendingCaps.add(material as BudgetPbrMaterial);
        else nonPbrCapDirty = true;
      }
    };
    Object.defineProperty(material, "maxSimultaneousLights", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get,
      set,
    });
    const restore = () => {
      const current = Object.getOwnPropertyDescriptor(
        material,
        "maxSimultaneousLights",
      );
      if (current?.get === get && current.set === set) {
        if (own) Object.defineProperty(material, "maxSimultaneousLights", own);
        else Reflect.deleteProperty(material, "maxSimultaneousLights");
      }
      material.onDisposeObservable.remove(materialDisposal);
      guards.delete(material);
      clampedOnce.delete(material);
      pendingCaps.delete(material as BudgetPbrMaterial);
    };
    const materialDisposal = material.onDisposeObservable.addOnce(restore);
    guards.set(material, restore);
    // Babylon's own 4 is nobody's choice, and the next loaded file raises it.
    // Do it as soon as the material is complete, before its first shader.
    queueMicrotask(() => {
      if (guards.get(material) === restore && get() === 4) set(limit);
    });
  };
  // glTF's completion loop raises all scene materials before returning assets.
  // Guard public assignments synchronously, before readiness can compile them.
  // Scene's own added notification is deferred, and AssetContainer blocks it.
  let sceneMaterialsDirty = true;
  let lastSceneMaterialsLen = -1;
  let hasUnguardedMaterials = false;
  const markSceneMaterialsDirty = () => {
    sceneMaterialsDirty = true;
  };
  const createdMaterial = Material.OnEventObservable.add((material) => {
    guard(material);
    sceneMaterialsDirty = true;
  }, MaterialPluginEvent.Created);
  const newMaterial = scene.onNewMaterialAddedObservable.add((material) => {
    guard(material);
    sceneMaterialsDirty = true;
  });
  const removedMaterial = scene.onMaterialRemovedObservable.add(
    markSceneMaterialsDirty,
  );
  const existing = new Set([...scene.materials, ...r.materials]);
  for (const mesh of scene.meshes) {
    if (mesh.material) existing.add(mesh.material);
    if (mesh.material instanceof MultiMaterial)
      for (const material of mesh.material.subMaterials)
        if (material) existing.add(material);
  }
  for (const material of existing) {
    guard(material);
    if (isBudgetMaterial(material)) {
      setPbrLightBudget(material);
      if (guards.has(material)) clampedOnce.add(material);
    } else if (!(material instanceof MultiMaterial)) {
      ignoredMaterials.add(material);
    }
  }
  const inspectMaterial = (
    mat: Material | null,
    target: Set<Material>,
  ): void => {
    if (!mat || clampedOnce.has(mat) || ignoredMaterials.has(mat)) return;
    if (mat instanceof MultiMaterial) {
      const subs = mat.subMaterials;
      for (let j = 0; j < subs.length; j++) inspectMaterial(subs[j], target);
      return;
    }
    if (isBudgetMaterial(mat)) {
      if (!guards.has(mat) || mat.maxSimultaneousLights > limit) {
        target.add(mat);
      } else {
        clampedOnce.add(mat);
      }
    } else {
      ignoredMaterials.add(mat);
    }
  };
  const scratch = createUpdateScratch();
  const receiverScales = new WeakMap<Node, number>();
  let inUpdate = false;
  const sameMeshList = (
    live: readonly AbstractMesh[],
    snapshot: readonly AbstractMesh[],
  ): boolean => {
    const len = live.length;
    if (snapshot.length !== len) return false;
    for (let i = 0; i < len; i++) if (snapshot[i] !== live[i]) return false;
    return true;
  };
  const owner = {
    limit,
    update(focus: LightBudgetPoint) {
      if (disposed || scene.isDisposed) return false;
      const reentrant = inUpdate;
      const s = reentrant ? createUpdateScratch() : scratch;
      if (!reentrant) inUpdate = true;
      let ranFullPass = false;
      try {
        const uses = receivers();
        const preFiltered = receiversAreDrawable && uses !== scene.meshes;
        const usesRev = preFiltered ? receiversRevisionOf(uses) : undefined;
        const sceneMaterials = scene.materials;
        const needsFullMaterialScan =
          sceneMaterialsDirty ||
          hasUnguardedMaterials ||
          sceneMaterials.length !== lastSceneMaterialsLen;
        const fx = focus.x,
          fy = focus.y,
          fz = focus.z;

        // Change-driven fast path: skip owner set rebuild, WeakMap lookups,
        // local-light index sync, and scratch clears when receivers, materials,
        // lights, and (if any receiver overflows) focus are all unchanged.
        if (
          !reentrant &&
          s.steadyValid &&
          pendingCaps.size === 0 &&
          !nonPbrCapDirty &&
          !needsFullMaterialScan &&
          layouts.size === 0 &&
          usesRev !== undefined &&
          usesRev === s.steadyUsesRev &&
          uses === s.steadyUsesRef &&
          r.registryVersion === s.steadyRegistryVer &&
          (!s.steadyHasOverflow ||
            (s.prevLocals.length === 0 &&
              fx === s.steadyFx &&
              fy === s.steadyFy &&
              fz === s.steadyFz))
        ) {
          const sceneLights = scene.lights;
          const prevEnabled = s.prevEnabled;
          const prevStates = s.prevEnabledStates;
          let lightsClean = true;
          let enabledIdx = 0;
          for (let i = 0; i < sceneLights.length; i++) {
            const light = sceneLights[i]!;
            if (!light.isEnabled() || light.isDisposed()) continue;
            if (
              enabledIdx >= prevEnabled.length ||
              prevEnabled[enabledIdx] !== light ||
              light.canAffectMesh !== stockEligibility
            ) {
              lightsClean = false;
              break;
            }
            const state = prevStates[enabledIdx]!;
            if (
              state.includeMask !== light.includeOnlyWithLayerMask ||
              state.excludeMask !== light.excludeWithLayerMask ||
              !sameMeshList(light.includedOnlyMeshes, state.includedSnapshot) ||
              !sameMeshList(light.excludedMeshes, state.excludedSnapshot)
            ) {
              lightsClean = false;
              break;
            }
            enabledIdx++;
          }
          if (lightsClean && enabledIdx === prevEnabled.length) {
            const list = s.steadyOwners;
            let ownersClean = true;
            for (let i = 0; i < list.length; i++) {
              const rec = list[i]!;
              const mesh = rec.mesh;
              const mat = mesh.material;
              if (mat !== rec.material || mesh.layerMask !== rec.layerMask) {
                ownersClean = false;
                break;
              }
              const subsSnap = rec.subMaterials;
              if (subsSnap) {
                const subs = (mat as MultiMaterial).subMaterials;
                if (subs.length !== subsSnap.length) {
                  ownersClean = false;
                  break;
                }
                for (let j = 0; j < subs.length; j++) {
                  if (subs[j] !== subsSnap[j]) {
                    ownersClean = false;
                    break;
                  }
                }
                if (!ownersClean) break;
              }
              const ls = mesh.lightSources;
              const prev = rec.lights;
              const n = prev.length;
              if (ls.length !== n) {
                ownersClean = false;
                break;
              }
              if (n === 1) {
                if (ls[0] !== prev[0]) {
                  ownersClean = false;
                  break;
                }
              } else if (n === 2) {
                if (ls[0] !== prev[0] || ls[1] !== prev[1]) {
                  ownersClean = false;
                  break;
                }
              } else if (n > 2) {
                for (let j = 0; j < n; j++) {
                  if (ls[j] !== prev[j]) {
                    ownersClean = false;
                    break;
                  }
                }
                if (!ownersClean) break;
              }
            }
            if (ownersClean) return false;
          }
        }

        ranFullPass = true;
        s.steadyValid = false;
        nonPbrCapDirty = false;
        const {
          clamped,
          materials,
          enabled,
          enabledSet,
          globals,
          locals,
          localIds,
          other,
          candidates,
          candidatePool,
          owners,
          contributionCaps,
          meshGlobals,
          meshLocals,
          meshLocalIds,
          meshOther,
          admitted,
          admittedLights,
          remaining,
          remainingIds,
          eligibleCandidates,
          membership,
        } = s;
        clamped.clear();
        for (const m of pendingCaps) clamped.add(m);
        pendingCaps.clear();
        let changed = clamped.size > 0;
        materials.clear();
        if (needsFullMaterialScan) {
          for (let i = 0; i < sceneMaterials.length; i++)
            inspectMaterial(sceneMaterials[i], materials);
          sceneMaterialsDirty = false;
          lastSceneMaterialsLen = sceneMaterials.length;
          hasUnguardedMaterials = false;
        }
        // InstancedMesh.lightSources delegates to its prototype, as does shader
        // preparation. Visit that owner once even when the prototype is detached.
        owners.clear();
        if (preFiltered) {
          for (let i = 0; i < uses.length; i++) {
            const mesh = uses[i];
            if (mesh.metadata?.markPiece) continue;
            owners.add(
              mesh.isAnInstance ? (mesh as InstancedMesh).sourceMesh : mesh,
            );
          }
        } else {
          if (parentEnabled.size > 0) parentEnabled.clear();
          let lastParent: unknown = null;
          let lastParentEnabled = true;
          for (let i = 0; i < uses.length; i++) {
            const mesh = uses[i];
            if (
              mesh.metadata?.markPiece ||
              !mesh.isVisible ||
              mesh.isDisposed() ||
              !mesh.isEnabled(false)
            )
              continue;
            const p = mesh.parent;
            if (p) {
              let pEn: boolean;
              if (p === lastParent) {
                pEn = lastParentEnabled;
              } else {
                let cached = parentEnabled.get(p);
                if (cached === undefined) {
                  cached = p.isEnabled();
                  parentEnabled.set(p, cached);
                }
                lastParent = p;
                lastParentEnabled = cached;
                pEn = cached;
              }
              if (!pEn) continue;
            }
            owners.add(
              mesh.isAnInstance ? (mesh as InstancedMesh).sourceMesh : mesh,
            );
          }
        }
        // Inspect owner materials only on full material scans or for newly seen
        // / swapped materials not yet recorded in meshSteady (#766).
        for (const ownerMesh of owners) {
          const steady = s.meshSteady.get(ownerMesh);
          if (needsFullMaterialScan || !steady) {
            inspectMaterial(ownerMesh.material, materials);
          } else {
            const mat = ownerMesh.material;
            if (mat !== steady.material) inspectMaterial(mat, materials);
          }
        }
        for (const material of materials)
          if (isBudgetMaterial(material)) {
            guard(material);
            const before = material.maxSimultaneousLights;
            setPbrLightBudget(material);
            if (guards.has(material)) clampedOnce.add(material);
            else hasUnguardedMaterials = true;
            if (before !== material.maxSimultaneousLights)
              clamped.add(material);
            changed ||= before !== material.maxSimultaneousLights;
          }
        // Writes made by this fallback scan are already represented this frame.
        pendingCaps.clear();
        for (const light of r.locals.keys())
          if (light.isDisposed()) r.locals.delete(light);
        for (const light of r.protected.keys())
          if (light.isDisposed()) r.protected.delete(light);
        enabled.length = 0;
        enabledSet.clear();
        globals.length = 0;
        locals.length = 0;
        localIds.length = 0;
        other.length = 0;
        const sceneLights = scene.lights;
        for (let i = 0; i < sceneLights.length; i++) {
          const light = sceneLights[i];
          if (!light.isEnabled() || light.isDisposed()) continue;
          enabled.push(light);
          enabledSet.add(light);
          if (r.protected.has(light)) globals.push(light);
          if (r.locals.has(light)) locals.push(light);
          if (!r.protected.has(light) && !r.locals.has(light))
            other.push(light);
        }
        let evictedMembership = false;
        for (const light of membership.keys()) {
          if (!enabledSet.has(light)) {
            membership.delete(light);
            evictedMembership = true;
          }
        }
        if (evictedMembership) s.localIndex.version = -1;
        if (globals.length > 1)
          globals.sort((a, b) => r.protected.get(a)! - r.protected.get(b)!);
        let refresh: ReturnType<typeof createOwnedTransformRefresh> | undefined;
        candidates.length = 0;
        let candidateCount = 0;
        for (const [light, id] of r.locals) {
          if (!enabledSet.has(light)) continue;
          if (light.parent)
            (refresh ??= createOwnedTransformRefresh(receiverScales))(
              light.parent,
            );
          if (light instanceof ShadowLight)
            light.computeTransformedInformation();
          const position = light.getAbsolutePosition();
          if (
            !(light instanceof ShadowLight) ||
            light.computeTransformedInformation !== stockTransformInformation ||
            light.getAbsolutePosition !== stockAbsolutePosition
          )
            refresh = createOwnedTransformRefresh(receiverScales);
          let entry = candidatePool[candidateCount];
          if (!entry) {
            entry = {
              id,
              position,
              range: light.range,
              eligible: true,
              requiresShadow: false,
              shadowEligible: false,
            };
            candidatePool[candidateCount] = entry;
          } else {
            entry.id = id;
            entry.position = position;
            entry.range = light.range;
            entry.eligible = true;
            entry.requiresShadow = false;
            entry.shadowEligible = false;
          }
          candidates.push(entry);
          candidateCount++;
        }
        if (locals.length > 1)
          locals.sort((a, b) => (r.locals.get(a)! < r.locals.get(b)! ? -1 : 1));
        for (let i = 0; i < locals.length; i++)
          localIds.push(r.locals.get(locals[i])!);
        // Track whether local light positions/ranges changed since last frame (#766).
        const posLen = candidates.length * 4;
        let posChanged = s.prevLocalPos.length !== posLen;
        if (posChanged) s.prevLocalPos = new Float64Array(posLen);
        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          const k = i * 4;
          const x = c.position.x,
            y = c.position.y,
            z = c.position.z,
            rng = c.range;
          if (
            s.prevLocalPos[k] !== x ||
            s.prevLocalPos[k + 1] !== y ||
            s.prevLocalPos[k + 2] !== z ||
            s.prevLocalPos[k + 3] !== rng
          ) {
            s.prevLocalPos[k] = x;
            s.prevLocalPos[k + 1] = y;
            s.prevLocalPos[k + 2] = z;
            s.prevLocalPos[k + 3] = rng;
            posChanged = true;
          }
        }
        if (posChanged) s.lightPosVer++;
        for (const mesh of layouts.keys())
          if (!owners.has(mesh)) releaseLayout(mesh);
        const incBefore = s.includedVersion,
          excBefore = s.excludedVersion,
          maskBefore = s.maskVersion;
        let eligibility = prepareEligibility(enabled, s);
        if (eligibility) syncLocalLightIndex(locals, s);
        else s.localIndex.version = -1;
        if (
          !eligibility ||
          clamped.size > 0 ||
          evictedMembership ||
          incBefore !== s.includedVersion ||
          excBefore !== s.excludedVersion ||
          maskBefore !== s.maskVersion ||
          !sameLights(s.prevEnabled, enabled) ||
          !sameLights(s.prevGlobals, globals) ||
          !sameLights(s.prevLocals, locals) ||
          !sameLights(s.prevOther, other)
        ) {
          s.topologyVer++;
          r.revision++;
          s.prevEnabled = enabled.slice();
          s.prevGlobals = globals.slice();
          s.prevLocals = locals.slice();
          s.prevOther = other.slice();
        }
        const canSteadySkip = eligibility && !clamped.size && !layouts.size;
        const curTopologyVer = s.topologyVer;
        const curLightPosVer = s.lightPosVer;
        let proposals: ProposalTrie = {};
        for (const mesh of owners) {
          if (canSteadySkip) {
            const steady = s.meshSteady.get(mesh);
            if (
              steady &&
              steady.topologyVer === curTopologyVer &&
              steady.material === mesh.material &&
              steady.layerMask === mesh.layerMask &&
              (!steady.overflows ||
                (steady.lightPosVer === curLightPosVer &&
                  steady.fx === fx &&
                  steady.fy === fy &&
                  steady.fz === fz)) &&
              sameLights(mesh.lightSources, steady.lights)
            ) {
              continue;
            }
          }
          let visibleLimit: number;
          const meshMaterial = mesh.material;
          if (meshMaterial instanceof MultiMaterial) {
            contributionCaps.length = 0;
            const subs = meshMaterial.subMaterials;
            for (let i = 0; i < subs.length; i++) {
              const c = materialContributionCap(subs[i], limit);
              if (!contributionCaps.includes(c)) contributionCaps.push(c);
            }
            if (contributionCaps.length > 1) contributionCaps.sort(compareAsc);
            visibleLimit = contributionCaps.length
              ? contributionCaps[contributionCaps.length - 1]
              : 0;
          } else {
            const c = materialContributionCap(meshMaterial, limit);
            contributionCaps.length = 1;
            contributionCaps[0] = c;
            visibleLimit = c;
          }
          meshGlobals.length = 0;
          meshLocals.length = 0;
          meshLocalIds.length = 0;
          meshOther.length = 0;
          if (eligibility) {
            for (let i = 0; i < globals.length; i++) {
              const light = globals[i];
              if (eligibility(light, mesh)) meshGlobals.push(light);
            }
            const unrestricted = s.localIndex.unrestricted;
            const restricted = s.localIndex.byMesh.get(mesh);
            if (!restricted) {
              for (let i = 0; i < unrestricted.length; i++) {
                const idx = unrestricted[i];
                const light = locals[idx];
                if (eligibility(light, mesh)) {
                  meshLocals.push(light);
                  meshLocalIds.push(localIds[idx]);
                }
              }
            } else if (!unrestricted.length) {
              for (let i = 0; i < restricted.length; i++) {
                const idx = restricted[i];
                const light = locals[idx];
                if (eligibility(light, mesh)) {
                  meshLocals.push(light);
                  meshLocalIds.push(localIds[idx]);
                }
              }
            } else {
              let u = 0,
                rIdx = 0;
              while (u < unrestricted.length && rIdx < restricted.length) {
                const idx =
                  unrestricted[u] < restricted[rIdx]
                    ? unrestricted[u++]
                    : restricted[rIdx++];
                const light = locals[idx];
                if (eligibility(light, mesh)) {
                  meshLocals.push(light);
                  meshLocalIds.push(localIds[idx]);
                }
              }
              while (u < unrestricted.length) {
                const idx = unrestricted[u++];
                const light = locals[idx];
                if (eligibility(light, mesh)) {
                  meshLocals.push(light);
                  meshLocalIds.push(localIds[idx]);
                }
              }
              while (rIdx < restricted.length) {
                const idx = restricted[rIdx++];
                const light = locals[idx];
                if (eligibility(light, mesh)) {
                  meshLocals.push(light);
                  meshLocalIds.push(localIds[idx]);
                }
              }
            }
            for (let i = 0; i < other.length; i++) {
              const light = other[i];
              if (eligibility(light, mesh)) meshOther.push(light);
            }
          } else {
            for (let i = 0; i < globals.length; i++) {
              const light = globals[i];
              if (light.canAffectMesh(mesh)) meshGlobals.push(light);
            }
            for (let i = 0; i < locals.length; i++) {
              const light = locals[i];
              if (light.canAffectMesh(mesh)) {
                meshLocals.push(light);
                meshLocalIds.push(localIds[i]);
              }
            }
          }
          const prevIncumbents = previous.get(mesh);
          let capChanged = false;
          if (clamped.size > 0) {
            if (meshMaterial instanceof MultiMaterial) {
              const subs = meshMaterial.subMaterials;
              for (let i = 0; i < subs.length; i++) {
                const m = subs[i];
                if (isBudgetMaterial(m) && clamped.has(m)) {
                  capChanged = true;
                  break;
                }
              }
            } else if (
              isBudgetMaterial(meshMaterial) &&
              clamped.has(meshMaterial)
            ) {
              capChanged = true;
            }
          }
          // Steady-state zero-allocation fast path: when stock eligibility holds,
          // every eligible local fits inside the narrowest contribution cap, no
          // pending layout probe is active, and mesh.lightSources already matches.
          if (
            eligibility &&
            !capChanged &&
            !layouts.has(mesh) &&
            contributionCaps.length > 0 &&
            meshGlobals.length + meshLocals.length <= contributionCaps[0] &&
            sameConcatLights(
              mesh.lightSources,
              meshGlobals,
              meshLocals,
              meshOther,
            )
          ) {
            if (
              !sameAllFitIncumbents(
                prevIncumbents,
                contributionCaps,
                meshLocalIds,
              )
            ) {
              const nextIncumbents = new Map<number, ReadonlySet<string>>();
              const idSet = new Set(meshLocalIds);
              for (let ci = 0; ci < contributionCaps.length; ci++)
                nextIncumbents.set(contributionCaps[ci], idSet);
              previous.set(mesh, nextIncumbents);
            }
            s.meshSteady.set(mesh, {
              topologyVer: curTopologyVer,
              lightPosVer: curLightPosVer,
              material: meshMaterial,
              layerMask: mesh.layerMask,
              overflows: false,
              fx,
              fy,
              fz,
              lights: mesh.lightSources.slice(),
            });
            continue;
          }
          const slot = eligibility
            ? proposalSlot(
                proposals,
                meshGlobals,
                meshLocals,
                meshLocalIds,
                meshOther,
                contributionCaps,
                prevIncumbents,
              )
            : {};
          let proposal = slot.proposal;
          if (!proposal) {
            // A copy: a deferred reorder must keep its accepted incumbents.
            const incumbents = new Map(prevIncumbents);
            admitted.clear();
            admittedLights.length = 0;
            // A multi-material's smaller cap needs its own relevant prefix. Build
            // nested admitted sets, each stable until that prefix's membership changes.
            for (let ci = 0; ci < contributionCaps.length; ci++) {
              const cap = contributionCaps[ci];
              const slots = Math.max(
                0,
                cap - meshGlobals.length - admitted.size,
              );
              remaining.length = 0;
              remainingIds.clear();
              for (let i = 0; i < meshLocals.length; i++) {
                const lid = meshLocalIds[i];
                if (!admitted.has(lid)) {
                  remaining.push(meshLocals[i]);
                  remainingIds.add(lid);
                }
              }
              let selected: ReadonlySet<string>;
              if (remaining.length <= slots) {
                selected = remainingIds;
              } else {
                eligibleCandidates.length = 0;
                for (let i = 0; i < candidates.length; i++) {
                  const cand = candidates[i];
                  if (remainingIds.has(cand.id)) eligibleCandidates.push(cand);
                }
                const picked = selectLocalLights(
                  eligibleCandidates,
                  { focus },
                  "all",
                  incumbents.get(cap),
                ).selectedIds;
                const limited = new Set<string>();
                for (const id of picked) {
                  if (limited.size >= slots) break;
                  limited.add(id);
                }
                selected = limited;
              }
              // Camera relevance controls admission, never ordinal churn within an
              // unchanged set. Every fitting fixture therefore keeps the same slot.
              for (let i = 0; i < remaining.length; i++) {
                const light = remaining[i];
                const lid = r.locals.get(light)!;
                if (selected.has(lid)) {
                  admitted.add(lid);
                  admittedLights.push(light);
                }
              }
              incumbents.set(cap, new Set(admitted));
            }
            for (const cap of incumbents.keys())
              if (!contributionCaps.includes(cap)) incumbents.delete(cap);
            const next: Light[] = [];
            for (let i = 0; i < meshGlobals.length; i++)
              next.push(meshGlobals[i]);
            for (let i = 0; i < admittedLights.length; i++)
              next.push(admittedLights[i]);
            for (let i = 0; i < meshLocals.length; i++)
              if (!admitted.has(meshLocalIds[i])) next.push(meshLocals[i]);
            // Unknown "other" callbacks originally run after local selection.
            // Preserve that order because they may mutate focus or candidate data.
            if (eligibility) {
              for (let i = 0; i < meshOther.length; i++)
                next.push(meshOther[i]);
            } else {
              for (let i = 0; i < other.length; i++) {
                const light = other[i];
                if (light.canAffectMesh(mesh)) next.push(light);
              }
            }
            proposal = { next, incumbents };
            slot.proposal = proposal;
          }
          const { next, incumbents } = proposal;
          const old = mesh.lightSources;
          if (!capChanged && sameLights(old, next)) {
            if (prevIncumbents !== incumbents) previous.set(mesh, incumbents);
            const layout = layouts.get(mesh);
            if (layout) {
              let adopted = ++layout.waited > LAYOUT_PROBE_HOLD;
              if (!adopted) {
                adopted = true;
                for (let pi = 0; pi < layout.probes.length; pi++) {
                  const { source, probe } = layout.probes[pi];
                  const wrappers = source._drawWrappers;
                  let found = false;
                  for (let wi = 0; wi < wrappers.length; wi++) {
                    if (wrappers[wi]?.effect === probe.effect) {
                      found = true;
                      break;
                    }
                  }
                  if (!found) {
                    adopted = false;
                    break;
                  }
                }
              }
              if (adopted) releaseLayout(mesh);
            }
            if (eligibility && !layouts.has(mesh)) {
              s.meshSteady.set(mesh, {
                topologyVer: curTopologyVer,
                lightPosVer: curLightPosVer,
                material: meshMaterial,
                layerMask: mesh.layerMask,
                overflows:
                  !contributionCaps.length ||
                  meshGlobals.length + meshLocals.length > contributionCaps[0],
                fx,
                fy,
                fz,
                lights: old.slice(),
              });
            }
            continue;
          }
          const visibleOld = Math.min(old.length, visibleLimit);
          const visibleNext = Math.min(next.length, visibleLimit);
          let effectiveChanged = capChanged || visibleOld !== visibleNext;
          for (let i = 0; !effectiveChanged && i < visibleOld; i++)
            effectiveChanged = old[i] !== next[i];
          // Only a reorder of the receiver's own lights can wait, and only while
          // a linked shader is drawing them. A changed cap needs its new shader
          // whatever order those lights are bound in.
          let isReorder =
            effectiveChanged && !capChanged && old.length === next.length;
          if (isReorder) {
            for (let i = 0; i < next.length; i++) {
              if (!old.includes(next[i])) {
                isReorder = false;
                break;
              }
            }
          }
          if (isReorder) {
            let hasReadyEffect = false;
            const subMeshes = mesh.subMeshes;
            if (subMeshes) {
              for (let si = 0; !hasReadyEffect && si < subMeshes.length; si++) {
                const wrappers = subMeshes[si]._drawWrappers;
                for (let wi = 0; wi < wrappers.length; wi++) {
                  if (wrappers[wi]?.effect?.isReady()) {
                    hasReadyEffect = true;
                    break;
                  }
                }
              }
            }
            if (hasReadyEffect) {
              const ready = layoutReady(mesh, next, visibleLimit);
              // Shader preparation may run custom material/plugin callbacks.
              // Discard proposals and reread eligibility before visiting a peer.
              eligibility = prepareEligibility(enabled, s);
              if (eligibility) syncLocalLightIndex(locals, s);
              proposals = {};
              if (!ready) continue;
              const layout = layouts.get(mesh)!;
              layout.committed = true;
              layout.waited = 0;
            }
          }
          previous.set(mesh, incumbents);
          old.length = next.length;
          for (let i = 0; i < next.length; i++) old[i] = next[i];
          r.revision++;
          if (effectiveChanged) {
            const owned = ownedDirtyHooks(mesh);
            mesh._markSubMeshesAsLightDirty();
            if (!owned) {
              eligibility = prepareEligibility(enabled, s);
              if (eligibility) syncLocalLightIndex(locals, s);
              proposals = {};
            }
            changed = true;
          }
        }
        // Capture flat steady-state cache for the next frame's O(lights + owners) fast path.
        if (
          !reentrant &&
          eligibility &&
          !layouts.size &&
          !pendingCaps.size &&
          !nonPbrCapDirty &&
          usesRev !== undefined
        ) {
          s.prevEnabledStates.length = enabled.length;
          let statesOk = true;
          for (let i = 0; i < enabled.length; i++) {
            const st = membership.get(enabled[i]!);
            if (!st) {
              statesOk = false;
              break;
            }
            s.prevEnabledStates[i] = st;
          }
          if (statesOk) {
            const list = s.steadyOwners;
            let len = 0;
            let hasOverflow = false;
            let allHaveSteady = true;
            for (const mesh of owners) {
              const mat = mesh.material;
              const subsSnap =
                mat instanceof MultiMaterial
                  ? mat.subMaterials.slice()
                  : undefined;
              const st = s.meshSteady.get(mesh);
              if (!st || st.topologyVer !== curTopologyVer) {
                allHaveSteady = false;
                break;
              }
              if (st.overflows) hasOverflow = true;
              let rec = list[len];
              if (!rec) {
                rec = {
                  mesh,
                  material: mat,
                  subMaterials: subsSnap,
                  layerMask: mesh.layerMask,
                  overflows: st.overflows,
                  lights: st.lights,
                };
                list[len] = rec;
              } else {
                rec.mesh = mesh;
                rec.material = mat;
                rec.subMaterials = subsSnap;
                rec.layerMask = mesh.layerMask;
                rec.overflows = st.overflows;
                rec.lights = st.lights;
              }
              len++;
            }
            list.length = len;
            if (allHaveSteady) {
              s.steadyValid = true;
              s.steadyUsesRef = uses;
              s.steadyUsesRev = usesRev;
              s.steadyRegistryVer = r.registryVersion;
              s.steadyHasOverflow = hasOverflow;
              s.steadyFx = fx;
              s.steadyFy = fy;
              s.steadyFz = fz;
            }
          }
        }
        return changed;
      } finally {
        if (ranFullPass) clearTransientScratch(s);
        if (!reentrant) inUpdate = false;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      activeControllers.delete(scene);
      clearTransientScratch(scratch);
      scratch.candidatePool.length = 0;
      scratch.membership.clear();
      scratch.localIndex.localsSnapshot.length = 0;
      scratch.localIndex.unrestricted.length = 0;
      scratch.localIndex.byMesh.clear();
      scratch.localIndex.version = -1;
      scratch.prevEnabledStates.length = 0;
      scratch.steadyOwners.length = 0;
      scratch.steadyValid = false;
      scratch.steadyUsesRef = undefined;
      for (const mesh of [...layouts.keys()]) releaseLayout(mesh);
      scene.onNewMaterialAddedObservable.remove(newMaterial);
      scene.onMaterialRemovedObservable.remove(removedMaterial);
      Material.OnEventObservable.remove(createdMaterial);
      for (const restore of [...guards.values()]) restore();
      // Lights own their registration lifetime. Replacing a policy must not
      // erase still-live globals or another view's independently owned lamps.
      scene.onDisposeObservable.remove(disposal);
    },
  };
  const disposal = scene.onDisposeObservable.addOnce(() => owner.dispose());
  return owner;
}
