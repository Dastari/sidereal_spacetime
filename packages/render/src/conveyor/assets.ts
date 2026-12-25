/** Conveyor and stock models for the local test factory (#469). Draft art, loaded
 * from the art library by the review page. Each look becomes a few merged parts, so
 * a whole factory draws with one call per part and any number of pieces. */
import "../gltf2-loader";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Scene } from "@babylonjs/core/scene";
import type { Dye } from "../atlas-paint";
import { factionFinishes } from "../faction-finishes";
import { applySurfaceFinish } from "../molded-plastic";

export type AssetUrl = (path: string) => string;
const PIECES = "conveyor/r002/pieces.glb";
const STOCK = "conveyor/r003/stock-";
export const STOCK_FILES = 3;

/** Faction paint per authored slot. Neutral slots keep their own colour. */
const PAINT: Record<string, keyof Dye> = {
  hull: "primary",
  trim: "secondary",
  accent: "accent",
  dark: "dark",
};
const NEUTRAL: Record<string, [number, number, number]> = {
  rubber: [0.022, 0.026, 0.036],
  metal: [0.42, 0.48, 0.56],
};
const linear = (hex: string) =>
  [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2) as [
    number,
    number,
    number,
  ];

/** Arms of a junction belong to different chains, so each is a belt of its own,
 * numbered like the slot it carries. */
export const ARMS = ["belt0", "belt1", "belt2", "belt3"] as const;
export type PartKind =
  | "body"
  | "metal"
  | "belt"
  | (typeof ARMS)[number]
  | "lamp"
  | "legs"
  | "table"
  | "swatch"
  | "gauge";
export const isBelt = (kind: PartKind) => kind.startsWith("belt");
type Shape = { kind: PartKind; data: VertexData };
/** Merged geometry per look. */
export type PieceShapes = Map<string, Shape[]>;

const merge = (parts: VertexData[]) => {
  const [first, ...rest] = parts;
  return rest.length ? (first.merge(rest) as VertexData) : first;
};
export function paintOf(faction: string): Dye {
  const finish = factionFinishes.find((f) => f.id === faction);
  if (!finish) throw Error("Unknown faction " + faction);
  return finish.dye;
}
export async function loadPieceShapes(
  scene: Scene,
  url: AssetUrl,
  faction: string,
): Promise<PieceShapes> {
  const container = await LoadAssetContainerAsync(url(PIECES), scene);
  const dye = paintOf(faction);
  const groups = new Map<string, Map<PartKind, VertexData[]>>();
  for (const mesh of container.meshes) {
    const [look, part, slot] = mesh.name.split(":");
    if (!slot || !(mesh instanceof Mesh)) continue;
    mesh.computeWorldMatrix(true);
    const data = VertexData.ExtractFromMesh(mesh, true, true);
    data.transform(mesh.getWorldMatrix());
    const kind: PartKind =
      slot === "metal" && part === "body" ? "metal" : (part as PartKind);
    if (
      isBelt(kind) ||
      kind === "lamp" ||
      kind === "swatch" ||
      kind === "gauge"
    ) {
      data.colors = null;
    } else {
      const rgb = PAINT[slot] ? linear(dye[PAINT[slot]]) : NEUTRAL[slot];
      const n = data.positions!.length / 3;
      const colors = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) colors.set([...rgb, 1], i * 4);
      data.colors = colors;
      data.uvs = null;
    }
    const kinds = groups.get(look) ?? new Map<PartKind, VertexData[]>();
    groups.set(look, kinds);
    kinds.set(kind, [...(kinds.get(kind) ?? []), data]);
  }
  container.dispose();
  return new Map(
    [...groups].map(([look, kinds]) => [
      look,
      [...kinds].map(([kind, parts]) => ({ kind, data: merge(parts) })),
    ]),
  );
}
/** Stand-in for goods that have no belt model yet. */
export function crateShape() {
  const data = CreateBoxVertexData({ width: 0.34, height: 0.24, depth: 0.3 });
  const n = data.positions!.length / 3;
  const colors = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    data.positions![i * 3 + 1] += 0.12;
    colors.set([0.34, 0.27, 0.16, 1], i * 4);
  }
  data.colors = colors;
  data.uvs = null;
  // Wound like the imported models.
  data.indices!.reverse();
  return data;
}
export async function loadStock(scene: Scene, url: AssetUrl) {
  const shapes = new Map<string, VertexData>();
  await Promise.all(
    Array.from({ length: STOCK_FILES }, async (_, i) => {
      const container = await LoadAssetContainerAsync(
        url(STOCK + (i + 1) + ".glb"),
        scene,
      );
      for (const mesh of container.meshes) {
        if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
        mesh.computeWorldMatrix(true);
        const data = VertexData.ExtractFromMesh(mesh, true, true);
        data.transform(mesh.getWorldMatrix());
        data.uvs = null;
        shapes.set(mesh.name, data);
      }
      container.dispose();
    }),
  );
  return shapes;
}

/** Rubber belt with chevrons that point along the travel. One tile is half a slot,
 * so a belt that stops at the end of a beat always stops on the same picture. */
