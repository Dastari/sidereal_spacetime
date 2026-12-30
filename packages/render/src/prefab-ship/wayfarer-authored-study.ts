import { originalCoolingJoint } from "../power-parts";
import { sensorPart } from "../sensor-motion";
import { primeCombatPick } from "../combat-pick";
import {
  joinVertexPaints,
  paintedGeometry,
  type VertexPaint,
} from "../vertex-paint";
import { steps } from "../steps";
import { shieldPart } from "../shield-motion";
import { batteryDisplay, isChargeLamp } from "./store-lights";
import { paintFamily, plainSurface, type PaintSpan } from "./ship-palette";
import { ShipFinishes, solidFinish, solidKey } from "./ship-finishes";
import { takesCoating } from "./orbital-surface";
import { registerOwnedShadowCasterBank } from "../shadow-transform-refresh";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AuthoredAssetLighting } from "../authored-asset-lighting";
/** Private intact authored-kit trial. No catalog, collision or damage integration. */
import type { Scene } from "@babylonjs/core/scene";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "../gltf2-loader";
import {
  allOrDispose,
  assetSha256,
  isVerifiedImmutableAsset,
} from "../asset-digest";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { appendTransformed, meshGeometry, type MergeGroup } from "./batch";
import { GLTF_TO_ZUP, multiply, prefabFrameMatrix, type Mat4 } from "./frames";
import {
  applySurfaceFinish,
  SURFACE_FAMILIES,
  type SurfaceFamily,
} from "../molded-plastic";
import { plasmaLamp } from "../gun-kit/pieces";
import {
  shieldEmitterSurface,
  solarCellColour,
} from "@sidereal/content/ship-component-paint";
import { isRotor, reactorMount } from "../orbital-motion";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { prepareShipGlass } from "./ship-glass";
import { createCompactMesh } from "../compact-geometry";
import { setMeshRole } from "../mesh-roles";
import type { ShipSurfaces } from "../surface/ship-surfaces";

/** Geometry diagnostics use the authored role, including fixed furniture. */
export const isAuthoredEquipmentRole = (role: unknown) =>
  role === "room-content" || role === "equipment" || role === "cargo";

type JsonObject = Record<string, unknown>;
export interface AuthoredPieceInput {
  id: string;
  file: string;
  sha256: string;
  triangles: number;
  frame: "piece-local" | "ship-node-baked";
}
export interface AuthoredInstanceInput {
  object: string;
  piece: string;
  role: string;
  /** Authoring column-vector matrix, selected at true prop scale. */
  matrix: readonly (readonly number[])[];
}
export interface AuthoredPaletteInput {
  family: string;
  /** Theme mutation is a rendering policy, even when initial colours match. */
  sourceSlotName?: string;
}
const themeSlots = [
  "primary",
  "secondary",
  "accent",
  "trim",
  "dark",
  "metal",
  "emit_a",
  "emit_b",
] as const;
/** Match the actual template mutation policy; Blender aliases without a palette
 * slot mapping must not inherit the base material's later theme edits. */
export function authoredThemeSlot(
  name: string,
  palette: Readonly<Record<string, AuthoredPaletteInput>>,
) {
  // Optical glass and exposed cartridge cases keep their material colour.
  if (/^(emit_a@gunOptic|trim@feed)/.test(name)) return;
  const slot = palette[name]?.sourceSlotName ?? name.split(/[@~]/)[0];
  return themeSlots.find((candidate) => candidate === slot);
}

export interface AuthoredRange {
  object: string;
  piece: string;
  role: string;
  material: string;
  indexStart: number;
  indexCount: number;
}

function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid authored GLB object");
  return value as JsonObject;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw Error("Invalid authored GLB array");
  return value;
}
function integer(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0)
    throw Error("Invalid authored GLB index");
  return value as number;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  const encoded = JSON.stringify(value);
  if (encoded === undefined)
    throw Error("Invalid authored material identity value");
  return encoded;
}

/** Matrices supplied by the study are column-vector rows, unlike Babylon Matrix.m. */
export function authoredInstanceMatrix(
  frame: AuthoredPieceInput["frame"],
  authorMatrix: readonly (readonly number[])[],
  origin: readonly [number, number],
): Mat4 {
  if (
    authorMatrix.length !== 4 ||
    authorMatrix.some(
      (r) => r.length !== 4 || r.some((v) => !Number.isFinite(v)),
    )
  )
    throw Error("Invalid authored placement matrix");
  const placement = Array.from(
    { length: 16 },
    (_, i) => authorMatrix[i % 4][Math.floor(i / 4)],
  );
  const converted =
    frame === "ship-node-baked"
      ? GLTF_TO_ZUP
      : multiply(GLTF_TO_ZUP, placement);
  return multiply(converted, prefabFrameMatrix(origin));
}

export interface AuthoredGlbDocument {
  json: JsonObject;
  binary: Uint8Array;
}
function parseAuthoredGlbStructure(bytes: Uint8Array): AuthoredGlbDocument {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length < 28 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length
  )
    throw Error("Invalid authored GLB header");
  const length = view.getUint32(12, true),
    end = 20 + length;
  if (
    view.getUint32(16, true) !== 0x4e4f534a ||
    end + 8 > bytes.length ||
    view.getUint32(end + 4, true) !== 0x004e4942 ||
    end + 8 + view.getUint32(end, true) !== bytes.length
  )
    throw Error("Invalid authored GLB chunks");
  const json = object(
    JSON.parse(new TextDecoder().decode(bytes.subarray(20, end))),
  );
  const binary = bytes.subarray(end + 8);
  if (
    array(json.buffers).length !== 1 ||
    object(array(json.buffers)[0]).uri !== undefined
  )
    throw Error("External authored buffer unsupported");
  return { json, binary };
}

/** Verified GLB bytes remain the source of material/embedded-image identity. */
export function readAuthoredGlb(
  bytes: Uint8Array,
  expected: string,
): AuthoredGlbDocument {
  if (
    !/^[a-f0-9]{64}$/.test(expected) ||
    bytesToHex(sha256(bytes)) !== expected
  )
    throw Error("Authored GLB hash mismatch");
  return parseAuthoredGlbStructure(bytes);
}

async function readAuthoredGlbAsync(
  bytes: Uint8Array,
  expected: string,
): Promise<AuthoredGlbDocument> {
  if (
    !/^[a-f0-9]{64}$/.test(expected) ||
    (await assetSha256(bytes)) !== expected
  )
    throw Error("Authored GLB hash mismatch");
  return parseAuthoredGlbStructure(bytes);
}

const documentImageDigests = new WeakMap<
  AuthoredGlbDocument,
  Map<number, string>
>();
const materialIdentityDigests = new Map<string, string>();
const MAX_MATERIAL_IDENTITY_DIGESTS = 4096;

