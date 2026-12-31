import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationFacing } from "@sidereal/content/station-wayfinding";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import { setMeshRole } from "../mesh-roles";
import { buildWhenQuiet, shaderSample } from "../shader-keeping";
import {
  neonStrokes,
  type NeonStrokes,
} from "@sidereal/content/station-neon-strokes";
import { frontOnly, signColor } from "./quads";
import { createWallParts, type WallPart, type WallState } from "./wall-parts";

/**
 * Neon for the shops. The tubes are real geometry; the glow around them is
 * drawn once into one shared picture, so it stays soft and still at any
 * distance and needs no screen-wide glow pass.
 */
export interface NeonSign {
  id: string;
  text: string;
  icon?: string;
  color: string;
  /** Middle of the lowest line of the letters. */
  at: StationPoint;
  z: number;
  facing: StationFacing;
  /** Height of a capital in metres, and the widest the sign may be. */
  cap: number;
  maxWidth: number;
  /** How far it leans back, in radians. */
  lean?: number;
  lit?: boolean;
  /** Now and then a tube stutters for a moment. */
  flicker?: boolean;
  /** Drawn only while its wall is like this. */
  on?: WallPart;
}

const HALO_W = 2048,
  HALO_H = 1024,
  UNIT = 64,
  SPREAD = 0.62;
/** A black spot at the edge of the picture: adds no light. */
const DARK: [number, number, number, number] = [0, 0, 0, 0];
const TUBE_M = 0.034,
  /** Three-point front-facing ridge (left, front crest, right): unlit tubes need no back faces or end caps. */
  RIDGE = 3,
  /** Spatial tile size (metres) when a corridor's neon signs span > 20 m. */
  NEON_TILE_M = 16;

