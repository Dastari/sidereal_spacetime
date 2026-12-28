import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  REVIEWED_NATIVE_PLANETS,
  type ReviewedNativePlanetDescriptor,
} from "../reviewed-native-planet-catalog";
import { decodeReviewedNativePayload } from "../reviewed-native-planet-encoding";
import {
  MODERN_NATIVE_PLANET_LIMITS,
  validateModernNativePlanetKit,
  type ModernNativePlanetKit,
  type ModernNativePlanetHeader,
} from "../modern-native-planet-schema";
import {
  validateReviewedWeather,
  type ReviewedWeatherKit,
} from "./reviewed-weather-validation";
import {
  composeReviewedPlanet,
  type ReviewedBuildInput,
} from "./build-reviewed-planet";
import {
  coarser,
  coarserParts,
  namedPieces,
  type Picture,
} from "./coarser-planet";
import { CRYSTAL_REFERENCE_HERO_IDS } from "./surface-roles";
import { planetLODError } from "../planet-lod";
export type ReviewedAssetDescriptor = ReviewedNativePlanetDescriptor;
export type ReviewedRegistration = {
  assetKey: string;
  invariantBanks?: "temperate-r003-v1";
  header: ModernNativePlanetHeader;
  weatherHeader?: {
    schema: string;
    layout: string;
    materials: ReviewedWeatherKit["materials"];
  };
};
type Payload = Pick<
  ReviewedAssetDescriptor,
  "kitURL" | "runtimeKitSha256" | "encoding"
>;
type Asset = {
  promise: Promise<ModernNativePlanetKit | ReviewedWeatherKit>;
  farPromise?: Promise<ModernNativePlanetKit | ReviewedWeatherKit>;
  refs: number;
  controller: AbortController;
};
let simplifierLoading:
  | Promise<(typeof import("meshoptimizer/simplifier"))["MeshoptSimplifier"]>
  | undefined;
function loadSimplifier() {
  return (simplifierLoading ??= import("meshoptimizer/simplifier").then(
    async ({ MeshoptSimplifier }) => {
      await MeshoptSimplifier.ready;
      return MeshoptSimplifier;
    },
  ));
}
/** In the browser's worker. The game has the same small files already. */
async function readPicture(url: string): Promise<Picture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Planet picture ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), {
      colorSpaceConversion: "none",
    }),
    { width, height } = bitmap,
    context = new OffscreenCanvas(width, height).getContext("2d", {
      willReadFrequently: true,
    })!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, width, height);
}
/** The authored planets of this many bodies wait for their next version. */
const MAX_WHOLE = 3;
const TEMPERATE_FAR_VARIANTS = new Set([
  "continent-a",
  "continent-b",
  "continent-c",
]);
const TEMPERATE_FAR_GROVES = new Set(["tree-grove", "small-grove"]);
const CLOUD_FAR_VARIANTS = new Set([
  "cloud-swept-bank",
  "cloud-towering-bank",
  "cloud-broken-wisp",
]);

/** Replace each multi-puff tree in a temperate grove variant with one 12-triangle
 * tapered canopy dome matching its exact footprint, peak height, spherical top
 * shading, and bright/dark foliage materials (#827). */
