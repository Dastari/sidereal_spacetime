/**
 * Prefab ship decal quads (name, number, emblem) from `DressedShip.decals`. Each decal is a quad
 * in the prefab frame with a DynamicTexture alpha mask; the ink colour comes from the theme and
 * is chosen for contrast against the slot the decal sits on. Presentation only.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { DecalPlacement, DressedShip } from "@sidereal/sim/ship-dresser";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import { SHIP_SLOGANS, SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { drawEmblemMask, drawLinesMask, drawNameMask } from "./decal-art";
import { setMeshRole } from "../mesh-roles";
import { applySurfaceFinish } from "../molded-plastic";

/** Extra lift along the normal on top of the dresser's 4 mm, against z-fighting. */
const LIFT = 0.0015;

const luminance = (c: readonly number[]) =>
  0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function quadSize(d: Pick<DecalPlacement, "corners">): [number, number] {
  const [a, b, , e] = d.corners;
  return [
    Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
    Math.hypot(e[0] - a[0], e[1] - a[1], e[2] - a[2]),
  ];
}

/**
 * Whether a decal sits on a (primary) wing/armour plate rather than a secondary logo module.
 * Local heuristic until the dresser reports the backing slot: numbers are always plate decals,
 * plate emblems are square while the roof logo emblem is 2:1.
 */
export function decalOnPlate(
  d: Pick<DecalPlacement, "kind" | "corners">,
): boolean {
  if (d.kind === "number") return true;
  if (d.kind !== "emblem") return false;
  const [w, h] = quadSize(d);
  return Math.abs(w - h) < 0.05 * Math.max(w, h);
}

/**
 * Ink colour for a decal: contrast against its backing slot. Every flat roof plate of the authored
 * hull is `secondary`; on the generated hull only the logo modules are, and its plates `primary`.
 */
export function decalInk(
  theme: ShipThemeId,
  decal: Pick<DecalPlacement, "kind" | "corners" | "light" | "accent">,
  authored: boolean,
  /** On a hull built from layers every mark has a board of its own behind it. */
  layered = false,
): [number, number, number] {
  const t = SHIP_THEMES[theme];
  if (layered)
    return (decal.light &&
      luminance(shipStructurePaint(theme).hull.primary) > 0.18) ||
      // White plates, as those of the Watch. Red and gold ones keep the bright ink.
      (decal.accent && luminance(t.slots.accent.colour) > 0.5)
      ? t.inkOnLight
      : t.inkOnDark;
  const backing =
    !authored && decalOnPlate(decal)
      ? t.slots.primary.colour
      : t.slots.secondary.colour;
  return luminance(backing) > 0.18 ? t.inkOnLight : t.inkOnDark;
}

export interface DecalSlot {
  decal: DecalPlacement;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DecalHandle {
  mesh: Mesh;
  decal: DecalPlacement;
  /** Drawn on the authored hull, not the generated one. */
  authored: boolean;
  /** Drawn on a hull built from layers (`structure/ship.ts`). */
  layered: boolean;
  material: PBRMaterial;
  texture: DynamicTexture;
  /** Present when multiple decals share one atlas mesh and texture. */
  slots?: readonly DecalSlot[];
}

/** Pad-printed ink: a mask of the letters over the plate beneath it. */
export function decalMaterial(
  name: string,
  scene: Scene,
  texture: DynamicTexture,
): PBRMaterial {
  const material = new PBRMaterial(name, scene);
  material.albedoTexture = texture;
  material.useAlphaFromAlbedoTexture = true;
  material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  // Pre-finish response (restored when the F3 debug window turns the plastic finish off).
  material.metallic = 0;
  material.roughness = 0.55;
  // The same finish and grading as the plate beneath it.
  applySurfaceFinish(material, "plastic-light");
  material.zOffset = -2;
  return material;
}

const ATLAS_ALIGN = 32;
const DECAL_WIDTH = 512;

function nextPow2(n: number): number {
  let p = 64;
  while (p < n) p *= 2;
  return p;
}

function decalText(
  d: DecalPlacement,
  dressed: DressedShip,
  theme: ShipThemeId,
): string | null | undefined {
  const text =
    d.kind === "name"
      ? dressed.markings.name
      : d.kind === "number"
        ? dressed.markings.number
        : d.kind === "slogan"
          ? (SHIP_SLOGANS[theme] ?? dressed.markings.number)
          : null;
  if (d.kind === "emblem" && dressed.markings.emblem === "none")
    return undefined;
  if (text !== null && !text.trim()) return undefined;
  return text;
}

function decalHeight(d: DecalPlacement): number {
  const [w, h] = quadSize(d);
  return Math.max(
    32,
    Math.min(1024, Math.round((DECAL_WIDTH * h) / Math.max(w, 1e-3) / 8) * 8),
  );
}

function drawSlot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string | null,
  emblem: DressedShip["markings"]["emblem"],
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.translate(x, y);
  if (text?.includes("\n")) drawLinesMask(ctx, w, h, text.split("\n"));
  else if (text !== null) drawNameMask(ctx, w, h, text);
  else drawEmblemMask(ctx, w, h, emblem);
  ctx.restore();
}

