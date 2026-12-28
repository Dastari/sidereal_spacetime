import type { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import {
  referenceMaterial,
  type ReferenceMaterialRole,
} from "./planet_reference_materials";
import { acquireReferenceTransmission } from "./planet_reference_transmission";
import { applyNativeGeology } from "./native-geology";
import type { PlanetPart } from "./coarser-planet";
import { moonTint, surfaceGain } from "./surface-roles";

export interface ReviewedMaterialHeader {
  readonly layout: string;
  readonly materials: readonly ReferenceMaterialRole[];
}

/** Body-owned PBR/textures; compatible retained levels use the same objects. */
export async function createReviewedMaterialSet(
  scene: Scene,
  options: {
    header: ReviewedMaterialHeader;
    textureBaseURL: string;
    weatherHeader?: ReviewedMaterialHeader;
    weatherTextureBaseURL?: string;
    signal?: AbortSignal;
  },
) {
  const materials: PBRMaterial[] = [],
    textures = new Set<Texture>();
  const pending = new Map<string, Promise<Texture>>();
  let weather: PBRMaterial | undefined;
  let transmission: ReturnType<typeof acquireReferenceTransmission> | undefined;
  let disposed = false;
  const loadingRejects = new Set<(error: Error) => void>();
  let sceneDispose:
    ReturnType<typeof scene.onDisposeObservable.add> | undefined;
  const check = () => {
    if (disposed || options.signal?.aborted || scene.isDisposed)
      throw new Error("Planet material loading cancelled");
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    options.signal?.removeEventListener("abort", dispose);
    if (sceneDispose) scene.onDisposeObservable.remove(sceneDispose);
    for (const reject of loadingRejects)
      reject(new Error("Planet material loading cancelled"));
    loadingRejects.clear();
    transmission?.dispose();
    materials.forEach((material) => material.dispose(false, false));
    weather?.dispose(false, false);
    textures.forEach((texture) => texture.dispose());
    textures.clear();
  };
  options.signal?.addEventListener("abort", dispose, { once: true });
  sceneDispose = scene.onDisposeObservable.add(dispose);
  function load(
    file: string,
    role: ReferenceMaterialRole,
    linear: boolean,
    alpha: boolean,
    base: string,
  ) {
    check();
    if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|ktx2|basis)$/i.test(file))
      throw new Error("Invalid native texture filename");
    // Kits name the reviewed PNG; the game gets the same pixels as WebP
    // (scripts/art_library/planet_pictures.py).
    const url = base + file.replace(/\.png$/i, ".webp"),
      key = `${url}:${role.invertY ?? false}:${linear}:${alpha}`;
    let value = pending.get(key);
    if (!value) {
      value = new Promise<Texture>((resolve, reject) => {
        loadingRejects.add(reject);
        const texture = new Texture(
          url,
          scene,
          false,
          role.invertY ?? false,
          Texture.TRILINEAR_SAMPLINGMODE,
          () => {
            loadingRejects.delete(reject);
            try {
              check();
              resolve(texture);
            } catch (error) {
              texture.dispose();
              reject(error);
            }
          },
          (message) => {
            loadingRejects.delete(reject);
            reject(new Error(message ?? "Native texture failed"));
          },
        );
        texture.gammaSpace = !linear;
        texture.hasAlpha = alpha;
        textures.add(texture);
      });
      pending.set(key, value);
    }
    return value;
  }
  async function finish(
    material: PBRMaterial,
    role: ReferenceMaterialRole,
    base: string,
  ) {
    if (role.baseColorTexture)
      material.albedoTexture = await load(
        role.baseColorTexture,
        role,
        role.textureColorSpace === "linear",
        role.useTextureAlpha ??
          (role.alphaMode === "BLEND" || role.alphaMode === "MASK"),
        base,
      );
    if (role.normalTexture) {
      material.bumpTexture = await load(
        role.normalTexture,
        role,
        true,
        false,
        base,
      );
      material.bumpTexture.level = role.normalScale ?? 1;
      material.invertNormalMapX = !scene.useRightHandedSystem;
      material.invertNormalMapY = scene.useRightHandedSystem;
    }
    if (role.emissiveTexture)
      material.emissiveTexture = await load(
        role.emissiveTexture,
        role,
        false,
        false,
        base,
      );
    if (role.clearcoatNormalTexture) {
      material.clearCoat.bumpTexture = await load(
        role.clearcoatNormalTexture,
        role,
        true,
        false,
        base,
      );
      material.invertNormalMapX = !scene.useRightHandedSystem;
      material.invertNormalMapY = scene.useRightHandedSystem;
    }
    if (role.metallicRoughnessTexture) {
      material.metallicTexture = await load(
        role.metallicRoughnessTexture,
        role,
        true,
        false,
        base,
      );
      material.useRoughnessFromMetallicTextureGreen = true;
      material.useRoughnessFromMetallicTextureAlpha = false;
      material.useMetallnessFromMetallicTextureBlue = true;
    }
    check();
  }
  try {
    check();
    // Daylight controls direct light. Native geology grades the shaded colour
    // separately, leaving the authored PBR maps and factors intact.
    const daylight = daylightGain(options.header.layout);
    for (const role of options.header.materials) {
      const material = referenceMaterial(scene, role);
      applyNativeGeology(material, options.header.layout, role.name);
      moonColour(material, role.name);
      material.directIntensity =
        daylight === 1 ? 1 : daylight * surfaceGain(role.name);
      materials.push(material);
    }
    await Promise.all(
      materials.map((material, index) =>
        finish(
          material,
          options.header.materials[index],
          options.textureBaseURL,
        ),
      ),
    );
    check();
    if (options.weatherHeader?.layout === "toxic-fog-banks") {
      const role = options.weatherHeader.materials[0];
      if (!role.baseColorTexture || role.alphaMode !== "BLEND")
        throw new Error(
          "Native Toxic fog requires its authored density texture",
        );
      weather = referenceMaterial(scene, role);
      await finish(weather, role, options.weatherTextureBaseURL!);
    } else if (options.weatherHeader) {
      const role = options.weatherHeader.materials[0];
      weather = new PBRMaterial("native-planet-weather", scene);
      weather.roughness = role.roughness ?? 0.95;
      weather.albedoColor = Color3.FromArray(role.linearColor);
      weather.metallic = 0;
      weather.directIntensity = 2.4;
      if (options.weatherHeader.layout === "cloud-banks") {
        // The pale skylight keeps distant silhouettes visible on the dark limb.
        weather.emissiveColor.set(0.15, 0.14, 0.31);
        weather.directIntensity = 2.8;
      }
      weather.subSurface.isTranslucencyEnabled = true;
      weather.subSurface.translucencyIntensity = 0.35;
      weather.subSurface.maximumThickness = 0.08;
    }
    check();
    transmission = acquireReferenceTransmission(scene, materials);
    const far = new Map<string, PBRMaterial>();
    return {
      materials,
      weather,
      transmission,
      /** Several of them in one for the version far away: opaque, their colours are in the corners. */
      joined({
        roles,
        roughness,
        metallic,
      }: NonNullable<PlanetPart["joined"]>) {
        check();
        const key = roles.join(),
          known = far.get(key);
        if (known) return known;
        const first = options.header.materials[roles[0]!]!,
          material = referenceMaterial(scene, {
            ...first,
            ...{ linearColor: [1, 1, 1], roughness, metallic },
          });
        applyNativeGeology(material, options.header.layout, first.name);
        material.directIntensity = materials[roles[0]!]!.directIntensity;
        materials.push(material);
        far.set(key, material);
        return material;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

function moonColour(material: PBRMaterial, role: string) {
  const tint = moonTint(role);
  if (!tint) return;
  const { albedoColor } = material;
  albedoColor.set(
    albedoColor.r * tint[0],
    albedoColor.g * tint[1],
    albedoColor.b * tint[2],
  );
}

function daylightGain(layout: string) {
  switch (layout) {
    case "temperate-native-continents":
    case "ocean-island-geology":
      return 1.95;
    case "single-glacial-cut-diagnostic":
    case "ice-moon-glacial":
      return 1.6;
    case "rocky-crater-geology":
      return 1.75;
    case "connected-toxic-crust":
    case "toxic-moon-craters":
      return 1.95;
    case "crystal-geology":
      return 2.1;
    case "crystal-moon-native-body":
      return 1.75;
    case "volcanic-regional-geology":
    case "volcanic-moon-craters":
      return 1.65;
    case "solid-moon-craters":
    case "hybrid-moon-craters":
      return 1.9;
    case "desert-geology":
      return 1.7;
    case "gas-bands-and-rings":
      return 1.84;
    default:
      return 1;
  }
}
