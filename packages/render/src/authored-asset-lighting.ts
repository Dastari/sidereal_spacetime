import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Light } from "@babylonjs/core/Lights/light";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ManagedLocalLight } from "./local-light-budget";
import { registerLocalPbrLight } from "./pbr-light-budget";
import { createReusableOwnedTransformRefresh } from "./shadow-transform-refresh";

export type AssetEmission = { factor: readonly number[]; strength: number };
export type AssetLightSocket = {
  id: string;
  /** Same glTF Y-up coordinates as the source mesh. */
  position: readonly number[];
  color: readonly number[];
  intensity: number;
  range: number;
  direction?: readonly number[];
  angle?: number;
};
export type AuthoredAssetLighting = {
  id: string;
  sha256: string;
  emissions: Readonly<Record<string, AssetEmission>>;
  sockets: readonly AssetLightSocket[];
};

const vector3 = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));

/** Source pins are identity; asset and placement names have no renderer policy. */
export function readAuthoredAssetLighting(input: unknown) {
  const value = input as { schema?: string; assets?: AuthoredAssetLighting[] };
  if (
    value?.schema !== "authored-asset-lighting/v1" ||
    !Array.isArray(value.assets)
  )
    throw Error("Invalid authored asset lighting descriptor");
  const result = new Map<string, AuthoredAssetLighting>();
  for (const asset of value.assets) {
    if (!/^[a-f0-9]{64}$/.test(asset.sha256) || result.has(asset.sha256))
      throw Error("Invalid or duplicate lighting asset pin");
    for (const emission of Object.values(asset.emissions))
      if (
        !vector3(emission.factor) ||
        emission.factor.some((n) => n < 0 || n > 1) ||
        !Number.isFinite(emission.strength) ||
        emission.strength < 0
      )
        throw Error("Invalid authored asset emission");
    const ids = new Set<string>();
    if (!Array.isArray(asset.sockets) || asset.sockets.length > 2)
      throw Error("Invalid authored asset socket count");
    for (const socket of asset.sockets) {
      if (
        !socket.id ||
        ids.has(socket.id) ||
        !vector3(socket.position) ||
        !vector3(socket.color) ||
        socket.color.some((n: number) => n < 0 || n > 1) ||
        !Number.isFinite(socket.intensity) ||
        socket.intensity < 0 ||
        socket.intensity > 2 ||
        !Number.isFinite(socket.range) ||
        socket.range <= 0 ||
        socket.range > 3
      )
        throw Error("Invalid authored asset light socket");
      ids.add(socket.id);
      if (
        socket.direction &&
        (!vector3(socket.direction) ||
          Math.hypot(...socket.direction) < 1e-6 ||
          !Number.isFinite(socket.angle) ||
          socket.angle! <= 0 ||
          socket.angle! > Math.PI)
      )
        throw Error("Invalid authored socket cone");
    }
    result.set(asset.sha256, asset);
  }
  return result;
}

/** Continuous, hue-preserving common compositor rolloff; physical materials retain source radiance. */
export function authoredHaloColor(
  color: { r: number; g: number; b: number },
  strength: number,
) {
  const r = Math.max(0, color.r * strength * 0.85);
  const g = Math.max(0, color.g * strength * 0.85);
  const b = Math.max(0, color.b * strength * 0.85);
  const peak = Math.max(r, g, b);
  const response = peak <= 1 ? peak : 1 + (3 * (peak - 1)) / (3 + peak - 1);
  const scale = peak > 0 ? response / peak : 0;
  return [r * scale, g * scale, b * scale];
}

type RegisteredSource = {
  light: PointLight | SpotLight;
  parent: TransformNode;
  intensity: number;
  apply: ManagedLocalLight["apply"];
  desired: boolean;
  eligible: boolean;
  settling: boolean;
  enabled: () => boolean;
  entry: {
    id: string;
    position: { x: number; y: number; z: number };
    range: number;
    eligible: boolean;
    requiresShadow: false;
    shadowEligible: false;
    apply: ManagedLocalLight["apply"];
  };
};
const registries = new WeakMap<Scene, Map<string, RegisteredSource>>();
const scratchWorldPosition = Vector3.Zero();
const scratchBoundsClamp = Vector3.Zero();