export async function precomputeDocumentImageDigests(
  document: AuthoredGlbDocument,
): Promise<void> {
  const { json, binary } = document;
  if (!Array.isArray(json.images) || !json.images.length) return;
  if (!Array.isArray(json.bufferViews)) return;
  const tasks: Promise<readonly [number, string] | undefined>[] = [];
  for (let i = 0; i < json.images.length; i++) {
    const rawImage = json.images[i];
    if (!rawImage || typeof rawImage !== "object" || Array.isArray(rawImage))
      continue;
    const image = rawImage as JsonObject;
    if (
      image.uri !== undefined ||
      typeof image.mimeType !== "string" ||
      !Number.isInteger(image.bufferView)
    )
      continue;
    const bvIndex = image.bufferView as number;
    const rawRange = json.bufferViews[bvIndex];
    if (!rawRange || typeof rawRange !== "object" || Array.isArray(rawRange))
      continue;
    const range = rawRange as JsonObject;
    const start = range.byteOffset === undefined ? 0 : range.byteOffset;
    const length = range.byteLength;
    if (
      range.buffer !== 0 ||
      !Number.isInteger(start) ||
      (start as number) < 0 ||
      !Number.isInteger(length) ||
      (length as number) < 0 ||
      (start as number) + (length as number) > binary.length
    )
      continue;
    const slice = binary.subarray(
      start as number,
      (start as number) + (length as number),
    );
    tasks.push(assetSha256(slice).then((hex) => [i, hex] as const));
  }
  if (!tasks.length) return;
  const entries = await Promise.all(tasks);
  let cache = documentImageDigests.get(document);
  if (!cache) {
    cache = new Map();
    documentImageDigests.set(document, cache);
  }
  for (const entry of entries) if (entry) cache.set(entry[0], entry[1]);
}

export function authoredMaterialIdentity(
  document: AuthoredGlbDocument,
  definition: JsonObject,
  family: SurfaceFamily,
): string {
  const { json, binary } = document;
  const expand = (value: unknown, key = ""): unknown => {
    if (Array.isArray(value)) return value.map((v) => expand(v));
    if (!value || typeof value !== "object") return value;
    const record = object(value);
    if (key.endsWith("Texture") && record.index !== undefined) {
      const texture = object(array(json.textures)[integer(record.index)]);
      const imageIndex = integer(texture.source);
      const image = object(array(json.images)[imageIndex]);
      if (image.uri !== undefined || typeof image.mimeType !== "string")
        throw Error("External authored image unsupported");
      const range = object(array(json.bufferViews)[integer(image.bufferView)]);
      const start =
          range.byteOffset === undefined ? 0 : integer(range.byteOffset),
        length = integer(range.byteLength);
      if (integer(range.buffer) !== 0 || start + length > binary.length)
        throw Error("Invalid embedded authored image range");
      let imageCache = documentImageDigests.get(document);
      let imageHash = imageCache?.get(imageIndex);
      if (!imageHash) {
        imageHash = bytesToHex(sha256(binary.subarray(start, start + length)));
        if (!imageCache) {
          imageCache = new Map();
          documentImageDigests.set(document, imageCache);
        }
        imageCache.set(imageIndex, imageHash);
      }
      const sampler =
        texture.sampler === undefined
          ? null
          : object(array(json.samplers)[integer(texture.sampler)]);
      const parameters = Object.fromEntries(
        Object.entries(record).filter(([k]) => k !== "index"),
      );
      const textureDefinition = Object.fromEntries(
        Object.entries(texture).filter(
          ([k]) => k !== "source" && k !== "sampler",
        ),
      );
      return {
        parameters: expand(parameters),
        texture: textureDefinition,
        sampler,
        image: {
          mimeType: image.mimeType,
          sha256: imageHash,
        },
      };
    }
    return Object.fromEntries(
      Object.entries(record).map(([k, v]) => [k, expand(v, k)]),
    );
  };
  const key = canonical({
    // Fold Blender duplicate suffixes only. Semantic base names still
    // distinguish theme slots and legacy halo policy. Every original
    // label survives in AuthoredRange; all shading inputs remain exact.
    definition: expand({
      ...definition,
      name:
        typeof definition.name === "string"
          ? definition.name.replace(/\.\d{3,}$/, "")
          : definition.name,
    }),
    family,
    finishPolicy: "shared-molded-v1",
    emissionPolicy: "min-source-strength-1",
  });
  let digest = materialIdentityDigests.get(key);
  if (!digest) {
    digest = bytesToHex(sha256(new TextEncoder().encode(key)));
    if (materialIdentityDigests.size >= MAX_MATERIAL_IDENTITY_DIGESTS) {
      materialIdentityDigests.delete(
        materialIdentityDigests.keys().next().value!,
      );
    }
    materialIdentityDigests.set(key, digest);
  }
  return digest;
}

function materialFamily(
  definition: JsonObject,
  palette: Readonly<Record<string, AuthoredPaletteInput>>,
): SurfaceFamily {
  const name = definition.name;
  if (typeof name !== "string") throw Error("Unnamed authored material");
  const source =
    palette[name]?.family ??
    (definition.extras ? object(definition.extras).sr_family : undefined);
  const family = source === "plastic-deck" ? "plastic-dark" : source;
  if (!SURFACE_FAMILIES.includes(family as SurfaceFamily))
    throw Error(`Unknown authored surface family: ${name}`);
  return family as SurfaceFamily;
}

/** Compact one actual indexed submesh; preserve its complete supported source channels. */
function primitive(mesh: Mesh, indexStart: number, indexCount: number) {
  const g = meshGeometry(mesh);
  if (
    !g?.normals ||
    indexStart + indexCount > g.indices.length ||
    indexCount % 3
  )
    throw Error("Invalid authored indexed primitive");
  const used = new Map<number, number>(),
    positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    uvs: number[] = [],
    uvs2: number[] = [],
    tangents: number[] = [];
  for (let i = indexStart; i < indexStart + indexCount; i++) {
    const old = g.indices[i];
    let next = used.get(old);
    if (next === undefined) {
      next = used.size;
      used.set(old, next);
      for (let j = 0; j < 3; j++) {
        positions.push(g.positions[old * 3 + j]);
        normals.push(g.normals[old * 3 + j]);
      }
      if (g.uvs) for (let j = 0; j < 2; j++) uvs.push(g.uvs[old * 2 + j]);
      if (g.uvs2) for (let j = 0; j < 2; j++) uvs2.push(g.uvs2[old * 2 + j]);
      if (g.tangents)
        for (let j = 0; j < 4; j++) tangents.push(g.tangents[old * 4 + j]);
    }
    indices.push(next);
  }
  return {
    positions,
    normals,
    indices,
    ...(g.uvs ? { uvs } : {}),
    ...(g.uvs2 ? { uvs2 } : {}),
    ...(g.tangents ? { tangents } : {}),
  };
}