function simplifyGroveVariant(
  variant: ModernNativePlanetKit["variants"][number],
  brightMat: number,
  darkMat: number,
): ModernNativePlanetKit["variants"][number] {
  const srcPos = variant.positions;
  const srcIdx = variant.indices;
  const srcMats = variant.triangleMaterials;
  if (!srcMats || brightMat < 0 || darkMat < 0) return variant;
  const boxes: [number, number, number, number, number, number][] = [];
  let active = false;
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  const flush = () => {
    if (!active) return;
    boxes.push([minX, minY, minZ, maxX, maxY, maxZ]);
    active = false;
    minX = minY = minZ = Infinity;
    maxX = maxY = maxZ = -Infinity;
  };
  const triCount = srcIdx.length / 3;
  for (let t = 0; t < triCount; t++) {
    const m = srcMats[t];
    if (m === brightMat || m === darkMat) {
      active = true;
      for (let k = 0; k < 3; k++) {
        const p = srcIdx[t * 3 + k] * 3;
        const x = srcPos[p],
          y = srcPos[p + 1],
          z = srcPos[p + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    } else {
      flush();
    }
  }
  flush();
  if (!boxes.length) return variant;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const triangleMaterials: number[] = [];
  type V = readonly [number, number, number];
  const norm = (x: number, y: number, z: number): V => {
    const len = Math.hypot(x, y, z) || 1;
    return [x / len, y / len, z / len];
  };
  const pushQuad = (
    p0: V,
    p1: V,
    p2: V,
    p3: V,
    n0: V,
    n1: V,
    n2: V,
    n3: V,
    mat: number,
  ) => {
    const base = positions.length / 3;
    const pts = [p0, p1, p2, p3];
    const nrm = [n0, n1, n2, n3];
    for (let i = 0; i < 4; i++) {
      positions.push(pts[i][0], pts[i][1], pts[i][2]);
      normals.push(nrm[i][0], nrm[i][1], nrm[i][2]);
      uvs.push(0, 0);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    triangleMaterials.push(mat, mat);
  };
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const cx = (x0 + x1) * 0.5,
      cy = (y0 + y1) * 0.5;
    // Area-matched to the 5-puff elliptical footprint (4 * 0.90^2 = 3.24 ~= pi).
    const rx = (x1 - x0) * 0.5 * 0.92,
      ry = (y1 - y0) * 0.5 * 0.92;
    const trx = rx * 0.72,
      try_ = ry * 0.72;
    const zb = z0 + (z1 - z0) * 0.22;
    const zt = z1;
    // Base ring (CCW from above: (-,-), (+,-), (+,+), (-,+))
    const b0: V = [cx - rx, cy - ry, zb];
    const b1: V = [cx + rx, cy - ry, zb];
    const b2: V = [cx + rx, cy + ry, zb];
    const b3: V = [cx - rx, cy + ry, zb];
    // Top crown ring at full canopy peak height
    const t0: V = [cx - trx, cy - try_, zt];
    const t1: V = [cx + trx, cy - try_, zt];
    const t2: V = [cx + trx, cy + try_, zt];
    const t3: V = [cx - trx, cy + try_, zt];
    // Smooth outward dome normals matching spherical canopy illumination.
    const nt0 = norm(-0.28, -0.28, 1);
    const nt1 = norm(0.28, -0.28, 1);
    const nt2 = norm(0.28, 0.28, 1);
    const nt3 = norm(-0.28, 0.28, 1);
    const nb0 = norm(-0.65, -0.65, 0.55);
    const nb1 = norm(0.65, -0.65, 0.55);
    const nb2 = norm(0.65, 0.65, 0.55);
    const nb3 = norm(-0.65, 0.65, 0.55);
    const dn: V = [0, 0, -1];
    // Top cap + 2 sunlit sides use canopy-bright; the shaded -X and -Y sides & the
    // underside use canopy-dark, so the forest keeps its mean colour (#240).
    pushQuad(t0, t1, t2, t3, nt0, nt1, nt2, nt3, brightMat);
    pushQuad(b0, b1, t1, t0, nb0, nb1, nt1, nt0, darkMat);
    pushQuad(b1, b2, t2, t1, nb1, nb2, nt2, nt1, brightMat);
    pushQuad(b2, b3, t3, t2, nb2, nb3, nt3, nt2, brightMat);
    pushQuad(b3, b0, t0, t3, nb3, nb0, nt0, nt3, darkMat);
    pushQuad(b0, b3, b2, b1, dn, dn, dn, dn, darkMat);
  }
  return {
    ...variant,
    positions,
    normals,
    uvs,
    indices: Uint32Array.from(indices),
    triangleMaterials: Uint32Array.from(triangleMaterials),
  };
}
/** Build a coarse far-LOD copy of the named kit variants once per asset,
 * simplifying per material band with locked borders so seams stay sealed (#827). */
async function simplifyKitForFar<
  T extends ModernNativePlanetKit | ReviewedWeatherKit,
>(
  kit: T,
  names: ReadonlySet<string>,
  targetRatio: number,
  maxError: number,
): Promise<T> {
  const simplifier = await loadSimplifier();
  const brightMat = kit.materials.findIndex((m) => m.name === "canopy-bright");
  const darkMat = kit.materials.findIndex((m) => m.name === "canopy-dark");
  const variants = kit.variants.map((variant) => {
    if (TEMPERATE_FAR_GROVES.has(variant.name)) {
      return simplifyGroveVariant(
        variant as ModernNativePlanetKit["variants"][number],
        brightMat,
        darkMat,
      );
    }
    if (!names.has(variant.name)) return variant;
    const positions =
      variant.positions instanceof Float32Array
        ? variant.positions
        : Float32Array.from(variant.positions);
    const srcIndices = variant.indices;
    const srcMats = variant.triangleMaterials;
    const byMat = new Map<number, number[]>();
    const triCount = srcIndices.length / 3;
    for (let t = 0; t < triCount; t++) {
      const m = srcMats ? srcMats[t] : 0;
      let list = byMat.get(m);
      if (!list) {
        list = [];
        byMat.set(m, list);
      }
      list.push(
        srcIndices[t * 3],
        srcIndices[t * 3 + 1],
        srcIndices[t * 3 + 2],
      );
    }
    const outIndices: number[] = [];
    const outMats: number[] = [];
    for (const [mat, list] of byMat) {
      const sub = Uint32Array.from(list);
      const target = Math.max(
        12,
        Math.floor((sub.length * targetRatio) / 3) * 3,
      );
      const [simplified] = simplifier.simplify(
        sub,
        positions,
        3,
        target,
        maxError,
        ["LockBorder", "Permissive", "ErrorAbsolute"],
      );
      const chosen = simplified.length ? simplified : sub;
      for (let i = 0; i < chosen.length; i++) outIndices.push(chosen[i]);
      const tris = chosen.length / 3;
      for (let t = 0; t < tris; t++) outMats.push(mat);
    }
    return {
      ...variant,
      indices: Uint32Array.from(outIndices),
      ...(srcMats ? { triangleMaterials: Uint16Array.from(outMats) } : {}),
    };
  });
  return { ...kit, variants };
}
/** Only these accepted source hashes have bank-level invariance qualified. */
function invariantBanks(descriptor: ReviewedAssetDescriptor) {
  return descriptor.id === "temperate-r003" &&
    descriptor.layout === "temperate-native-continents" &&
    descriptor.source.sha256 ===
      "c8c3470f41e85b53b9ce1e1f05b24446900bfad439a0522cfedce3c48eef01fc" &&
    descriptor.weather?.revision === "cloud-r002" &&
    descriptor.weather.source.sha256 ===
      "ae4a1f95517ff4425d0f7ab532c2d91e960b6512f833c23d01b816e717dbdd01" &&
    descriptor.weather.layout === "cloud-banks"
    ? ("temperate-r003-v1" as const)
    : undefined;
}
/** Worker-only bounded registry. Catalog identity is separate from caller body identity. */
export function createReviewedWorkerRegistry(
  options: {
    catalog?: readonly ReviewedAssetDescriptor[];
    fetch?: typeof fetch;
    digest?: (bytes: Uint8Array) => Promise<string>;
    decode?: typeof decodeReviewedNativePayload;
    maxRegistrations?: number;
    picture?: (url: string) => Promise<Picture>;
  } = {},
) {
  const catalog = options.catalog ?? REVIEWED_NATIVE_PLANETS,
    fetcher = options.fetch ?? fetch;
  const assets = new Map<string, Asset>();
  const registrations = new Map<
    string,
    {
      descriptor: ReviewedAssetDescriptor;
      promise: Promise<ReviewedRegistration>;
      assets: string[];
    }
  >();
  const digest =
    options.digest ?? (async (bytes: Uint8Array) => bytesToHex(sha256(bytes)));
  const decode = options.decode ?? decodeReviewedNativePayload;
  /** What is worked out once for all versions, until the finest one took it along. */
  const whole = new Map<string, ReturnType<typeof composeReviewedPlanet>>();
  let disposed = false;
  const checkAborted = (signal: AbortSignal) => {
    if (disposed) throw new Error("Reviewed registry disposed");
    if (signal.aborted) throw new Error("Reviewed asset fetch aborted");
  };
  async function load(payload: Payload, weather: boolean, signal: AbortSignal) {
    checkAborted(signal);
    const response = await fetcher(payload.kitURL, { signal });
    checkAborted(signal);
    if (!response.ok)
      throw new Error(`Reviewed asset fetch ${response.status}`);
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MODERN_NATIVE_PLANET_LIMITS.payloadBytes)
      throw new Error("Reviewed payload exceeds64MiB");
    let bytes: Uint8Array;
    if (response.body) {
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let size = 0;
      const cancelOnAbort = () => {
        void reader.cancel().catch(() => {});
      };
      signal.addEventListener("abort", cancelOnAbort, { once: true });
      try {
        for (;;) {
          checkAborted(signal);
          const next = await reader.read();
          checkAborted(signal);
          if (next.done) break;
          size += next.value.byteLength;
          if (size > MODERN_NATIVE_PLANET_LIMITS.payloadBytes)
            throw new Error("Reviewed payload exceeds64MiB");
          chunks.push(next.value);
        }
        bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
      } finally {
        signal.removeEventListener("abort", cancelOnAbort);
        reader.releaseLock();
      }
    } else bytes = new Uint8Array(await response.arrayBuffer());
    checkAborted(signal);
    if (bytes.byteLength > MODERN_NATIVE_PLANET_LIMITS.payloadBytes)
      throw new Error("Reviewed payload exceeds64MiB");
    if ((await digest(bytes)) !== payload.runtimeKitSha256)
      throw new Error("Reviewed asset SHA256 mismatch");
    checkAborted(signal);
    const raw = decode(bytes, payload.encoding);
    checkAborted(signal);
    return weather
      ? validateReviewedWeather(raw, bytes.byteLength)
      : validateModernNativePlanetKit(raw, bytes.byteLength);
  }
  function acquire(payload: Payload, weather: boolean) {
    const key = JSON.stringify([
      payload.kitURL,
      payload.runtimeKitSha256,
      payload.encoding,
      weather,
    ]);
    let asset = assets.get(key);
    if (!asset) {
      const controller = new AbortController();
      asset = {
        refs: 0,
        controller,
        promise: load(payload, weather, controller.signal),
      };
      assets.set(key, asset);
    }
    asset.refs++;
    return { key, promise: asset.promise };
  }
  function drop(key: string) {
    const asset = assets.get(key);
    if (asset && --asset.refs === 0) {
      assets.delete(key);
      asset.controller.abort();
    }
  }
  return {
    register(
      descriptor: ReviewedAssetDescriptor,
    ): Promise<ReviewedRegistration> {
      if (disposed)
        return Promise.reject(new Error("Reviewed registry disposed"));
      const accepted = catalog.find((d) => d.id === descriptor.id);
      if (!accepted || JSON.stringify(accepted) !== JSON.stringify(descriptor))
        return Promise.reject(
          new Error("Unknown or modified reviewed descriptor"),
        );
      const assetKey = accepted.id + ":" + accepted.runtimeKitSha256;
      const existing = registrations.get(assetKey);
      if (existing) return existing.promise;
      if (registrations.size >= (options.maxRegistrations ?? 8))
        return Promise.reject(
          new Error("Reviewed registration budget exceeded"),
        );
      const body = acquire(accepted, false),
        weather = accepted.weather
          ? acquire(accepted.weather, true)
          : undefined;
      const keys = [body.key, ...(weather ? [weather.key] : [])];
      const promise = Promise.all([body.promise, weather?.promise])
        .then(([bodyKit, weatherKit]) => {
          if (disposed || registrations.get(assetKey)?.promise !== promise)
            throw new Error("Reviewed registration released");
          const kit = bodyKit as ModernNativePlanetKit;
          if (kit.layout !== accepted.layout)
            throw new Error("Reviewed descriptor layout mismatch");
          if (
            String(kit.layout).includes("moon") &&
            kit.compositionRecipe?.referenceId !==
              `planets--${accepted.id.replace(/-r\d+$/, "")}`
          )
            throw new Error("Reviewed moon identity mismatch");
          if (
            weatherKit &&
            String(weatherKit.layout) !== accepted.weather?.layout
          )
            throw new Error("Reviewed weather layout mismatch");
          // Compact explicit headers only; never send variants or packed source arrays.
          return {
            assetKey,
            invariantBanks: invariantBanks(accepted),
            header: {
              schema: kit.schema,
              layout: kit.layout,
              materials: kit.materials,
              compositionRecipe: kit.compositionRecipe,
            },
            weatherHeader: weatherKit
              ? {
                  schema: weatherKit.schema,
                  layout: String(weatherKit.layout),
                  materials: weatherKit.materials,
                }
              : undefined,
          };
        })
        .catch((error) => {
          if (registrations.get(assetKey)?.promise === promise) {
            registrations.delete(assetKey);
            keys.forEach(drop);
          }
          throw error;
        });
      registrations.set(assetKey, {
        descriptor: accepted,
        promise,
        assets: keys,
      });
      return promise;
    },
    async build(assetKey: string, input: ReviewedBuildInput) {
      const registration = registrations.get(assetKey);
      if (!registration || disposed)
        throw new Error("Reviewed asset not registered");
      const registered = await registration.promise;
      if (
        input.partition &&
        input.partition !== "complete" &&
        !registered.invariantBanks
      )
        throw Error("Reviewed partition requires qualified invariant banks");
      if (registrations.get(assetKey) !== registration)
        throw new Error("Reviewed asset released");
      if (input.recipe.style !== registration.descriptor.style)
        throw new Error("Reviewed style mismatch");
      const bodyAsset = assets.get(registration.assets[0])!;
      const weatherAsset = registration.assets[1]
        ? assets.get(registration.assets[1])!
        : undefined;
      let kit = (await bodyAsset.promise) as ModernNativePlanetKit;
      let weather = weatherAsset
        ? ((await weatherAsset.promise) as ReviewedWeatherKit)
        : undefined;
      if (input.partition === "temperate-far") {
        bodyAsset.farPromise ??= simplifyKitForFar(
          kit,
          TEMPERATE_FAR_VARIANTS,
          0.14,
          0.08,
        );
        kit = (await bodyAsset.farPromise) as ModernNativePlanetKit;
        if (weather && weatherAsset) {
          weatherAsset.farPromise ??= simplifyKitForFar(
            weather,
            CLOUD_FAR_VARIANTS,
            0.18,
            0.08,
          );
          weather = (await weatherAsset.farPromise) as ReviewedWeatherKit;
        }
      }
      const start = performance.now(),
        { lod, partition } = input,
        { descriptor } = registration,
        key = [assetKey, input.bodyId, input.seed].join(":"),
        kept = whole.get(key);
      // Two versions may be asked for at once, and the finest one gives its arrays away with its answer: so
      // whoever works with them has them alone and hands them back at the end.
      whole.delete(key);
      const result = kept ?? composeReviewedPlanet(kit, weather, input);
      // The parts of a near version that is shared stay as they are.
      if (lod === 0 || partition?.endsWith("-banks"))
        return { ...result, buildMs: performance.now() - start };
      const simplifier = await loadSimplifier(),
        read = options.picture ?? readPicture,
        parts = (pictures?: (file: string) => Promise<Picture>) =>
          coarserParts(simplifier, result.batches, lod, kit, pictures),
        error = planetLODError(lod),
        far = (part?: Parameters<typeof coarser>[1]) =>
          part && coarser(simplifier, part, error);
      const answer = {
        ...result,
        batches: await parts((file) =>
          read(descriptor.textureBaseURL + file.replace(/\.png$/i, ".webp")),
        ).catch(() => parts()),
        weather: far(result.weather),
        smoke: result.smoke && {
          ...result.smoke,
          ...(far(result.smoke) as { colors: Float32Array }),
        },
        ...(descriptor.localLight && {
          emitters: namedPieces(result.batches, CRYSTAL_REFERENCE_HERO_IDS),
        }),
        buildMs: performance.now() - start,
      };
      if (
        descriptor.fixedDetail &&
        registrations.get(assetKey) === registration
      ) {
        whole.set(key, result);
        if (whole.size > MAX_WHOLE) whole.delete(whole.keys().next().value!);
      }
      return answer;
    },
    release(assetKey: string) {
      const entry = registrations.get(assetKey);
      if (entry) {
        registrations.delete(assetKey);
        for (const key of whole.keys())
          if (key.startsWith(assetKey + ":")) whole.delete(key);
        entry.assets.forEach(drop);
      }
      return { released: true as const };
    },
    dispose() {
      disposed = true;
      registrations.clear();
      whole.clear();
      for (const asset of assets.values()) asset.controller.abort();
      assets.clear();
    },
    stats: () => ({
      registrations: registrations.size,
      assets: assets.size,
      disposed,
    }),
  };
}