const CLUSTER_MAX_DISTANCE = 3.2;
const CLUSTER_MAX_RADIUS = 2.75;
const CLUSTER_COLOR_TOLERANCE = 0.16;
const CLUSTER_MAX_RANGE = 3;
const CLUSTER_MAX_INTENSITY = 2;
const SETTLE_EPSILON = 1e-3;

function primaryReceiverKey(receivers: readonly AbstractMesh[]): string {
  const nonFloor: number[] = [];
  for (let i = 0; i < receivers.length; i++) {
    const mesh = receivers[i];
    if (mesh.metadata?.role !== "floor") nonFloor.push(mesh.uniqueId);
  }
  const ids = nonFloor.length ? nonFloor : receivers.map((m) => m.uniqueId);
  ids.sort((a, b) => a - b);
  let key = "";
  for (let i = 0; i < ids.length; i++) {
    if (i > 0 && ids[i] === ids[i - 1]) continue;
    key += (key ? "," : "") + ids[i];
  }
  return key;
}

function meshIntersectsLocalSphere(
  mesh: AbstractMesh,
  parent: TransformNode,
  center: Vector3,
  radius: number,
): boolean {
  if (mesh.isDisposed()) return false;
  // Preserve placeholder / zero-vertex meshes and meshes in a different local frame.
  if (mesh.getTotalVertices() === 0 || mesh.parent !== parent) return true;
  const box = mesh.getBoundingInfo().boundingBox;
  Vector3.ClampToRef(center, box.minimum, box.maximum, scratchBoundsClamp);
  return Vector3.DistanceSquared(center, scratchBoundsClamp) <= radius * radius;
}

type PendingPointSocket = {
  id: string;
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  range: number;
  primaryKey: string;
  receivers: readonly AbstractMesh[];
};

type PointCluster = {
  id: string;
  primaryKey: string;
  members: PendingPointSocket[];
  weightSum: number;
  cx: number;
  cy: number;
  cz: number;
  r: number;
  g: number;
  b: number;
  maxIntensity: number;
  maxRange: number;
};

function clusterPointSockets(
  sockets: readonly PendingPointSocket[],
): PointCluster[] {
  const clusters: PointCluster[] = [];
  const maxDistSq = CLUSTER_MAX_DISTANCE * CLUSTER_MAX_DISTANCE;
  const maxRadSq = CLUSTER_MAX_RADIUS * CLUSTER_MAX_RADIUS;
  for (let i = 0; i < sockets.length; i++) {
    const s = sockets[i];
    const w = Math.max(1e-3, s.intensity);
    let best: PointCluster | undefined;
    let bestD2 = maxDistSq;
    for (let c = 0; c < clusters.length; c++) {
      const cluster = clusters[c];
      if (cluster.primaryKey !== s.primaryKey) continue;
      if (
        Math.abs(cluster.r - s.r) > CLUSTER_COLOR_TOLERANCE ||
        Math.abs(cluster.g - s.g) > CLUSTER_COLOR_TOLERANCE ||
        Math.abs(cluster.b - s.b) > CLUSTER_COLOR_TOLERANCE
      )
        continue;
      const dx = s.x - cluster.cx;
      const dy = s.y - cluster.cy;
      const dz = s.z - cluster.cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > bestD2) continue;
      const totalW = cluster.weightSum + w;
      const ncx = (cluster.cx * cluster.weightSum + s.x * w) / totalW;
      const ncy = (cluster.cy * cluster.weightSum + s.y * w) / totalW;
      const ncz = (cluster.cz * cluster.weightSum + s.z * w) / totalW;
      if ((s.x - ncx) ** 2 + (s.y - ncy) ** 2 + (s.z - ncz) ** 2 > maxRadSq)
        continue;
      let fits = true;
      for (let m = 0; m < cluster.members.length; m++) {
        const member = cluster.members[m];
        if (
          (member.x - ncx) ** 2 +
            (member.y - ncy) ** 2 +
            (member.z - ncz) ** 2 >
          maxRadSq
        ) {
          fits = false;
          break;
        }
      }
      if (fits) {
        bestD2 = d2;
        best = cluster;
      }
    }
    if (best) {
      const totalW = best.weightSum + w;
      best.cx = (best.cx * best.weightSum + s.x * w) / totalW;
      best.cy = (best.cy * best.weightSum + s.y * w) / totalW;
      best.cz = (best.cz * best.weightSum + s.z * w) / totalW;
      best.r = (best.r * best.weightSum + s.r * w) / totalW;
      best.g = (best.g * best.weightSum + s.g * w) / totalW;
      best.b = (best.b * best.weightSum + s.b * w) / totalW;
      best.weightSum = totalW;
      if (s.intensity > best.maxIntensity) best.maxIntensity = s.intensity;
      if (s.range > best.maxRange) best.maxRange = s.range;
      best.members.push(s);
    } else {
      clusters.push({
        id: s.id,
        primaryKey: s.primaryKey,
        members: [s],
        weightSum: w,
        cx: s.x,
        cy: s.y,
        cz: s.z,
        r: s.r,
        g: s.g,
        b: s.b,
        maxIntensity: s.intensity,
        maxRange: s.range,
      });
    }
  }
  return clusters;
}

