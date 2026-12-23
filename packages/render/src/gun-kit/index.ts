/**
 * The guns and mounts that ships and stations share (#761), made by
 * scripts/art_library/gun_kit. A gun's own frame has its origin on the turning
 * axis at the underside of its foot, looks along -Z and has the nodes of the
 * mount standard: `yaw` > `pitch` > `barrel` > `spin`.
 *
 * Lamps are a texel of a small table for each state, so a gun is one material
 * and guns of one kind in one state are drawn together.
 */
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_SLOTS,
} from "../station/geometry";
import {
  STATION_LAMP_GAIN,
  stationKitFaction,
  stationKitTables,
} from "../station-kit/paints";
import list from "./gun-kit.json";

export type GunKitNode = "frame" | "yaw" | "pitch" | "barrel" | "spin";
type Point = readonly [number, number, number];
export interface GunKitPiece {
  /** Near and far version. */
  files: readonly { file: string; bytes: number; sha256: string }[];
  triangles: readonly number[];
  /** Places by name, in the rest pose. */
  sockets: Readonly<Record<string, Point>>;
  /** Where the barrels tilt. */
  pivot?: Point;
}
const pieces = new Map(
  Object.entries(list.pieces as unknown as Record<string, GunKitPiece>),
);
export const gunKitPiece = (id: string) => pieces.get(id);
export const gunKitIds = () => [...pieces.keys()];
export const gunKitUrl = (file: string) =>
  `/assets/gun-kit/${list.revision}/${file}`;

const SIZES = ["sm", "md", "lg", "xl"];
/** A ring carries a gun one size smaller. */
export function turretFor(component: string): string | undefined {
  const size = SIZES.indexOf(component.split(".").at(-1)!),
    mount = `mount.turret.${SIZES[size + 1]}`;
  return size >= 0 && pieces.has(mount) ? mount : undefined;
}
/** Muzzles in the gun's own frame, in the order of the barrels. */
export const gunMuzzles = (component: string): Point[] =>
  Object.entries(pieces.get(component)?.sockets ?? {}).flatMap(([name, at]) =>
    name.startsWith("socket.muzzle") ? [at] : [],
  );

export const GUN_STATES = ["idle", "tracking", "firing", "off"] as const;
export type GunState = (typeof GUN_STATES)[number];
/** Share of a lamp's full light: power lamps and lamps that say it is armed. */
export const GUN_LAMPS: Readonly<
  Record<GunState, readonly [power: number, armed: number]>
> = {
  idle: [0.4, 0],
  tracking: [1, 0.4],
  firing: [1.6, 0.5],
  off: [0, 0],
};

const dimmed = (byte: number, share: number) => {
  const v = byte / 255,
    linear = (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * share,
    out =
      linear <= 0.0031308
        ? linear * 12.92
        : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(255 * Math.min(1, out));
};

/** The paint of a faction with its lamps in every state. */
export function createGunMaterials(scene: Scene, factionId?: string) {
  const paint = stationKitTables([
      stationKitFaction(factionId) ?? "federation",
    ]),
    // The armed lamps are amber for every faction.
    amber = stationKitTables(["safety"]).emissive;
  const table = (data: Uint8Array, name: string) => {
    const texture = RawTexture.CreateRGBATexture(
      data,
      COLUMNS,
      1,
      scene,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
    );
    texture.name = name;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    return texture;
  };
  const colors = table(paint.albedo, "gun-paint"),
    surface = table(paint.finish, "gun-finish");
  const made = new Map<GunState, PBRMaterial>();
  return {
    of(state: GunState): PBRMaterial {
      let material = made.get(state);
      if (material) return material;
      const light = paint.emissive.slice(),
        [power, armed] = GUN_LAMPS[state];
      STATION_SLOTS.forEach((slot, column) => {
        const from = slot.startsWith("emit_b") ? amber : paint.emissive,
          share = slot.startsWith("emit_b") ? armed : power;
        for (let k = 0; k < 3; k++)
          light[column * 4 + k] = slot.startsWith("emit")
            ? dimmed(from[column * 4 + k]!, share)
            : 0;
      });
      material = new PBRMaterial(`gun-kit:${state}`, scene);
      material.albedoTexture = colors;
      material.emissiveTexture = table(light, `gun-lamps:${state}`);
      material.emissiveColor = Color3.White();
      material.emissiveIntensity = STATION_LAMP_GAIN;
      material.metallicTexture = surface;
      material.useRoughnessFromMetallicTextureAlpha = false;
      material.useRoughnessFromMetallicTextureGreen = true;
      material.useMetallnessFromMetallicTextureBlue = true;
      material.metallic = 1;
      material.roughness = 1;
      made.set(state, material);
      return material;
    },
    dispose() {
      for (const material of made.values()) {
        material.emissiveTexture?.dispose();
        material.dispose();
      }
      colors.dispose();
      surface.dispose();
    },
  };
}
export type GunMaterials = ReturnType<typeof createGunMaterials>;

const files = new Map<string, Promise<Uint8Array>>();
function read(file: string) {
  let pending = files.get(file);
  if (!pending) {
    pending = fetch(gunKitUrl(file))
      .then(async (response) => {
        if (!response.ok) throw new Error(`${file}: ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
      })
      .catch((error: unknown) => {
        files.delete(file);
        throw error;
      });
    files.set(file, pending);
  }
  return pending;
}

/** The meshes of a piece by their node, each in the frame of its node. */
export async function loadGunKitPiece(
  scene: Scene,
  id: string,
  far: boolean,
  bytes: (file: string) => Promise<Uint8Array> = read,
): Promise<Map<GunKitNode, Mesh>> {
  const file = pieces.get(id)?.files[far ? 1 : 0]?.file;
  if (!file) return new Map();
  const asset = await SceneLoader.LoadAssetContainerAsync(
    "",
    await bytes(file),
    scene,
    undefined,
    ".glb",
  );
  const parts = new Map<GunKitNode, Mesh>();
  for (const mesh of asset.meshes) {
    if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
    const part = new Mesh(`gun-kit:${id}:${mesh.name}`, scene);
    VertexData.ExtractFromMesh(mesh, true, true).applyToMesh(part);
    // A new mesh shows the other side of its faces than one from a file.
    part.sideOrientation = mesh.sideOrientation;
    part.hasVertexAlpha = false;
    part.isVisible = false;
    part.isPickable = false;
    parts.set(mesh.name as GunKitNode, part);
  }
  asset.dispose();
  return parts;
}