export interface NeonGlow {
  texture: DynamicTexture;
  /** Halo for a text, drawn on first use. Pass `defer=true` to batch canvas
   * draws and upload once via `flush()`. */
  halo(
    text: string,
    icon?: string,
    defer?: boolean,
  ): { shape: NeonStrokes; uv: [number, number, number, number] };
  /** Upload any deferred halo draws to the GPU texture once. */
  flush?(): void;
}
export function createNeonGlow(scene: Scene): NeonGlow {
  const texture = new DynamicTexture(
    "station-neon-halo",
    { width: HALO_W, height: HALO_H },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  // Before the first sign there is only a disabled shader sample. Let
  // it compile without uploading an empty 2048 × 1024 atlas. Every live
  // halo asks for its pixels below before its mesh exists.
  texture.isBlocking = false;
  texture.hasAlpha = false;
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  const c = texture.getContext() as unknown as CanvasRenderingContext2D;
  c.fillStyle = "#000";
  c.fillRect(0, 0, HALO_W, HALO_H);
  const known = new Map<string, ReturnType<NeonGlow["halo"]>>();
  let x = 0,
    y = 0,
    row = 0,
    dirty = false;
  const upload = () => {
    if (!dirty) return;
    dirty = false;
    texture.update();
    texture.isBlocking = true;
  };
  return {
    texture,
    flush: upload,
    halo(text, icon, defer = false) {
      const key = `${icon ?? ""}/${text}`;
      const old = known.get(key);
      if (old) return old;
      const shape = neonStrokes(text, icon);
      const k = Math.min(UNIT, (HALO_W - 2) / (shape.width + SPREAD * 2));
      const w = Math.ceil((shape.width + SPREAD * 2) * k),
        h = Math.ceil((shape.high - shape.low + SPREAD * 2) * k);
      if (x + w > HALO_W) [x, y, row] = [0, y + row, 0];
      if (y + h > HALO_H) {
        // No room left: this sign shines without a glow rather than not at all.
        console.warn(`No room for the glow of "${text}"`);
        const bare = { shape, uv: DARK };
        known.set(key, bare);
        return bare;
      }
      c.save();
      c.beginPath();
      c.rect(x, y, w, h);
      c.clip();
      c.globalCompositeOperation = "lighter";
      c.lineCap = c.lineJoin = "round";
      // Only the shadow shows: the strokes themselves lie off the canvas.
      const away = HALO_W * 4;
      c.shadowOffsetX = away;
      c.strokeStyle = "#fff";
      for (const [blur, alpha, width] of [
        [0.1, 0.5, 0.05],
        [0.34, 0.42, 0.1],
        [1.0, 0.5, 0.2],
      ]) {
        c.shadowBlur = blur * k;
        c.shadowColor = `rgba(255,255,255,${alpha})`;
        c.lineWidth = width * k;
        // One path, so crossing tubes do not add up to a blob.
        c.beginPath();
        for (const { points } of shape.strokes)
          points.forEach(([px, py], i) => {
            const X = x + (px + SPREAD) * k - away,
              Y = y + h - (py - shape.low + SPREAD) * k;
            if (i) c.lineTo(X, Y);
            else c.moveTo(X, Y);
          });
        c.stroke();
      }
      c.restore();
      dirty = true;
      if (!defer) upload();
      const made = {
        shape,
        uv: [
          x / HALO_W,
          1 - (y + h) / HALO_H,
          (x + w) / HALO_W,
          1 - y / HALO_H,
        ] as [number, number, number, number],
      };
      x += w;
      row = Math.max(row, h);
      known.set(key, made);
      return made;
    },
  };
}

export function createNeonMaterials(scene: Scene, glow: NeonGlow) {
  const tube = new StandardMaterial("station-neon-tube", scene);
  tube.disableLighting = true;
  tube.emissiveColor = Color3.White();
  const halo = new StandardMaterial("station-neon-halo", scene);
  halo.disableLighting = true;
  halo.emissiveColor = Color3.White();
  halo.diffuseTexture = glow.texture;
  halo.alphaMode = Constants.ALPHA_ADD;
  halo.alpha = 0.999;
  frontOnly(halo, scene);
  halo.disableDepthWrite = true;
  // The flicker is in the colours of the corners.
  for (const made of [tube, halo])
    made.metadata = { ...made.metadata, rests: true };
  // The first sign may hang a long way from where the player came in.
  const samples = [
    shaderSample(scene, "station-neon-sample", tube, {
      ...{ position: 3, normal: 3, color: 4 },
    }),
    shaderSample(scene, "station-neon-sample", halo, {
      ...{ position: 3, uv: 2, color: 4 },
    }),
  ];
  const forget = buildWhenQuiet(scene, () => samples, "soon");
  return {
    tube,
    halo,
    dispose() {
      forget();
      for (const sample of samples) sample.dispose();
      tube.dispose();
      halo.dispose();
    },
  };
}

/** Time to brightness: whole, but for a short stutter every half minute or so. */
export function neonFlicker(seed: number, seconds: number) {
  const period = 23 + (seed % 17),
    t = (seconds + (seed % 13)) % period;
  if (t > 0.7) return 1;
  // Two soft dips, never full off and never faster than 3 in a second.
  return 1 - 0.45 * Math.sin((Math.PI * t) / 0.35) ** 2 * (t < 0.35 ? 1 : 0.5);
}

/** One room's neon (split into 16 m tiles for long corridors so off-screen signs cull). */
export function createNeonRoom(
  scene: Scene,
  name: string,
  signs: readonly NeonSign[],
  glow: NeonGlow,
  materials: Pick<ReturnType<typeof createNeonMaterials>, "tube" | "halo">,
  parent?: TransformNode,
) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const s of signs) {
    if (s.at[0] < minX) minX = s.at[0];
    if (s.at[0] > maxX) maxX = s.at[0];
    if (s.at[1] < minY) minY = s.at[1];
    if (s.at[1] > maxY) maxY = s.at[1];
  }
  const spanX = maxX - minX,
    spanY = maxY - minY,
    tilesX =
      spanX > NEON_TILE_M * 1.25
        ? Math.max(2, Math.round(spanX / NEON_TILE_M))
        : 1,
    tilesY =
      spanY > NEON_TILE_M * 1.25
        ? Math.max(2, Math.round(spanY / NEON_TILE_M))
        : 1;
  const buckets = new Map<string, NeonSign[]>();
  for (const s of signs) {
    const key =
      tilesX === 1 && tilesY === 1
        ? ""
        : `:t${Math.min(tilesX - 1, Math.max(0, Math.floor(((s.at[0] - minX) / (spanX || 1)) * tilesX)))}_${Math.min(tilesY - 1, Math.max(0, Math.floor(((s.at[1] - minY) / (spanY || 1)) * tilesY)))}`;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(s);
  }
  const allMeshes: Mesh[] = [];
  const allParts: { id: string; width: number }[] = [];
  const tileRooms: {
    update(seconds: number, still: boolean): void;
    setWalls(state: (wall: StationFacing) => WallState): boolean;
    setLit(id: string, lit: boolean): void;
    dispose(): void;
  }[] = [];

  for (const [tag, tileSigns] of buckets) {
    const tubes = {
      p: [] as number[],
      n: [] as number[],
      c: [] as number[],
      i: [] as number[],
    };
    const halos = {
      p: [] as number[],
      uv: [] as number[],
      c: [] as number[],
      i: [] as number[],
    };
    const parts = tileSigns.map((sign) => {
      const { shape, uv } = glow.halo(sign.text, sign.icon, !!glow.flush);
      const cap = Math.min(sign.cap, sign.maxWidth / shape.width);
      // Small letters need thinner glass, or they close up.
      const tube = Math.min(TUBE_M, cap * 0.05);
      const [fx, fy] = FACING_DIR[sign.facing];
      const right = [fy, -fx],
        { lean = 0.2 } = sign;
      // Leans back a little like the other signs, for the camera above.
      const up = [fx * Math.sin(lean), fy * Math.sin(lean), Math.cos(lean)];
      const out = [-fx * Math.cos(lean), -fy * Math.cos(lean), Math.sin(lean)];
      const point = (x: number, y: number, z: number) => {
        const s = (x - shape.width / 2) * cap,
          t = y * cap;
        return [
          sign.at[0] + right[0] * s + up[0] * t + out[0] * z,
          sign.z + up[2] * t + out[2] * z,
          -(sign.at[1] + right[1] * s + up[1] * t + out[1] * z),
        ];
      };
      const tubeFrom = tubes.p.length / 3;
      for (const { points } of shape.strokes) {
        const base = tubes.p.length / 3;
        points.forEach(([x, y], i) => {
          const a = points[Math.max(0, i - 1)]!,
            b = points[Math.min(points.length - 1, i + 1)]!;
          const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const [nx, ny] = [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
          const r = tube / cap;
          // Front-facing open ridge (k = 0: +r, k = 1: +tube forward, k = 2: -r).
          for (const [side, relief] of [
            [1, 0],
            [0, tube],
            [-1, 0],
          ] as const) {
            const p = point(
              x + nx * side * r,
              y + ny * side * r,
              relief + 0.07,
            );
            tubes.p.push(...p);
            tubes.n.push(0, 1, 0);
          }
        });
        for (let i = 0; i + 1 < points.length; i++)
          for (let k = 0; k < RIDGE - 1; k++) {
            const a = base + i * RIDGE + k,
              b = a + 1;
            tubes.i.push(a, a + RIDGE, b, b, a + RIDGE, b + RIDGE);
          }
      }
      const haloFrom = halos.p.length / 3;
      const [x0, x1, y0, y1] = [
        -SPREAD,
        shape.width + SPREAD,
        shape.low - SPREAD,
        shape.high + SPREAD,
      ];
      for (const [x, y, u, v] of [
        [x0, y0, uv[0], uv[1]],
        [x1, y0, uv[2], uv[1]],
        [x1, y1, uv[2], uv[3]],
        [x0, y1, uv[0], uv[3]],
      ]) {
        halos.p.push(...point(x, y, 0.03));
        halos.uv.push(u, v);
      }
      halos.i.push(
        haloFrom,
        haloFrom + 1,
        haloFrom + 2,
        haloFrom,
        haloFrom + 2,
        haloFrom + 3,
      );
      return {
        sign,
        tube: [tubeFrom, tubes.p.length / 3] as const,
        halo: [haloFrom, haloFrom + 4] as const,
        width: shape.width * cap,
        level: -1,
        lit: sign.lit ?? true,
        seed: [...sign.id].reduce(
          (n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0,
          7,
        ),
      };
    });
    const tubeColors = new Float32Array((tubes.p.length / 3) * 4).fill(1),
      haloColors = new Float32Array((halos.p.length / 3) * 4).fill(1);
    const mesh = (kind: "tube" | "halo") => {
      const data = new VertexData();
      data.positions = kind === "tube" ? tubes.p : halos.p;
      data.indices = kind === "tube" ? tubes.i : halos.i;
      if (kind === "tube") data.normals = tubes.n;
      else data.uvs = halos.uv;
      data.colors = kind === "tube" ? tubeColors : haloColors;
      const made = new Mesh(`${name}${tag}-${kind}`, scene);
      data.applyToMesh(made, true);
      made.material = materials[kind];
      made.isPickable = false;
      made.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
      if (kind === "halo") made.alphaIndex = 10;
      if (parent) made.parent = parent;
      setMeshRole(made, "effect");
      made.freezeWorldMatrix();
      return made;
    };
    const [tube, halo] = [mesh("tube"), mesh("halo")];
    allMeshes.push(tube, halo);
    for (const { sign, width } of parts) allParts.push({ id: sign.id, width });
    function update(seconds: number, still: boolean) {
      let changed = false;
      for (const part of parts) {
        const level = !part.lit
          ? 0
          : still || !part.sign.flicker
            ? 1
            : neonFlicker(part.seed, seconds);
        if (Math.abs(level - part.level) < 0.02) continue;
        part.level = level;
        changed = true;
        const color = signColor(part.sign.color);
        // Off, a tube is dull glass with a hint of its colour.
        for (let v = part.tube[0]; v < part.tube[1]; v++)
          for (let k = 0; k < 3; k++) {
            const off = 0.37 + color[k] * 0.15;
            const on = 0.5 + color[k] * 0.5;
            tubeColors[v * 4 + k] = off + (on - off) * level;
          }
        for (let v = part.halo[0]; v < part.halo[1]; v++)
          for (let k = 0; k < 3; k++) haloColors[v * 4 + k] = color[k] * level;
      }
      if (!changed) return;
      tube.updateVerticesData(VertexBuffer.ColorKind, tubeColors);
      halo.updateVerticesData(VertexBuffer.ColorKind, haloColors);
    }
    update(0, true);
    const hung = parts.filter(({ sign }) => sign.on),
      walls = [
        createWallParts(
          tube,
          tubes.p,
          hung.map(({ sign, tube: [from, to] }) => ({ ...sign.on!, from, to })),
        ),
        createWallParts(
          halo,
          halos.p,
          hung.map(({ sign, halo: [from, to] }) => ({ ...sign.on!, from, to })),
        ),
      ];
    tileRooms.push({
      update,
      setWalls: (state) => walls.map((part) => part.show(state)).some(Boolean),
      setLit(id, lit) {
        for (const part of parts) if (part.sign.id === id) part.lit = lit;
      },
      dispose() {
        tube.dispose();
        halo.dispose();
      },
    });
  }
  glow.flush?.();
  return {
    meshes: allMeshes as readonly Mesh[],
    /** Shows each sign on its wall, or on top of it. True if that changed. */
    setWalls: (state: (wall: StationFacing) => WallState) =>
      tileRooms.map((t) => t.setWalls(state)).some(Boolean),
    parts: allParts,
    update(seconds: number, still: boolean) {
      for (const t of tileRooms) t.update(seconds, still);
    },
    setLit(id: string, lit: boolean) {
      for (const t of tileRooms) t.setLit(id, lit);
    },
    dispose() {
      for (const t of tileRooms) t.dispose();
    },
  };
}
