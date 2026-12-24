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
const TEMPERATE_FAR_VARIANTS = new Set([
  "continent-a",
  "continent-b",
  "continent-c",
]);
const CLOUD_FAR_VARIANTS = new Set([
  "cloud-swept-bank",
  "cloud-towering-bank",
  "cloud-broken-wisp",
]);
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
  const variants = kit.variants.map((variant) => {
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
    descriptor.runtimeKitSha256 ===
      "c8c3470f41e85b53b9ce1e1f05b24446900bfad439a0522cfedce3c48eef01fc" &&
    descriptor.weather?.revision === "cloud-r002" &&
    descriptor.weather.runtimeKitSha256 ===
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
      const start = performance.now();
      const result = composeReviewedPlanet(kit, weather, input);
      return { ...result, buildMs: performance.now() - start };
    },
    release(assetKey: string) {
      const entry = registrations.get(assetKey);
      if (entry) {
        registrations.delete(assetKey);
        entry.assets.forEach(drop);
      }
      return { released: true as const };
    },
    dispose() {
      disposed = true;
      registrations.clear();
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
