import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import { createPlanetIceCopy, type PlanetIceCopy } from "./planet-ice-copy";
import { PBRMaterialLoadingAdapter } from "@babylonjs/loaders/glTF/2.0/pbrMaterialLoadingAdapter";
export type ReferenceTransmissionRole = {
  transmissionFactor?: number;
  thicknessFactor?: number;
  attenuationColor?: readonly number[];
  attenuationDistance?: number;
};
/** Match the installed glTF transmission/volume adapter. Source alpha stays
 * independent: transmission is not an opacity fade or an emissive replacement. */
export function applyReferenceTransmission(
  material: PBRMaterial,
  role: ReferenceTransmissionRole,
) {
  const transmission = role.transmissionFactor ?? 0,
    thickness = role.thicknessFactor ?? 0,
    distance = role.attenuationDistance ?? Number.MAX_VALUE,
    color = role.attenuationColor ?? [1, 1, 1];
  if (
    !Number.isFinite(transmission) ||
    transmission < 0 ||
    transmission > 1 ||
    !Number.isFinite(thickness) ||
    thickness < 0 ||
    !Number.isFinite(distance) ||
    distance <= 0 ||
    color.length !== 3 ||
    color.some((v) => !Number.isFinite(v) || v < 0 || v > 1)
  )
    throw new Error("Invalid authored transmission/volume values");
  if (transmission === 0) return;
  const adapter = new PBRMaterialLoadingAdapter(material);
  adapter.configureTransmission();
  adapter.transmissionWeight = transmission;
  if (thickness > 0) {
    adapter.configureVolume();
    adapter.geometryThinWalled = false;
    adapter.transmissionColor = Color3.FromArray(color);
    adapter.transmissionDepth = distance;
    adapter.volumeThickness = thickness;
  }
}
type Lease = {
  copy: PlanetIceCopy;
  keep: ReturnType<Scene["onBeforeRenderObservable"]["add"]>;
  owners: number;
  materials: Map<PBRMaterial, number>;
};
const leases = new WeakMap<Scene, Lease>();
/** One picture of what lies behind the ice per scene, shared across body materials and every retained LOD.
 * Babylon's glTF helper is not used: its picture holds the whole scene. Once a model with glass was loaded, a
 * ship for example, that helper takes over every clear material that a mesh receives. The ice takes its own
 * picture back before the frame is drawn, or the whole scene would be drawn twice. */
export function acquireReferenceTransmission(
  scene: Scene,
  materials: readonly PBRMaterial[],
) {
  const glass = new Set(
    materials.filter(
      (m) =>
        m.subSurface.isRefractionEnabled &&
        m.subSurface.refractionIntensity > 0,
    ),
  );
  if (!glass.size) return { target: undefined, dispose() {} };
  if ([...glass].some((m) => m.getScene() !== scene))
    throw new Error("Transmission materials must belong to this scene");
  let lease = leases.get(scene);
  if (!lease) {
    const owned = new Map<PBRMaterial, number>();
    const copy = createPlanetIceCopy(scene, owned);
    lease = {
      copy,
      keep: scene.onBeforeRenderObservable.add(() => {
        for (const { subSurface } of owned.keys())
          if (subSurface.refractionTexture !== copy.target)
            subSurface.refractionTexture = copy.target;
      }),
      owners: 0,
      materials: owned,
    };
    leases.set(scene, lease);
  }
  lease.owners++;
  const { target } = lease.copy;
  for (const material of glass) {
    lease.materials.set(material, (lease.materials.get(material) ?? 0) + 1);
    material.subSurface.refractionTexture = target;
  }
  let disposed = false;
  return {
    target,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const material of glass) {
        const owners = lease!.materials.get(material)! - 1;
        if (owners > 0) lease!.materials.set(material, owners);
        else {
          lease!.materials.delete(material);
          if (material.subSurface.refractionTexture === target)
            material.subSurface.refractionTexture = null;
        }
      }
      lease!.owners--;
      if (lease!.owners === 0) {
        scene.onBeforeRenderObservable.remove(lease!.keep);
        lease!.copy.dispose();
        leases.delete(scene);
      }
    },
  };
}