export type AuthoredPrimitive = ReturnType<typeof primitive>;

interface AuthoredSource {
  container: AssetContainer;
  document: AuthoredGlbDocument;
  definitions: Map<string, JsonObject>;
  primitives: {
    material: PBRMaterial;
    matrix: Matrix;
    data: AuthoredPrimitive;
    sourceId: number;
    indexStart: number;
    /** Moves as this joint, where its material does not say so. */
    joint?: string;
  }[];
  identities: Map<JsonObject, Map<SurfaceFamily, string>>;
  aliasedIdentities: Map<string, string>;
}

// T1 has a single blue socket and octagonal crystal. Partition its glass
// between the three existing materials without editing the cached source,
// changing its silhouette, or adding another draw per fitted emitter.
function crystalFacets(parts: AuthoredSource["primitives"]) {
  const light = parts.find((p) => p.material.name === "emit_a~field");
  const half = parts.find((p) => p.material.name === "emit_a@low~field");
  const dark = parts.find((p) => p.material.name === "blue~field");
  if (!light || !half || !dark) return parts;
  return parts.flatMap((part) => {
    if (part !== light && part !== half && part !== dark) return [part];
    const { positions, indices } = part.data;
    const faces: number[][] = [[], [], []];
    for (let i = 0; i < indices.length; i += 3) {
      // Each flat occupies 45 degrees. Centroids stay away from seams
      // and give both triangles the same value even on smoothed glass.
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      const x = positions[a] + positions[b] + positions[c];
      const z = positions[a + 2] + positions[b + 2] + positions[c + 2];
      const facet = Math.floor((4 * Math.atan2(z, x)) / Math.PI);
      const tone = [0, 2, 1, 2][facet & 3];
      faces[tone].push(indices[i], indices[i + 1], indices[i + 2]);
    }
    return [light, half, dark].flatMap(({ material }, i) =>
      faces[i].length
        ? [{ ...part, material, data: { ...part.data, indices: faces[i] } }]
        : [],
    );
  });
}

/** The head of a tractor projector stands on a fixed foot: every closed piece above that foot turns with it.
 * The model only names the parts that spin; the rest is told apart here, once for each model. */
const TRACTOR_HEAD = /^module\.tractor-projector\./,
  FOOT_SHARE = 0.355;
const heads = new WeakMap<
  AuthoredSource["primitives"],
  AuthoredSource["primitives"]
>();
export function turningHead(parts: AuthoredSource["primitives"]) {
  const known = heads.get(parts);
  if (known) return known;
  let top = 0;
  for (const { data } of parts)
    for (let i = 1; i < data.positions.length; i += 3)
      top = Math.max(top, data.positions[i]!);
  const out = parts.flatMap((part) => {
    if (part.material.name.includes("~")) return [part];
    const { positions, indices } = part.data,
      up = new Map<string, number>(),
      root = (i: number): number => {
        while (above[i] !== i) i = above[i] = above[above[i]!]!;
        return i;
      },
      above = Array.from({ length: positions.length / 3 }, (_, i) => i);
    // Points at one place are one point, however many faces meet there.
    for (let i = 0; i < above.length; i++) {
      const key = [0, 1, 2]
          .map((k) => Math.round(positions[i * 3 + k]! * 2000))
          .join(),
        first = up.get(key);
      if (first === undefined) up.set(key, i);
      else above[root(i)] = root(first);
    }
    for (let i = 0; i < indices.length; i += 3) {
      above[root(indices[i + 1]!)] = root(indices[i]!);
      above[root(indices[i + 2]!)] = root(indices[i]!);
    }
    const low = new Map<number, number>();
    for (let i = 0; i < above.length; i++) {
      const r = root(i);
      low.set(r, Math.min(low.get(r) ?? Infinity, positions[i * 3 + 1]!));
    }
    const faces: [number[], number[]] = [[], []];
    for (let i = 0; i < indices.length; i += 3)
      faces[low.get(root(indices[i]!))! > FOOT_SHARE * top ? 1 : 0].push(
        ...[indices[i]!, indices[i + 1]!, indices[i + 2]!],
      );
    return faces.flatMap((own, i) =>
      own.length
        ? [
            {
              ...part,
              data: { ...part.data, indices: own },
              ...(i ? { joint: "yaw" } : {}),
            },
          ]
        : [],
    );
  });
  heads.set(parts, out);
  return out;
}

// Only verified public source assets survive a visit. Placement batches, private
// furnishing state and mutable material policy remain owned by each consumer.
const authoredSources = new WeakMap<
  Scene,
  Map<string, Promise<AuthoredSource>>
>();
interface VerifiedAuthoredPiece {
  bytes: Uint8Array;
  document: AuthoredGlbDocument;
}

const AUTHORED_PREFETCH_WINDOW = 4;

async function fetchAndVerifyAuthoredPiece(
  piece: AuthoredPieceInput,
  fetchPiece: (piece: AuthoredPieceInput) => Promise<Uint8Array>,
): Promise<VerifiedAuthoredPiece> {
  const raw = await fetchPiece(piece);
  if (isVerifiedImmutableAsset(raw, piece.sha256)) {
    return { bytes: raw, document: parseAuthoredGlbStructure(raw) };
  }
  const bytes = Uint8Array.from(raw);
  const document = await readAuthoredGlbAsync(bytes, piece.sha256);
  return { bytes, document };
}