const sharedParentEnabled = new Map<unknown, boolean>();
let lastAssetParent: unknown = null;
let lastAssetParentEnabled = true;
function isNodeParentEnabled(parent: AbstractMesh["parent"]): boolean {
  if (!parent) return true;
  if (parent === lastAssetParent) return lastAssetParentEnabled;
  let cached = sharedParentEnabled.get(parent);
  if (cached === undefined) {
    cached = parent.isEnabled();
    sharedParentEnabled.set(parent, cached);
  }
  lastAssetParent = parent;
  lastAssetParentEnabled = cached;
  return cached;
}

function hasVisibleReceiver(meshes: readonly AbstractMesh[]): boolean {
  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    if (
      m.isVisible &&
      !m.isDisposed() &&
      m.isEnabled(false) &&
      isNodeParentEnabled(m.parent)
    )
      return true;
  }
  return false;
}

function registry(scene: Scene) {
  let entries = registries.get(scene);
  if (!entries) {
    entries = new Map();
    registries.set(scene, entries);
  }
  return entries;
}

const budgetedLights = new WeakSet<Light>();
/** Lamps in rooms a visitor is not shown. The shared budget must not spend a light on them. */
const hiddenLights = new WeakSet<Light>();
/** A powered machine must not relight a room while the visitor's cover is closed. */
export const lightHiddenByRoom = (light: Light) => hiddenLights.has(light);
/** Returns false for a light this module does not switch; its owner must do it. */
export function hideAssetLight(light: Light, hidden: boolean): boolean {
  if (hidden) hiddenLights.add(light);
  else hiddenLights.delete(light);
  return budgetedLights.has(light);
}

// Keep determinant history across pictures, but check each ancestry anew.
const socketScales = new WeakMap<Node, number>();
const socketRefresh = createReusableOwnedTransformRefresh(socketScales);

/** Append authored light candidates directly into `out` without per-frame array/Set allocations. */
export function collectAuthoredAssetLightSources(
  scene: Scene,
  allowed: boolean,
  out: ManagedLocalLight[],
): void {
  const entries = registries.get(scene);
  if (!entries || !entries.size) return;
  if (sharedParentEnabled.size > 0) sharedParentEnabled.clear();
  lastAssetParent = null;
  lastAssetParentEnabled = true;
  socketRefresh.reset();
  for (const source of entries.values()) {
    const { light, parent } = source;
    const eligible =
      allowed &&
      source.enabled() &&
      isNodeParentEnabled(parent) &&
      !light.isDisposed() &&
      !hiddenLights.has(light) &&
      hasVisibleReceiver(light.includedOnlyMeshes);
    source.eligible = eligible;
    const entry = source.entry;
    if (eligible) {
      socketRefresh.run(parent);
      Vector3.TransformCoordinatesToRef(
        light.position,
        parent.getWorldMatrix(),
        scratchWorldPosition,
      );
      entry.position.x = scratchWorldPosition.x;
      entry.position.y = scratchWorldPosition.y;
      entry.position.z = scratchWorldPosition.z;
    }
    entry.range = light.range;
    entry.eligible = eligible;
    out.push(entry);
  }
}