const waiting = new WeakMap<Scene, (() => void)[]>();
/** Ships can finish loading together. Admit just one exterior sheet per picture
 * across the whole scene, even when the world loop has yet to start. */
export function nextDecalSheet(scene: Scene) {
  return new Promise<void>((done) => {
    const queue = waiting.get(scene);
    if (queue) return void queue.push(done);
    const turns = [done];
    waiting.set(scene, turns);
    function next() {
      turns.shift()!();
      if (turns.length) requestAnimationFrame(next);
      else waiting.delete(scene);
    }
    requestAnimationFrame(next);
  });
}

/** Each sheet can be drawn and uploaded in a separate frame while the exterior is hidden. */
export function* decalAtlases(
  scene: Scene,
  parent: TransformNode,
  dressed: DressedShip,
  theme: ShipThemeId,
  authored: boolean,
  layered = false,
  outside = false,
) {
  type Item = { decal: DecalPlacement; text: string | null; th: number };
  const byView = new Map<string, Item[]>();
  for (const d of dressed.decals) {
    const text = decalText(d, dressed, theme);
    if (text === undefined) continue;
    const th = decalHeight(d);
    // Of a ship seen from outside: all its marks, and those that a name of its own replaces.
    const sheet =
        !outside || d.view === "deck"
          ? d.view
          : d.kind === "name"
            ? "name"
            : "marks",
      list = byView.get(sheet) ?? [];
    list.push({ decal: d, text, th });
    byView.set(sheet, list);
  }
  for (const [view, items] of byView) yield () => drawAtlas(view, items);

  function drawAtlas(view: string, items: Item[]): DecalHandle {
    // Align every slot to 32 px vertically and 512 px horizontally inside a
    // power-of-two atlas so WebGL mipmap downsampling stays phase-aligned with
    // standalone decals (no half-texel mip shift on crisp text/emblems).
    const step = (th: number) =>
      Math.ceil((th + 16) / ATLAS_ALIGN) * ATLAS_ALIGN;
    const rawHeight = items.reduce((s, it) => s + step(it.th), 0);
    const cols = rawHeight <= 2048 ? 1 : rawHeight <= 4096 ? 2 : 4;
    const colY = new Array<number>(cols).fill(0);
    const slots: DecalSlot[] = [];
    for (const it of items) {
      let best = 0;
      for (let c = 1; c < cols; c++) if (colY[c] < colY[best]) best = c;
      const x = best * DECAL_WIDTH;
      const y = colY[best];
      colY[best] = y + step(it.th);
      slots.push({ decal: it.decal, x, y, width: DECAL_WIDTH, height: it.th });
    }
    const atlasW = cols * DECAL_WIDTH;
    const atlasH = nextPow2(Math.max(...colY));
    // The first context request selects CPU backing. A GPU canvas can make
    // the texture upload wait for every earlier draw to finish before readback.
    const canvas = scene.getEngine().createCanvas(atlasW, atlasH);
    canvas.getContext("2d", { willReadFrequently: true });
    const texture = new DynamicTexture(
      `prefab-decal-${dressed.id}-${view}`,
      canvas,
      scene,
      true,
    );
    texture.hasAlpha = true;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, atlasW, atlasH);
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      drawSlot(
        ctx,
        s.x,
        s.y,
        s.width,
        s.height,
        items[i].text,
        dressed.markings.emblem,
      );
    }
    texture.update(true);
    const material = decalMaterial(
      `prefab-decal-${dressed.id}-${view}`,
      scene,
      texture,
    );
    material.albedoColor = Color3.White();
    if (layered) {
      material.metallicF0Factor = 0.15;
      material.useRadianceOverAlpha = material.useSpecularOverAlpha = false;
    }
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    slots.forEach((slot, k) => {
      const d = slot.decal;
      const n = d.normal;
      for (const p of d.corners) {
        positions.push(
          p[0] + n[0] * LIFT,
          p[1] + n[1] * LIFT,
          p[2] + n[2] * LIFT,
        );
        normals.push(n[0], n[1], n[2]);
      }
      // Canvas y goes down while DynamicTexture uploads with invertY, so y = 0 maps to v = 1.
      const u0 = slot.x / atlasW;
      const u1 = (slot.x + slot.width) / atlasW;
      const vTop = 1 - slot.y / atlasH;
      const vBot = 1 - (slot.y + slot.height) / atlasH;
      uvs.push(u0, vBot, u1, vBot, u1, vTop, u0, vTop);
      const base = k * 4;
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    const mesh = new Mesh(`prefab-decal-${dressed.id}-${view}`, scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.indices = indices;
    vd.colors = new Array(slots.length * 16).fill(1);
    vd.applyToMesh(mesh, true);
    mesh.hasVertexAlpha = false;
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    mesh.material = material;
    mesh.parent = parent;
    mesh.isPickable = false;
    setMeshRole(mesh, "hull");
    if (outside && view === "name")
      mesh.metadata = { ...mesh.metadata, nameMark: true };
    const handle: DecalHandle = {
      mesh,
      decal: slots[0].decal,
      authored,
      layered,
      material,
      texture,
      slots,
    };
    applyDecalTheme(handle, theme);
    return handle;
  }
}

/** Build decal quads (parented to the prefab-frame node). When `atlas` is true,
 * decals sharing a view tag pack into one DynamicTexture, material and mesh. For a
 * ship that is only seen from "outside" all names share one and all others another. */
export function buildDecals(
  scene: Scene,
  parent: TransformNode,
  dressed: DressedShip,
  theme: ShipThemeId,
  authored: boolean,
  layered = false,
  atlas: boolean | "outside" = false,
): DecalHandle[] {
  if (atlas)
    return Array.from(
      decalAtlases(
        scene,
        parent,
        dressed,
        theme,
        authored,
        layered,
        atlas === "outside",
      ),
      (draw) => draw(),
    );
  const out: DecalHandle[] = [];
  dressed.decals.forEach((d, i) => {
    const text = decalText(d, dressed, theme);
    if (text === undefined) return;
    const tw = DECAL_WIDTH;
    const th = decalHeight(d);
    const texture = new DynamicTexture(
      `prefab-decal-${dressed.id}-${i}`,
      { width: tw, height: th },
      scene,
      true,
    );
    texture.hasAlpha = true;
    const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
    if (text?.includes("\n")) drawLinesMask(ctx, tw, th, text.split("\n"));
    else if (text !== null) drawNameMask(ctx, tw, th, text);
    else drawEmblemMask(ctx, tw, th, dressed.markings.emblem);
    texture.update(true);
    const material = decalMaterial(
      `prefab-decal-${dressed.id}-${i}`,
      scene,
      texture,
    );
    // The smooth wings end closer to a mark: its clear part must not shine beyond them.
    if (layered) {
      // Ink is matt: at a low angle it stays as dark as from above.
      material.metallicF0Factor = 0.15;
      material.useRadianceOverAlpha = material.useSpecularOverAlpha = false;
    }
    const mesh = new Mesh(`prefab-decal-${dressed.id}-${d.kind}-${i}`, scene);
    const n = d.normal;
    const lift = (p: readonly number[]) => [
      p[0] + n[0] * LIFT,
      p[1] + n[1] * LIFT,
      p[2] + n[2] * LIFT,
    ];
    const vd = new VertexData();
    vd.positions = d.corners.flatMap(lift);
    vd.normals = [0, 1, 2, 3].flatMap(() => [n[0], n[1], n[2]]);
    // Corners are [bottom-left, bottom-right, top-right, top-left] seen from outside. The canvas
    // has y down, and DynamicTexture uploads with invertY, so v = 1 is the canvas top.
    vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
    // White, as those that share a texture: on a torn hull they are burnt, with the same shader.
    vd.colors = new Array(16).fill(1);
    vd.indices = [0, 1, 2, 0, 2, 3];
    vd.applyToMesh(mesh);
    // Corners are counter-clockwise seen from outside (see makeMesh in ship-view.ts).
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    mesh.material = material;
    mesh.parent = parent;
    mesh.isPickable = false;
    setMeshRole(mesh, "hull");
    if (d.kind === "name") mesh.metadata = { ...mesh.metadata, nameMark: true };
    const handle = { mesh, decal: d, authored, layered, material, texture };
    applyDecalTheme(handle, theme);
    out.push(handle);
  });
  return out;
}

export function applyDecalTheme(handle: DecalHandle, theme: ShipThemeId) {
  if (handle.slots) {
    const colors = new Float32Array(handle.slots.length * 16);
    for (let i = 0; i < handle.slots.length; i++) {
      const [r, g, b] = decalInk(
        theme,
        handle.slots[i].decal,
        handle.authored,
        handle.layered,
      );
      const base = i * 16;
      for (let v = 0; v < 4; v++) {
        colors[base + v * 4] = r;
        colors[base + v * 4 + 1] = g;
        colors[base + v * 4 + 2] = b;
        colors[base + v * 4 + 3] = 1;
      }
    }
    handle.mesh.setVerticesData(VertexBuffer.ColorKind, colors, true);
    return;
  }
  handle.material.albedoColor = new Color3(
    ...decalInk(theme, handle.decal, handle.authored, handle.layered),
  );
}

/** Draws another name on the marks that show one. */
export function writeDecalName(handles: readonly DecalHandle[], name: string) {
  for (const { decal, texture, slots } of handles) {
    if (slots) {
      let dirty = false;
      const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
      for (const s of slots) {
        if (s.decal.kind !== "name") continue;
        drawSlot(ctx, s.x, s.y, s.width, s.height, name, "none");
        dirty = true;
      }
      if (dirty) texture.update(true);
      continue;
    }
    if (decal.kind !== "name") continue;
    const { width, height } = texture.getSize();
    drawNameMask(
      texture.getContext() as unknown as CanvasRenderingContext2D,
      width,
      height,
      name,
    );
    texture.update(true);
  }
}

export function disposeDecals(handles: readonly DecalHandle[]) {
  for (const h of handles) {
    h.mesh.dispose();
    h.material.dispose();
    h.texture.dispose();
  }
}