function beltTexture(scene: Scene) {
  const w = 64,
    h = 32;
  const pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const across = Math.abs(x + 0.5 - w / 2) / (w / 2);
      // The glTF exporter counts V downwards.
      const along = 1 - (y + 0.5) / h;
      const tip = (((along + across * 0.62) % 1) + 1) % 1;
      const chevron = across < 0.62 && tip > 0.3 && tip < 0.56;
      const cleat = (((along * 2) % 1) + 1) % 1 < 0.12;
      const edge = across > 0.86;
      const tone = edge ? 34 : chevron ? 112 : cleat ? 38 : 60;
      pixels.set([tone, tone + 4, tone + 12, 255], (y * w + x) * 4);
    }
  const texture = RawTexture.CreateRGBATexture(
    pixels,
    w,
    h,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.wrapU = Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 8;
  texture.vScale = 2;
  return texture;
}

export function conveyorMaterials(scene: Scene) {
  const make = (name: string) => {
    const m = new PBRMaterial("conveyor " + name, scene);
    m.albedoColor = Color3.White();
    return m;
  };
  const plastic = applySurfaceFinish(make("plastic"), "plastic-light");
  const metal = applySurfaceFinish(make("metal"), "metal");
  const stock = applySurfaceFinish(make("stock"), "plastic-colour");
  const moving = applySurfaceFinish(make("belt"), "rubber");
  moving.albedoTexture = beltTexture(scene);
  const still = applySurfaceFinish(make("still belt"), "rubber");
  still.albedoTexture = beltTexture(scene);
  // Status lights glow without a real light, and stay readable in shadow.
  const lamp = make("lamp");
  lamp.unlit = true;
  return {
    plastic,
    metal,
    stock,
    moving,
    still,
    lamp,
    /** Belt travel in slots. */
    travel(slots: number) {
      (moving.albedoTexture as Texture).vOffset = (2 * slots) % 1;
    },
  };
}
export type ConveyorMaterials = ReturnType<typeof conveyorMaterials>;

/** A mesh drawn many times. Slots are written each frame and then committed. */
export class Batch {
  private matrices: Float32Array;
  private colours?: Float32Array;
  count = 0;
  private capacity: number;
  constructor(
    readonly mesh: Mesh,
    capacity: number,
    private readonly tinted: boolean,
  ) {
    this.capacity = capacity;
    this.matrices = new Float32Array(capacity * 16);
    if (tinted) this.colours = new Float32Array(capacity * 4).fill(1);
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = true;
    this.bind();
  }
  private bind() {
    this.mesh.thinInstanceSetBuffer("matrix", this.matrices, 16, false);
    if (this.colours)
      this.mesh.thinInstanceSetBuffer("color", this.colours, 4, false);
  }
  reset() {
    this.count = 0;
  }
  private grow() {
    if (this.count === this.capacity) {
      this.capacity *= 2;
      const matrices = new Float32Array(this.capacity * 16);
      matrices.set(this.matrices);
      this.matrices = matrices;
      if (this.colours) {
        const colours = new Float32Array(this.capacity * 4).fill(1);
        colours.set(this.colours);
        this.colours = colours;
      }
      this.bind();
    }
  }
  put(matrix: Matrix) {
    this.grow();
    matrix.copyToArray(this.matrices, this.count++ * 16);
  }
  /** World metres (x east, y north, z up), yaw and slope in radians. */
  add(
    x: number,
    y: number,
    z: number,
    yaw = 0,
    pitch = 0,
    scale = 1,
    stretch = scale,
    tint?: readonly number[],
  ) {
    this.grow();
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      cp = Math.cos(pitch),
      sp = Math.sin(pitch);
    const m = this.matrices,
      o = this.count * 16;
    // World XY maps to renderer X/-Z.
    m[o] = c * cp * stretch;
    m[o + 1] = sp * stretch;
    m[o + 2] = -s * cp * stretch;
    m[o + 3] = 0;
    m[o + 4] = -c * sp * scale;
    m[o + 5] = cp * scale;
    m[o + 6] = s * sp * scale;
    m[o + 7] = 0;
    m[o + 8] = s * scale;
    m[o + 9] = 0;
    m[o + 10] = c * scale;
    m[o + 11] = 0;
    m[o + 12] = x;
    m[o + 13] = z;
    m[o + 14] = -y;
    m[o + 15] = 1;
    if (this.tinted && tint) this.colours!.set(tint, this.count * 4);
    this.count++;
  }
  commit() {
    this.mesh.thinInstanceCount = this.count;
    this.mesh.setEnabled(this.count > 0);
    if (!this.count) return;
    this.mesh.thinInstanceBufferUpdated("matrix");
    if (this.tinted) this.mesh.thinInstanceBufferUpdated("color");
  }
}
export function batchMesh(
  name: string,
  data: VertexData,
  scene: Scene,
  material: PBRMaterial,
  tinted = false,
  capacity = 32,
) {
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  // glTF triangles wind the other way from Babylon's own shapes. Without this
  // the outside is culled and only the unlit inside shows.
  mesh.sideOrientation = scene.useRightHandedSystem
    ? Material.CounterClockWiseSideOrientation
    : Material.ClockWiseSideOrientation;
  if (tinted) mesh.removeVerticesData(VertexBuffer.ColorKind);
  mesh.material = material;
  return new Batch(mesh, capacity, tinted);
}