/** Called by the existing scene budget; no private selection or camera priority. */
export function getAuthoredAssetLightSources(
  scene: Scene,
  allowed = true,
): ManagedLocalLight[] {
  const result: ManagedLocalLight[] = [];
  collectAuthoredAssetLightSources(scene, allowed, result);
  return result;
}

export type AssetLightingPlacement = {
  id: string;
  /** Source glTF point to renderer local matrix: exactly the accepted geometry matrix. */
  matrix: readonly number[];
  asset: AuthoredAssetLighting;
  receivers: AbstractMesh[];
};

/** One object-owned node, bounded source sockets, common budget and parent lifecycle. */
export function createAuthoredAssetLighting(
  scene: Scene,
  parent: TransformNode,
  placements: readonly AssetLightingPlacement[],
) {
  const nodes: TransformNode[] = [],
    lights: (PointLight | SpotLight)[] = [],
    sources: RegisteredSource[] = [];
  let enabled = true;
  let settlingCount = 0;
  const entries = registry(scene);
  const ownerPrefix = parent.metadata?.partId ?? `instance:${parent.uniqueId}`;
  const seenIds = new Set<string>();
  const registerSocketLight = (
    id: string,
    light: PointLight | SpotLight,
    lightParent: TransformNode,
    color: Color3,
    intensity: number,
    range: number,
    receivers: AbstractMesh[],
  ) => {
    light.parent = lightParent;
    light.diffuse = color;
    light.specular = Color3.Black();
    light.range = range;
    light.falloffType = Light.FALLOFF_STANDARD;
    light.radius = 0.06;
    light.intensity = intensity;
    light.shadowEnabled = false;
    light.includedOnlyMeshes = receivers;
    light.setEnabled(false);
    budgetedLights.add(light);
    const apply: ManagedLocalLight["apply"] = ({ enabled: selected }) => {
      if (light.isDisposed()) return;
      selected = selected && source.eligible;
      source.desired = selected;
      if (!selected) {
        if (source.settling) {
          source.settling = false;
          settlingCount--;
        }
        if (light.isEnabled(false)) light.setEnabled(false);
        light.intensity = 0;
      } else if (!light.isEnabled(false)) {
        light.intensity = 0;
        light.setEnabled(true);
        if (!source.settling) {
          source.settling = true;
          settlingCount++;
        }
      } else if (
        !source.settling &&
        Math.abs(source.intensity - light.intensity) > SETTLE_EPSILON
      ) {
        source.settling = true;
        settlingCount++;
      }
    };
    const source: RegisteredSource = {
      light,
      parent: lightParent,
      intensity,
      desired: false,
      eligible: false,
      settling: false,
      enabled: () => enabled,
      apply,
      entry: {
        id,
        position: { x: 0, y: 0, z: 0 },
        range,
        eligible: false,
        requiresShadow: false,
        shadowEligible: false,
        apply,
      },
    };
    entries.set(id, source);
    registerLocalPbrLight(light, id);
    light.onDisposeObservable.addOnce(() => {
      if (source.settling) {
        source.settling = false;
        settlingCount--;
      }
      entries.delete(id);
    });
    lights.push(light);
    sources.push(source);
  };

  // Spatially cluster co-located/adjacent identical-color non-directional PointLight
  // sockets across multi-placement rigs while preserving room/receiver isolation.
  const canClusterPoints = placements.length > 1;
  const pendingPoints: PendingPointSocket[] = [];
  for (const placement of placements) {
    if (!placement.asset.sockets.length) continue;
    const matrix = Matrix.FromArray(Array.from(placement.matrix));
    let node: TransformNode | undefined;
    const ensureNode = () => {
      if (node) return node;
      node = new TransformNode(
        `asset-lighting:${parent.uniqueId}:${placement.id}`,
        scene,
      );
      node.parent = parent;
      node.rotationQuaternion = new Quaternion();
      matrix.decompose(node.scaling, node.rotationQuaternion, node.position);
      nodes.push(node);
      return node;
    };
    for (const socket of placement.asset.sockets) {
      const id = `${ownerPrefix}:${placement.id}:${socket.id}`;
      if (entries.has(id) || seenIds.has(id))
        throw Error("Duplicate authored asset light owner");
      seenIds.add(id);
      if (socket.direction || !canClusterPoints) {
        const host = ensureNode();
        const position = Vector3.FromArray(Array.from(socket.position));
        const light = socket.direction
          ? new SpotLight(
              id,
              position,
              Vector3.FromArray(Array.from(socket.direction)).normalize(),
              socket.angle!,
              1,
              scene,
            )
          : new PointLight(id, position, scene);
        registerSocketLight(
          id,
          light,
          host,
          Color3.FromArray(Array.from(socket.color)),
          socket.intensity,
          socket.range,
          placement.receivers,
        );
      } else {
        const localPos = Vector3.TransformCoordinates(
          Vector3.FromArray(Array.from(socket.position)),
          matrix,
        );
        pendingPoints.push({
          id,
          x: localPos.x,
          y: localPos.y,
          z: localPos.z,
          r: socket.color[0],
          g: socket.color[1],
          b: socket.color[2],
          intensity: socket.intensity,
          range: socket.range,
          primaryKey: primaryReceiverKey(placement.receivers),
          receivers: placement.receivers,
        });
      }
    }
  }
  if (pendingPoints.length) {
    const clusters = clusterPointSockets(pendingPoints);
    for (let i = 0; i < clusters.length; i++) {
      const cluster = clusters[i];
      const position = new Vector3(cluster.cx, cluster.cy, cluster.cz);
      let range = cluster.maxRange;
      let intensity = cluster.maxIntensity;
      let receivers: AbstractMesh[];
      if (cluster.members.length === 1) {
        const member = cluster.members[0];
        receivers = member.receivers.filter((mesh) =>
          meshIntersectsLocalSphere(mesh, parent, position, range + 0.25),
        );
      } else {
        let maxSpread = 0;
        for (let m = 0; m < cluster.members.length; m++) {
          const member = cluster.members[m];
          const d = Math.hypot(
            member.x - cluster.cx,
            member.y - cluster.cy,
            member.z - cluster.cz,
          );
          if (d > maxSpread) maxSpread = d;
        }
        range = Math.min(
          CLUSTER_MAX_RANGE,
          cluster.maxRange + 0.55 * maxSpread,
        );
        intensity = Math.min(
          CLUSTER_MAX_INTENSITY,
          cluster.maxIntensity * (1 + 0.16 * Math.log2(cluster.members.length)),
        );
        const uniqueReceivers = new Set<AbstractMesh>();
        for (let m = 0; m < cluster.members.length; m++) {
          const list = cluster.members[m].receivers;
          for (let r = 0; r < list.length; r++) {
            const mesh = list[r];
            if (
              !uniqueReceivers.has(mesh) &&
              meshIntersectsLocalSphere(mesh, parent, position, range + 0.25)
            )
              uniqueReceivers.add(mesh);
          }
        }
        receivers = [...uniqueReceivers];
      }
      const light = new PointLight(cluster.id, position, scene);
      registerSocketLight(
        cluster.id,
        light,
        parent,
        new Color3(cluster.r, cluster.g, cluster.b),
        intensity,
        range,
        receivers,
      );
    }
  }
  // Soft-start selected contribution only; never retain unselected lights beyond the budget.
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!enabled || settlingCount <= 0) return;
    const dt = Math.min(
      0.05,
      Math.max(0, scene.getEngine().getDeltaTime() / 1000),
    );
    const alpha = 1 - Math.exp(-dt / 0.15);
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (!source.settling) continue;
      if (!source.desired || source.light.isDisposed()) {
        source.settling = false;
        settlingCount--;
        continue;
      }
      const next =
        source.light.intensity +
        (source.intensity - source.light.intensity) * alpha;
      if (Math.abs(source.intensity - next) <= SETTLE_EPSILON) {
        source.light.intensity = source.intensity;
        source.settling = false;
        settlingCount--;
      } else {
        source.light.intensity = next;
      }
    }
  });
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    scene.onBeforeRenderObservable.remove(observer);
    for (let i = 0; i < lights.length; i++) lights[i].dispose();
    for (let i = 0; i < nodes.length; i++) nodes[i].dispose();
  };
  parent.onDisposeObservable.addOnce(dispose);
  return {
    lights,
    setEnabled(value: boolean) {
      enabled = value;
      if (!value)
        for (let i = 0; i < sources.length; i++)
          sources[i].apply({ enabled: false, shadowEnabled: false });
    },
    dispose,
  };
}