async function importAuthoredSource(
  scene: Scene,
  piece: AuthoredPieceInput,
  fetchPiece: (piece: AuthoredPieceInput) => Promise<Uint8Array>,
  prefetched?: Promise<VerifiedAuthoredPiece>,
): Promise<AuthoredSource> {
  const { bytes, document } = await (prefetched ??
    fetchAndVerifyAuthoredPiece(piece, fetchPiece));
  if (scene.isDisposed) throw Error("Authored study load cancelled");
  const definitions = new Map<string, JsonObject>();
  for (const raw of array(document.json.materials)) {
    const def = object(raw);
    if (typeof def.name !== "string" || definitions.has(def.name))
      throw Error("Ambiguous authored material name inside one pinned GLB");
    definitions.set(def.name, def);
  }
  const [container] = await allOrDispose([
    {
      promise: LoadAssetContainerAsync(bytes, scene, {
        pluginExtension: ".glb",
      }),
      dispose: (value) => value.dispose(),
    },
    {
      promise: precomputeDocumentImageDigests(document),
    },
  ]);
  try {
    if (scene.isDisposed) throw Error("Authored study load cancelled");
    const primitives: AuthoredSource["primitives"] = [];
    for (const mesh of container.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
      const matrix = mesh.computeWorldMatrix(true).clone();
      if (!mesh.subMeshes?.length)
        throw Error("Authored mesh missing primitive partitions");
      for (const sub of mesh.subMeshes) {
        const material =
          mesh.material instanceof MultiMaterial
            ? mesh.material.subMaterials[sub.materialIndex]
            : mesh.material;
        if (!(material instanceof PBRMaterial))
          throw Error("Authored primitive lost PBR material");
        primitives.push({
          material,
          matrix,
          data: primitive(mesh, sub.indexStart, sub.indexCount),
          sourceId: mesh.uniqueId,
          indexStart: sub.indexStart,
        });
      }
    }
    // Imported node/GPU buffers are unnecessary once immutable CPU channels and
    // source transforms have been extracted. Textures stay scene-owned.
    for (const mesh of container.meshes) mesh.dispose(false, false);
    return {
      container,
      document,
      definitions,
      primitives,
      identities: new Map(),
      aliasedIdentities: new Map(),
    };
  } catch (error) {
    container.dispose();
    throw error;
  }
}
function reusableAuthoredSource(
  scene: Scene,
  piece: AuthoredPieceInput,
  fetchPiece: (piece: AuthoredPieceInput) => Promise<Uint8Array>,
  prefetched?: Promise<VerifiedAuthoredPiece>,
) {
  let cache = authoredSources.get(scene);
  if (!cache) {
    cache = new Map();
    authoredSources.set(scene, cache);
    const owned = cache;
    scene.onDisposeObservable.addOnce(() => {
      for (const source of owned.values())
        void source.then(
          (value) => value.container.dispose(),
          () => {},
        );
      owned.clear();
      authoredSources.delete(scene);
    });
  }
  let source = cache.get(piece.sha256);
  if (!source) {
    source = importAuthoredSource(scene, piece, fetchPiece, prefetched);
    cache.set(piece.sha256, source);
    const owned = cache;
    void source.catch(() => {
      if (owned.get(piece.sha256) === source) owned.delete(piece.sha256);
    });
  }
  return source;
}
function sourceMaterialIdentity(
  source: AuthoredSource,
  definition: JsonObject,
  family: SurfaceFamily,
  alias?: string | false,
) {
  if (alias) {
    const cacheKey = `${String(definition.name ?? "")}\0${alias}\0${family}`;
    let identity = source.aliasedIdentities.get(cacheKey);
    if (!identity) {
      identity = authoredMaterialIdentity(
        source.document,
        { ...definition, name: alias, extras: { sr_family: family } },
        family,
      );
      source.aliasedIdentities.set(cacheKey, identity);
    }
    return identity;
  }
  let families = source.identities.get(definition);
  if (!families) source.identities.set(definition, (families = new Map()));
  let identity = families.get(family);
  if (!identity) {
    identity = authoredMaterialIdentity(source.document, definition, family);
    families.set(family, identity);
  }
  return identity;
}

/** Own imported materials/textures until all candidate draws have been disposed. */
const DECK_LINEN = new Set([
  "fabric_blue",
  "fabric_white",
  "x_quarters_mattress",
  "x_quarters_blue_fold",
  "x_lounge_can_red",
]);
const DECK_CABIN_BOUNCE_MATS = new Set([
  "primary",
  "secondary",
  "metal",
  "trim",
]);
const isDeckRoomFitting = (piece: string) =>
  piece.startsWith("prop.props_") ||
  piece === "medical.infusion" ||
  piece.startsWith("module.console.") ||
  piece === "module.crew-bunk.sm";

export async function loadAuthoredStudy(
  scene: Scene,
  pieces: readonly AuthoredPieceInput[],
  instances: readonly AuthoredInstanceInput[],
  palette: Readonly<Record<string, AuthoredPaletteInput>>,
  origin: readonly [number, number],
  fetchPiece: (piece: AuthoredPieceInput) => Promise<Uint8Array>,
  options: {
    /** Owning visibility/cancellation gate; attach before any frame can observe a batch. */
    parent?: TransformNode;
    /** Cache immutable pinned source channels; never retain private placement batches. */
    reuseSources?: boolean;
    /** Lets frames be drawn while it works. */
    pause?: import("../steps").Pause;
    batchRegions?: ReadonlyMap<string, string>;
    /** The regions have lamps of their own, so each gets its own copy of a paint. Babylon
     * works out a paint that meets other lamps from draw to draw anew for each draw. */
    regionPaints?: boolean;
    /** Every gun shows its own state, so its lamps are not shared with the others. */
    gunLamps?: boolean;
    /** Generic templates mutate supported palette slots after import. */
    themed?: boolean;
    paintKit?: ReadonlyMap<string, unknown>;
    /** Surfaces with a paint of their own, by model and by name. */
    named?: (piece: string, material: string) => boolean;
    /** Merge static uncoated equipment surfaces (even with UVs) into the
     * shared `solid` finish batch. Safe on flight banks without cabin lights. */
    mergeStaticSolid?: boolean;
    /** Merge static deck equipment surfaces while preserving exact `CabinBounce`,
     * `reactor-bounce`, `sheltered`, and spinning `rotor` boundaries. */
    mergeDeckStatic?: boolean;
    /** The pinned Wayfarer deck never changes theme. Only identical cabin paints may share. */
    mergeFurniture?: boolean;
    /** Fixed deck only. Whether an instance will get the orbital coating. */
    deckCoating?: (piece: string) => boolean;
    /** Source-pinned reusable object metadata; independent of scene and placement names. */
    assetLighting?: ReadonlyMap<string, AuthoredAssetLighting>;
    /** Solid parts in the one surface material (#2969) instead of a material for each paint. */
    surfaces?: ShipSurfaces;
    /** Optional grammar clipping/deformation, after the native node and instance transforms.
     * The returned channels retain the native material, UVs and placement provenance. */
    transformGeometry?: (
      row: AuthoredInstanceInput,
      geometry: AuthoredPrimitive,
      transform: Matrix,
      materialName: string,
    ) => { geometry: AuthoredPrimitive; transform: Matrix };
  } = {},
) {
  if (!scene.useRightHandedSystem)
    throw Error("Authored study needs the normal right-handed game scene");
  const batchRegions = new Map(options.batchRegions);
  const objects = new Set(instances.map((row) => row.object));
  for (const [id, region] of batchRegions)
    if (!objects.has(id) || typeof region !== "string" || !region.trim())
      throw Error("Unknown authored receiver placement or empty region");
  const containers: AssetContainer[] = [],
    meshes: Mesh[] = [];
  const materials = new Map<string, PBRMaterial>();
  const clonedTextures = new Set<BaseTexture>();
  const groups = new Map<
    string,
    {
      geometry: MergeGroup;
      vertexPaint?: VertexPaint;
      fixedPaint?: boolean;
      material: PBRMaterial;
      ranges: AuthoredRange[];
      paintSpans?: PaintSpan[];
      region: string;
      materialKey: string;
      driveSource?: string;
      gunLamp?: string;
      sensorLamp?: boolean;
      reactorLamp?: string;
      instrumentLamp?: string;
      chargeLamp?: string;
      shieldLamp?: boolean;
      joint?: string;
      frame?: Matrix;
      surface?: ReturnType<ShipSurfaces["start"]>;
    }
  >();
  const materialPolicy: unknown[] = [];
  let importedPrimitives = 0,
    uniqueTriangles = 0,
    disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    scene.onDisposeObservable.remove(sceneDisposeObserver);
    for (const mesh of meshes) mesh.dispose(false, false);
    for (const { surface } of groups.values()) surface?.drop();
    for (const container of containers) container.dispose();
    if (options.reuseSources)
      for (const material of materials.values()) material.dispose(false, false);
    for (const texture of clonedTextures) texture.dispose();
  };
  const ensureActive = () => {
    if (disposed || scene.isDisposed || options.parent?.isDisposed())
      throw Error("Authored study load cancelled");
  };
  const sceneDisposeObserver = scene.onDisposeObservable.addOnce(dispose),
    step = steps(options.pause);
  try {
    // Bounded sliding prefetch window for fetch + async SHA-256 while keeping
    // Babylon container imports strictly sequential in `pieces` order.
    const prefetched = new Map<number, Promise<VerifiedAuthoredPiece>>();
    const schedulePrefetch = (index: number) => {
      if (index >= pieces.length || prefetched.has(index)) return;
      const candidate = pieces[index];
      if (
        options.reuseSources &&
        authoredSources.get(scene)?.has(candidate.sha256)
      )
        return;
      const promise = fetchAndVerifyAuthoredPiece(
        candidate,
        options.reuseSources
          ? fetchPiece
          : async (input) => {
              const bytes = await fetchPiece(input);
              ensureActive();
              return bytes;
            },
      );
      // Prevent unhandled rejections if an earlier piece fails or cancels.
      void promise.catch(() => {});
      prefetched.set(index, promise);
    };
    const isActive = () =>
      !disposed && !scene.isDisposed && !options.parent?.isDisposed();
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex++) {
      if (step.due()) {
        await step.rest();
        ensureActive();
      }
      const piece = pieces[pieceIndex];
      ensureActive();
      const pendingPrefetch = prefetched.get(pieceIndex);
      prefetched.delete(pieceIndex);
      // Launch the current required piece FIRST (synchronously on index 0),
      // then seed/replenish up to AUTHORED_PREFETCH_WINDOW - 1 lookahead pieces
      // so total concurrency stays strictly <= AUTHORED_PREFETCH_WINDOW (4).
      const sourcePromise = options.reuseSources
        ? reusableAuthoredSource(scene, piece, fetchPiece, pendingPrefetch)
        : importAuthoredSource(
            scene,
            piece,
            async (input) => {
              const bytes = await fetchPiece(input);
              ensureActive();
              return bytes;
            },
            pendingPrefetch,
          );
      if (pieceIndex === 0 && isActive()) {
        const initialWindow = Math.min(AUTHORED_PREFETCH_WINDOW, pieces.length);
        for (let w = 1; w < initialWindow; w++) schedulePrefetch(w);
      }
      const source = await sourcePromise;
      if (isActive()) schedulePrefetch(pieceIndex + AUTHORED_PREFETCH_WINDOW);
      if (!options.reuseSources) containers.push(source.container);
      ensureActive();
      const { definitions } = source;
      let pieceTriangles = 0;
      const placements = instances.filter((row) => row.piece === piece.id);
      if (!placements.length)
        throw Error(`Unplaced authored piece: ${piece.id}`);
      const parts = /^module\.shield-emitter\.(sm|md|lg)$/.test(piece.id)
        ? crystalFacets(source.primitives)
        : TRACTOR_HEAD.test(piece.id)
          ? turningHead(source.primitives)
          : source.primitives;
      for (const part of parts) {
        if (step.due()) {
          await step.rest();
          ensureActive();
        }
        const original = part.material;
        const nodeMatrix = part.matrix;
        const definition = definitions.get(original.name);
        if (!definition)
          throw Error(
            `Imported authored material lost its source definition: ${original.name}`,
          );
        const family = materialFamily(definition, palette);
        const sourceStrength = definition.extensions
          ? (object(
              object(definition.extensions).KHR_materials_emissive_strength ??
                {},
            ).emissiveStrength ?? 1)
          : 1;
        if (
          typeof sourceStrength !== "number" ||
          !Number.isFinite(sourceStrength) ||
          sourceStrength < 0
        )
          throw Error("Invalid authored emission strength");
        const ownedEmission = options.assetLighting?.get(piece.sha256)
          ?.emissions[original.name];
        if (
          ownedEmission &&
          (ownedEmission.strength !== sourceStrength ||
            canonical(ownedEmission.factor) !==
              canonical(definition.emissiveFactor))
        )
          throw Error("Changed authored asset emission definition");
        const gameStrength = ownedEmission
          ? sourceStrength
          : Math.min(sourceStrength, 1);
        // The numeric suffix on cabin paints can vary even where the GLB
        // colours are identical. Keep the slot and every shading input. Using
        // the same vertex format avoids a shader variant for vertex colours.
        const alias =
          options.mergeFurniture &&
          !options.themed &&
          !options.paintKit &&
          !ownedEmission &&
          piece.id.startsWith("prop.") &&
          family === "rubber" &&
          !definition.extensions &&
          /^cab_[a-z]+_\d+$/.test(original.name) &&
          plainSurface(original) &&
          original.name.replace(/_\d+$/, "");
        const sourceKey = canonical([
          sourceMaterialIdentity(source, definition, family, alias),
          ...(original.name === "ion" && piece.id.startsWith("reactor.")
            ? ["reactor"]
            : []),
          ...(plasmaLamp(piece.id, original.name) ? ["plasma-lamp"] : []),
          ...(solarCellColour(piece.id, original.name) ? ["solar-cell"] : []),
          ...(shieldEmitterSurface(piece.id, original.name)
            ? ["shield-emitter"]
            : []),
          alias || (palette[original.name]?.sourceSlotName ?? null),
          options.themed
            ? (authoredThemeSlot(original.name, palette) ?? null)
            : null,
        ]);
        const key = !ownedEmission
          ? sourceKey
          : canonical([sourceKey, "asset-owned-emission"]);
        const paintOf = (key: string) => {
          const known = materials.get(key);
          if (known) return known;
          const pooled = options.reuseSources
            ? original.clone(original.name)
            : original;
          // These paints have no consumers yet. Batch their setters on the
          // material alone. Releasing a scene-wide block dirties every ship.
          pooled.atomicMaterialsUpdate(() => {
            if (options.reuseSources) {
              prepareShipGlass(pooled);
              for (const texture of pooled.getActiveTextures())
                clonedTextures.add(texture);
            }
            materials.set(key, pooled);
            applySurfaceFinish(pooled, family);
            pooled.emissiveIntensity = gameStrength;
            if (ownedEmission)
              pooled.metadata = {
                ...pooled.metadata,
                authoredAssetEmission: ownedEmission,
              };
            setPbrLightBudget(pooled, GAME_PBR_LIGHT_LIMIT);
          });
          return pooled;
        };
        const fresh = !materials.has(key),
          pooled = paintOf(key);
        if (fresh)
          materialPolicy.push({
            name: original.name,
            key,
            family,
            sourceStrength,
            gameStrength: pooled.emissiveIntensity,
            assetOwnedEmission: Boolean(ownedEmission),
            textureNames: pooled.getActiveTextures().map((t) => t.name),
          });
        const data = part.data;
        // Keep only rigid subassemblies separate per mount. Static casings
        // retain their normal opaque batching and material pooling.
        const joint =
          originalCoolingJoint(piece.id, original.name) ??
          (/^(module|drive)\./.test(piece.id)
            ? (part.joint ?? original.name.split("~")[1])
            : undefined);
        const airColumn =
          piece.id.startsWith("module.life-support.") &&
          original.name === "leaf_light";
        const paint =
          options.paintKit &&
          !airColumn &&
          !ownedEmission &&
          (!definition.extensions ||
            Object.keys(object(definition.extensions)).every(
              (k) => k === "KHR_materials_clearcoat",
            )) &&
          definition.alphaMode !== "BLEND" &&
          pooled.name === original.name;
        const coated = !!options.paintKit?.has(piece.id);
        const deckLinen =
          !!options.mergeDeckStatic &&
          !joint &&
          isDeckRoomFitting(piece.id) &&
          DECK_LINEN.has(original.name);
        const deckCabinBounce =
          !!options.mergeDeckStatic &&
          !joint &&
          isDeckRoomFitting(piece.id) &&
          DECK_CABIN_BOUNCE_MATS.has(original.name);
        // A moving part has one mesh for all its solid colours and finishes.
        // Surfaces that get the panel texture, lamps and glass stay apart.
        // Static untextured/uncoated equipment surfaces share the same solid
        // material unless the caller preserves a material name for deck bounce.
        const fixed =
          !joint &&
          (options.mergeStaticSolid
            ? /^(drive|module|prop|reactor)\./.test(piece.id)
            : options.mergeDeckStatic
              ? !deckCabinBounce &&
                /^(drive|module|prop|reactor)\./.test(piece.id)
              : !data.uvs && /^(module|prop\.cabin)\./.test(piece.id));
        const solid =
          (joint || fixed) &&
          !joint?.startsWith("powerFin") &&
          paint &&
          !(coated && data.uvs && takesCoating(original.name))
            ? solidFinish(pooled, family)
            : undefined;
        const familyKey =
          solid !== undefined
            ? deckLinen
              ? canonical(["solid-linen", solidKey(pooled)])
              : solidKey(pooled)
            : paint
              ? paintFamily(
                  pooled,
                  coated,
                  options.named?.(piece.id, original.name),
                )
              : undefined;
        // Everything still and solid that no picture is made for. Moving parts, lamps, glass and coated plates outside stay.
        const surfaced =
          options.surfaces &&
          !joint &&
          !airColumn &&
          !ownedEmission &&
          !isRotor(original.name) &&
          !(
            data.uvs &&
            (options.paintKit?.has(piece.id) ||
              options.deckCoating?.(piece.id)) &&
            !/^(utility|reactor|prop|access|medical|post|drive|module)\./.test(
              piece.id,
            )
          ) &&
          definition.alphaMode !== "BLEND" &&
          (!definition.extensions ||
            Object.keys(object(definition.extensions)).every(
              (k) => k === "KHR_materials_clearcoat",
            )) &&
          family !== "emissive" &&
          family !== "glass" &&
          solidFinish(pooled, family) !== undefined;
        pieceTriangles += data.indices.length / 3;
        importedPrimitives++;
        const place = (row: AuthoredInstanceInput) => {
          const transform = nodeMatrix.multiply(
            Matrix.FromArray(
              authoredInstanceMatrix(piece.frame, row.matrix, origin),
            ),
          );
          return (
            options.transformGeometry?.(
              row,
              data,
              transform,
              original.name,
            ) ?? {
              geometry: data,
              transform,
            }
          );
        };
        for (const row of placements) {
          let region = batchRegions.get(row.object) ?? "";
          // Only the luminous nozzle inserts need independent throttle. Keep
          // the housing and its paint batched across identical engines.
          const drive =
            options.reuseSources &&
            row.object.startsWith("propulsion:") &&
            piece.id.startsWith("drive.") &&
            original.name.startsWith("emit_");
          const gunLamp =
            options.gunLamps &&
            options.reuseSources &&
            row.object.startsWith("mount:") &&
            /^(emit_.@gun|metal@tip|dark@bore|gun_mark@round)/.test(
              original.name,
            );
          const fitted =
            options.gunLamps &&
            options.reuseSources &&
            row.object.startsWith("mount:");
          // Each reactor lights up by itself, and each store shows its own charge.
          const sensorLamp =
            fitted && sensorPart(piece.id) && /^emit_[ab]/.test(original.name);
          const reactorLamp =
            options.gunLamps &&
            options.reuseSources &&
            /^(core|mount):/.test(row.object) &&
            piece.id.startsWith("reactor.") &&
            /^(core|alarm|trace|ion)(\.|$)/.test(original.name);
          const chargeLamp =
            fitted &&
            (joint?.startsWith("powerFin") ||
              joint?.startsWith("powerEdge") ||
              isChargeLamp(piece.id, original.name));
          const instrumentLamp =
            fitted &&
            !chargeLamp &&
            /^module\.(fuel-tank|life-support|air-filter|oxygen-tank)\./.test(
              piece.id,
            ) &&
            (airColumn ||
              (piece.id.startsWith("module.oxygen-tank.") &&
                original.name === "scr_blue@mid") ||
              /^(trace\.|emit_[ag])/.test(original.name) ||
              // The original fuel tank has a single sight glass instead of bars.
              (piece.id.startsWith("module.fuel-tank.") &&
                original.name === "emit_b"));
          const shieldLamp =
            fitted && shieldPart(piece.id) && /^emit_[ab]/.test(original.name);
          const ownLamp =
            sensorLamp ||
            drive ||
            gunLamp ||
            instrumentLamp ||
            reactorLamp ||
            chargeLamp ||
            shieldLamp;
          if (options.mergeDeckStatic && !joint && !ownLamp) {
            if (/^(emit_.*@|scr_|SR_tex|trace\.)/.test(original.name)) {
              region = "deck-emit";
            } else if (
              piece.id.startsWith("reactor.") &&
              /^(core\.|ion$|alarm$)/.test(original.name)
            ) {
              region = "reactor-emit";
            } else if (deckLinen) {
              region = "deck-linen";
            } else if (solid !== undefined && region.includes('"away"')) {
              region =
                piece.id.startsWith("drive.") &&
                (original.name === "blue" || original.name === "hazard")
                  ? "deck-solid-ext"
                  : "deck-solid";
            }
          }
          if (surfaced && !ownLamp) {
            // Fittings and cloth get the light of their room worked into their corners, see orbital-deck-light.ts.
            const light = options.mergeDeckStatic
                ? deckLinen
                  ? "fabric_blue"
                  : deckCabinBounce
                    ? "primary"
                    : "solid"
                : "solid",
              cohort = options.mergeDeckStatic
                ? row.role
                : isAuthoredEquipmentRole(row.role),
              key = canonical([
                ...["surface", region, light, cohort],
                ...[pooled.backFaceCulling, pooled.twoSidedLighting],
              ]);
            let group = groups.get(key);
            if (!group) {
              const material = options.surfaces!.material(region, pooled);
              group = {
                geometry: { key, positions: [], normals: [], indices: [] },
                material,
                ranges: [],
                region,
                materialKey: canonical(["surface", region]),
                surface: options.surfaces!.start(light, material),
              };
              groups.set(key, group);
            }
            const placed = place(row);
            group.ranges.push({
              object: row.object,
              piece: piece.id,
              role: row.role,
              material: original.name,
              indexStart: group.surface!.add(
                placed.geometry,
                placed.transform.m,
                {
                  object: row.object,
                  piece: piece.id,
                  paint: original.name,
                  family,
                  colour: pooled.albedoColor.asArray(),
                },
              ),
              indexCount: placed.geometry.indices.length,
            });
            continue;
          }
          // The orbital pigment and ORM maps set the finish for these
          // coated paints. Colour is per vertex. Keep each moving joint,
          // mount, receiver region and uncoated surface independent.
          const mapped =
            familyKey &&
            solid === undefined &&
            coated &&
            data.uvs &&
            /^(primary|secondary|trim|accent)(~[^~]+)?$/.test(original.name) &&
            family.startsWith("plastic-");
          const surfaceKey =
            solid !== undefined
              ? canonical([familyKey, row.role])
              : familyKey
                ? canonical([
                    familyKey,
                    mapped ? "orbital-paint" : family,
                    row.role,
                  ])
                : key;
          const compatibleKey = ownLamp
            ? canonical([key, row.object])
            : region
              ? canonical([surfaceKey, region])
              : surfaceKey;
          // Glass and decals retain independent placement depth sorting.
          // The one-sided convex bow is a single window. The tiny inset lenses
          // on straight plates are separated along a single opaque wall. Keep
          // sorting independent across edges, loops, visibility and light groups.
          const lens =
            options.paintKit &&
            piece.id === "hull.straight.c" &&
            original.name === "glass_dark" &&
            data.indices.length === 36 &&
            !pooled.subSurface.isRefractionEnabled
              ? /^(.*:edge\d+):\d+:[^:]+((?::loop\d+)?(?::(?:deck|flight))?)$/.exec(
                  row.object,
                )
              : null;
          const sortGroup = lens ? lens[1] + lens[2] : row.object;
          const bow =
            options.paintKit &&
            piece.id === "bow.glass" &&
            original.name === "glass_canopy" &&
            options.paintKit.has(piece.id) &&
            !pooled.subSurface.isRefractionEnabled;
          const flatCabinGlass =
            !!options.mergeDeckStatic &&
            original.name === "glass_cab" &&
            !pooled.subSurface.isRefractionEnabled;
          const isReactorRotor = isRotor(original.name);
          const batchKey = joint
            ? canonical([compatibleKey, row.object, joint])
            : isReactorRotor
              ? canonical([compatibleKey, row.object, original.name])
              : definition.alphaMode === "BLEND" && !bow && !flatCabinGlass
                ? `${compatibleKey}:${sortGroup}:${part.sourceId}:${part.indexStart}`
                : compatibleKey;
          let group = groups.get(batchKey);
          if (!group) {
            // Keep static solid batches on their own `ShipFinishes` material
            // per receiver region so local deck lights (e.g. `reactor-bounce`)
            // on a static equipment mesh never unfreeze moving joints' shared `solid`.
            const solidMaterialKey =
              solid !== undefined
                ? joint
                  ? familyKey!
                  : canonical([familyKey!, "static", region])
                : undefined;
            const shared = solidMaterialKey
              ? materials.get(solidMaterialKey)
              : undefined;
            const material =
              shared ??
              (ownLamp || familyKey
                ? pooled.clone(
                    solid !== undefined
                      ? deckLinen
                        ? "solid-linen"
                        : "solid"
                      : pooled.name,
                  )
                : options.regionPaints && options.reuseSources && region
                  ? paintOf(canonical([key, "region", region]))
                  : pooled);
            if (familyKey && !shared) {
              material.albedoColor.set(1, 1, 1);
              materials.set(solidMaterialKey ?? batchKey, material);
              if (solid !== undefined) {
                // The copy brought its own copy of the studio picture.
                const { reflectionTexture } = material;
                applySurfaceFinish(material, "plastic-light");
                if (
                  reflectionTexture !== material.reflectionTexture &&
                  reflectionTexture !== pooled.reflectionTexture
                )
                  reflectionTexture?.dispose();
                new ShipFinishes(material);
              }
            }
            if (ownLamp) {
              materials.set(compatibleKey, material);
              for (const texture of material.getActiveTextures())
                clonedTextures.add(texture);
              // Drive lamps pulse every frame; gun lamps are steady while idle
              // and unfreeze on demand in gun-lamps.ts only when state changes.
              if (
                sensorLamp ||
                drive ||
                instrumentLamp ||
                reactorLamp ||
                chargeLamp ||
                shieldLamp
              ) {
                material.metadata = {
                  ...material.metadata,
                  mutableMaterial: true,
                };
              }
            }
            group = {
              geometry: {
                key: batchKey,
                positions: [],
                normals: [],
                indices: [],
              },
              material,
              fixedPaint:
                !!options.deckCoating &&
                !joint &&
                !ownLamp &&
                !ownedEmission &&
                !isReactorRotor &&
                !/^(core|alarm|trace|ion)(\.|$)|^glass|-(floor|wall)-/.test(
                  original.name,
                ) &&
                (!definition.extensions ||
                  Object.keys(object(definition.extensions)).every(
                    (k) =>
                      k === "KHR_materials_clearcoat" ||
                      k === "KHR_materials_emissive_strength",
                  )),
              ranges: [],
              paintSpans: familyKey ? [] : undefined,
              region,
              driveSource: drive
                ? row.object.replace(/^propulsion:/, "mount-")
                : undefined,
              gunLamp: gunLamp ? row.object : undefined,
              sensorLamp,
              reactorLamp: reactorLamp ? reactorMount(row.object) : undefined,
              instrumentLamp: instrumentLamp ? row.object : undefined,
              chargeLamp: chargeLamp ? row.object : undefined,
              shieldLamp,
              materialKey: ownLamp || familyKey ? compatibleKey : key,
            };
            groups.set(batchKey, group);
          }
          const { geometry: placed, transform } = place(row);
          if (joint || sensorLamp || shieldLamp) {
            group.joint = joint ?? (sensorLamp ? "scanBase" : "shieldLamp");
            group.frame ??= transform;
          }
          const start = group.geometry.indices.length;
          group.paintSpans?.push({
            start: group.geometry.positions.length / 3,
            name: original.name,
            colour: pooled.albedoColor.asArray(),
            piece: piece.id,
            ...(solid !== undefined ? { finish: solid } : {}),
          });
          appendTransformed(
            group.geometry,
            chargeLamp &&
              original.name === "emit_g@mid" &&
              /^module\.battery\.(sm|md|lg)$/.test(piece.id)
              ? batteryDisplay(placed.positions, piece.id.endsWith(".lg"))
              : placed.positions,
            placed.normals,
            placed.indices,
            transform.asArray(),
            // Plain colour needs no texture coordinates.
            solid !== undefined ? {} : placed,
            { correctNormals: true },
          );
          group.ranges.push({
            object: row.object,
            piece: piece.id,
            role: row.role,
            material: original.name,
            indexStart: start,
            indexCount: placed.indices.length,
          });
        }
      }
      if (pieceTriangles !== piece.triangles)
        throw Error(
          `Authored imported triangle mismatch: ${piece.id} (${pieceTriangles}/${piece.triangles})`,
        );
      uniqueTriangles += pieceTriangles;
    }
    // AssetContainer import removes these from the scene registry. Retained
    // originals must participate in scene-wide shader/prepass invalidation.
    // Their containers continue to own disposal; no source meshes are admitted.
    ensureActive();
    const { deckCoating } = options;
    if (
      deckCoating &&
      options.regionPaints &&
      options.reuseSources &&
      !options.themed &&
      !options.paintKit
    )
      joinVertexPaints(groups, (g) =>
        g.fixedPaint && g.region
          ? {
              equipment: g.ranges.every((r) => isAuthoredEquipmentRole(r.role)),
              coating:
                !!g.geometry.uvs &&
                takesCoating(g.material.name) &&
                g.ranges.every((r) => deckCoating(r.piece)),
            }
          : undefined,
      );
    const usedMaterials = new Set(
      [...groups.values()].map((group) => group.material),
    );
    // Paint batches and independent lamps can replace their source clones.
    // Only this visit's clones are ours to release. Textures keep their
    // existing lifetime, including the studio reflection shared by batches.
    if (options.reuseSources) {
      for (const [key, material] of materials) {
        if (usedMaterials.has(material)) continue;
        materials.delete(key);
        material.dispose(false, false);
      }
    }
    for (const material of usedMaterials)
      if (!scene.materials.includes(material)) scene.addMaterial(material);
    for (const [key, group] of groups) {
      if (!group.surface && !group.geometry.indices.length) continue;
      if (step.due()) {
        await step.rest();
        ensureActive();
      }
      const data = group.vertexPaint
        ? paintedGeometry(group.vertexPaint)
        : new VertexData();
      if (!group.vertexPaint && !group.surface) {
        data.positions = Float32Array.from(group.geometry.positions);
        data.normals = Float32Array.from(group.geometry.normals);
        data.indices = Uint32Array.from(group.geometry.indices);
        if (group.geometry.uvs)
          data.uvs = Float32Array.from(group.geometry.uvs);
        if (group.geometry.uvs2)
          data.uvs2 = Float32Array.from(group.geometry.uvs2);
        if (group.geometry.tangents)
          data.tangents = Float32Array.from(group.geometry.tangents);
      }
      const name = `authored-study:${key}`,
        mesh = group.surface
          ? group.surface.mesh(name)
          : createCompactMesh(name, scene, data);
      mesh.parent = options.parent ?? null;
      primeCombatPick(mesh);
      mesh.material = group.material;
      mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
      mesh.receiveShadows = true;
      setMeshRole(mesh, "hull");
      mesh.metadata = {
        ...mesh.metadata,
        ...(group.paintSpans ? { paintSpans: group.paintSpans } : {}),
        ...(group.driveSource ? { driveSource: group.driveSource } : {}),
        ...(group.gunLamp ? { gunLamp: group.gunLamp } : {}),
        ...(group.sensorLamp ? { sensorLamp: true } : {}),
        ...(group.reactorLamp ? { reactorLamp: group.reactorLamp } : {}),
        ...(group.instrumentLamp
          ? { instrumentLamp: group.instrumentLamp }
          : {}),
        ...(group.chargeLamp ? { chargeLamp: group.chargeLamp } : {}),
        ...(group.shieldLamp ? { shieldLamp: true } : {}),
        ...(group.joint
          ? {
              orbitalJoint: group.joint,
              orbitalFrame: group.frame,
              orbitalPiece: group.ranges[0].piece,
            }
          : {}),
        authoredStudy: {
          ...(group.vertexPaint
            ? { deckCoating: group.vertexPaint.coating }
            : {}),
          // Its shader draws what the coating drew.
          ...(group.surface ? { deckCoating: false } : {}),
          materialKey: batchRegions.size ? group.materialKey : key,
          placementRanges: group.ranges,
          equipmentOnly: group.ranges.every((range) =>
            isAuthoredEquipmentRole(range.role),
          ),
          ...(batchRegions.size
            ? { receiverRegion: group.region || "rest" }
            : {}),
        },
      };
      meshes.push(mesh);
    }
    // Local transforms are fixed by this producer; geometry edits notify the
    // registered bank through Babylon's existing geometry update callback.
    if (options.parent && meshes.length)
      registerOwnedShadowCasterBank(options.parent, meshes);
    const report = {
      pieces: pieces.length,
      instances: instances.length,
      importedPrimitives,
      uniqueTriangles,
      placedTriangles: meshes.reduce((n, m) => n + m.getTotalIndices() / 3, 0),
      batches: meshes.length,
      vertexBufferBytes: meshes.reduce(
        (n, m) =>
          n +
          m.getTotalVertices() *
            (8 * 4 + (m.isVerticesDataPresent("color") ? 8 : 0)) +
          m.getTotalIndices() * 4,
        0,
      ),
      ownedImportedTextures: options.reuseSources
        ? new Set(
            [...materials.values()].flatMap((material) =>
              material.getActiveTextures(),
            ),
          ).size
        : containers.reduce((n, c) => n + c.textures.length, 0),
      materialPolicy,
      placementRanges: [...groups.values()].flatMap((g) => g.ranges),
      presentationOnly: true,
    };
    return {
      meshes,
      report,
      dispose,
      get disposed() {
        return disposed;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
