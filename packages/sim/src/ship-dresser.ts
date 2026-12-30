import { bowLocalEdges, tileWorld } from "@sidereal/content/bow-profiles";
/**
 * Prefab ship dresser: the ONE implementation that turns grammar data (a prefab document)
 * into kit-piece placements, generated brick geometry, decals and object sockets
 * (docs/shipyard_player_builder_design.md §3.7, §4.3, §12). Ported from the r008
 * `dress()` / `skin_piece()` / `raster_poly()` / `build_deck()` prototype in
 * scripts/art_library/ship_kit_prototype.py; the Python version is now evidence only.
 *
 * Pure and deterministic: identical documents give identical output. Seeds come from
 * document ids and lattice coordinates, never RNG state. Presentation only: authority
 * never reads dresser output.
 *
 * Output frame: prefab ship frame (+X fore, +Y port, +Z up). Placements are metres with a
 * rotation in degrees about +Z; generated boxes are texels (1/16 m).
 */
import {
  G,
  TEXEL,
  ccw,
  placedTilePolygon,
  type ShapeTilePlacement,
  fullCells,
  hash01,
  insideOutline,
  insidePolygon,
  volumeTiers,
  type Outline,
  type Pt,
} from "@sidereal/content/construction-grammar";
import { mountTilePiece } from "@sidereal/content/ship-mount-tiles";
import {
  canopySegments,
  deckVolume,
  deriveInterior,
  placeMount,
  placeMountTile,
  volumeGeometry,
  type DerivedSocket,
  type MountPlacement,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type VolumeGeometry,
} from "@sidereal/content/ship-prefab";
import {
  SHIP_KIT_SLOTS,
  faceKinds,
  facePieceId,
  kitId,
  type ShipKitSlot,
} from "@sidereal/content/ship-kit";

export type DressView = "both" | "flight" | "deck";

export interface KitPlacement {
  /** Which roof tile this ring belongs to, for the light of its fitted weapon. */
  tile?: string;
  piece: string;
  /** Metres, prefab ship frame. */
  x: number;
  y: number;
  z: number;
  /** Degrees counter-clockwise about +Z. */
  rotDeg: number;
  view: DressView;
  /** Mirror the piece across its local X (applied before the rotation); tile modules only. */
  mirror?: boolean;
}

/** [x0, y0, z0, x1, y1, z1, slot index] in texels. */
export type DressBox = [number, number, number, number, number, number, number];

export interface GeneratedGeometry {
  id: string;
  kind: "hull-body" | "skin" | "floor-slab" | "slope-wall" | "shell-band";
  boxes: DressBox[];
  view: DressView;
}

export interface DecalPlacement {
  kind: "name" | "number" | "emblem" | "slogan";
  /** Quad corners (m) in the prefab frame, counter-clockwise when seen from the outside. */
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  /** Outward unit normal. */
  normal: [number, number, number];
  view: DressView;
  /** On a hull built from layers: its board wears the main colour of the ship. */
  light?: boolean;
  /** The same for its accent colour. */
  accent?: boolean;
}

export interface ComponentPlacement {
  mount: string;
  component: string;
  placement: MountPlacement;
  view: DressView;
}

export interface DressedShip {
  id: string;
  theme: ShipPrefabDocumentV1["theme"];
  markings: ShipPrefabDocumentV1["markings"];
  kit: KitPlacement[];
  generated: GeneratedGeometry[];
  decals: DecalPlacement[];
  components: ComponentPlacement[];
  objects: (DerivedSocket & { view: DressView })[];
  lights: {
    /** Stable authored room identity, retained for renderer light allocation. */
    room: string;
    at: [number, number, number];
    colour: [number, number, number];
    intensity: number;
    view: DressView;
  }[];
  labels: { text: string; at: [number, number, number]; view: DressView }[];
  /** Deck-view wall base segments (plan metres) for contact shadows on the floor. */
  contacts: [Pt, Pt][];
  /** Plan bounds (m) of the structure, [x0, y0, x1, y1]. */
  bounds: [number, number, number, number];
  stats: {
    cassettes: number;
    roof: number;
    skins: number;
    floors: number;
    walls: number;
    partitions: number;
    doors: number;
    posts: number;
    sockets: number;
  };
}

const SLOT = Object.fromEntries(SHIP_KIT_SLOTS.map((s, i) => [s, i])) as Record<
  ShipKitSlot,
  number
>;
const ROW = 4; // plan raster row height in texels (0.25 m)

/** Python round(): half to even. Keeps the raster identical to the prototype. */
function pyRound(v: number): number {
  const f = Math.floor(v);
  const r = v - f;
  if (Math.abs(r - 0.5) < 1e-12) return f % 2 === 0 ? f : f + 1;
  return Math.round(v);
}

function spansMulti(
  rings: readonly (readonly Pt[])[],
  yc: number,
): [number, number][] {
  const xs: number[] = [];
  for (const poly of rings)
    for (let i = 0; i < poly.length; i++) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[(i + 1) % poly.length];
      if ((y0 <= yc && yc < y1) || (y1 <= yc && yc < y0))
        xs.push(x0 + ((yc - y0) * (x1 - x0)) / (y1 - y0));
    }
  xs.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]]);
  return out;
}

/** Even-odd scanline raster of a plan outline into per-1 m-cell stepped boxes (texels). */
export function rasterOutline(
  outline: Outline,
  bands: readonly number[],
  colour: (cx: number, cy: number, band: number) => ShipKitSlot,
  /** Panel cell size in texels (16 = 1 m bricks; larger merges spans into bigger panels). */
  cell = 16,
): DressBox[] {
  const rings = [outline.outer, ...outline.holes];
  const ys = outline.outer.map((p) => p[1]);
  const y0 = Math.floor(Math.min(...ys) * 4) * 4;
  const y1 = Math.ceil(Math.max(...ys) * 4) * 4;
  const cells = new Map<string, Map<number, [number, number][]>>();
  for (let yt = y0; yt < y1; yt += ROW) {
    const yc = (yt + ROW / 2) * TEXEL;
    for (const [a, b] of spansMulti(rings, yc)) {
      const xa = pyRound(a * 8) * 2;
      const xb = pyRound(b * 8) * 2;
      if (xb <= xa) continue;
      for (
        let cx = Math.floor(xa / cell);
        cx <= Math.floor((xb - 1) / cell);
        cx++
      ) {
        const sa = Math.max(xa, cx * cell);
        const sb = Math.min(xb, cx * cell + cell);
        if (sb <= sa) continue;
        const k = `${cx},${Math.floor(yt / cell)}`;
        if (!cells.has(k)) cells.set(k, new Map());
        const rows = cells.get(k)!;
        if (!rows.has(yt)) rows.set(yt, []);
        rows.get(yt)!.push([sa, sb]);
      }
    }
  }
  const boxes: DressBox[] = [];
  const keys = [...cells.keys()].sort((m, n) => {
    const [a, b] = m.split(",").map(Number);
    const [c, d] = n.split(",").map(Number);
    return a - c || b - d;
  });
  for (const k of keys) {
    const [cx, cy] = k.split(",").map(Number);
    const rows = cells.get(k)!;
    const open = new Map<string, number>();
    const emit = (seg: string, ya: number, yb: number) => {
      const [sa, sb] = seg.split(":").map(Number);
      for (let bi = 0; bi + 1 < bands.length; bi++)
        boxes.push([
          sa,
          ya,
          bands[bi],
          sb,
          yb,
          bands[bi + 1],
          SLOT[colour(cx, cy, bi)],
        ]);
    };
    for (let yt = cy * cell; yt < cy * cell + cell; yt += ROW) {
      const segs = new Set((rows.get(yt) ?? []).map(([a, b]) => `${a}:${b}`));
      for (const [seg, ya] of [...open.entries()])
        if (!segs.has(seg)) {
          emit(seg, ya, yt);
          open.delete(seg);
        }
      for (const seg of [...segs].sort()) if (!open.has(seg)) open.set(seg, yt);
    }
    for (const [seg, ya] of [...open.entries()].sort())
      emit(seg, ya, cy * cell + cell);
  }
  return boxes;
}

function tierInfo(z: [number, number]) {
  return volumeTiers(z[0], z[1]);
}

/** True when segment a-b lies on one of `segs` (collinear and within it); outlines merge collinear edges. */
function onSegments(
  segs: readonly (readonly [Pt, Pt])[],
  a: Pt,
  b: Pt,
): boolean {
  const eps = 1e-6;
  return segs.some(([p, q]) => {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const L2 = dx * dx + dy * dy;
    if (L2 < eps) return false;
    const inside = (v: Pt) => {
      const cross = dx * (v[1] - p[1]) - dy * (v[0] - p[0]);
      const t = (dx * (v[0] - p[0]) + dy * (v[1] - p[1])) / L2;
      return Math.abs(cross) < 1e-6 * Math.sqrt(L2) && t > -eps && t < 1 + eps;
    };
    return inside(a) && inside(b);
  });
}

/** Undirected key of a plan segment (1/32 m lattice). */
function segKey(a: Pt, b: Pt): string {
  const k = (p: Pt) => `${Math.round(p[0] * 32)},${Math.round(p[1] * 32)}`;
  const [p, q] = [k(a), k(b)].sort();
  return `${p}|${q}`;
}

/** Non-axis edges of a placed tile polygon. */
/** Outline turn (radians) at `pt` when it is a vertex of `ring`, else 0. */
function cornerTurn(ring: readonly Pt[], pt: Pt): number {
  const i = ring.findIndex(
    (p) => Math.hypot(p[0] - pt[0], p[1] - pt[1]) < 1e-6,
  );
  if (i < 0) return 0;
  const prev = ring[(i - 1 + ring.length) % ring.length];
  const next = ring[(i + 1) % ring.length];
  const din: Pt = [pt[0] - prev[0], pt[1] - prev[1]];
  const dout: Pt = [next[0] - pt[0], next[1] - pt[1]];
  return Math.abs(
    Math.atan2(
      din[0] * dout[1] - din[1] * dout[0],
      din[0] * dout[0] + din[1] * dout[1],
    ),
  );
}

function angledEdges(poly: readonly Pt[]): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    if (Math.abs(p[0] - q[0]) > 1e-9 && Math.abs(p[1] - q[1]) > 1e-9)
      out.push([p, q]);
  });
  return out;
}

/**
 * Kit frame of a placed shape tile: tile-local point L (cells, unrotated) maps to
 * rot(rotDeg) * mirrorX(L) + (x, y), matching placedTilePolygon.
 */
export function tileFrame(t: ShapeTilePlacement): {
  x: number;
  y: number;
  rotDeg: number;
  mirror: boolean;
} {
  let [w, h] = G.shapeTiles[t.shape].size;
  let p: Pt = t.reflected ? [w, 0] : [0, 0];
  for (let k = 0; k < t.rot; k++) {
    p = [h - p[1], p[0]];
    [w, h] = [h, w];
  }
  return {
    x: p[0] + t.x,
    y: p[1] + t.y,
    rotDeg: 90 * t.rot,
    mirror: t.reflected,
  };
}

/** Stepped panel skin following a chain of non-axis edges (slopes/arcs); port of skin_piece. */
export function skinBoxes(
  chain: readonly [Pt, Pt][],
  z: [number, number],
  outer: readonly Pt[],
  seed: number,
): DressBox[] {
  const { tiers, rim } = tierInfo(z);
  const segs: { p: Pt; dh: Pt; n: Pt; L: number; a0: number }[] = [];
  let acc = 0;
  for (const [p, q] of chain) {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const L = Math.hypot(dx, dy);
    segs.push({ p, dh: [dx / L, dy / L], n: [dy / L, -dx / L], L, a0: acc });
    acc += L;
  }
  const breaks: number[] = [];
  for (let s = 0; s < acc + 2;) {
    breaks.push(s);
    s += [0.75, 1.0, 1.0, 1.25, 1.5][
      Math.floor(hash01(seed, Math.trunc(s * 8)) * 5)
    ];
  }
  const D = 5;
  const xs = chain.flatMap(([p, q]) => [p[0], q[0]]);
  const ys = chain.flatMap(([p, q]) => [p[1], q[1]]);
  const xa0 = Math.floor((Math.min(...xs) - 0.5) * 8) * 2;
  const xb0 = Math.ceil((Math.max(...xs) + 0.5) * 8) * 2;
  const ya0 = Math.floor((Math.min(...ys) - 0.5) * 4) * 4;
  const yb0 = Math.ceil((Math.max(...ys) + 0.5) * 4) * 4;
  const cols = new Map<number, [number, number, number][]>();
  for (let yt = ya0; yt < yb0; yt += ROW)
    for (let xt = xa0; xt < xb0; xt += 2) {
      const cx = (xt + 1) * TEXEL;
      const cy = (yt + ROW / 2) * TEXEL;
      let best: [number, number] | null = null;
      for (const sg of segs) {
        const rx = cx - sg.p[0];
        const ry = cy - sg.p[1];
        const t = rx * sg.dh[0] + ry * sg.dh[1];
        if (t < -0.01 || t > sg.L + 0.01) continue;
        const dist = rx * sg.n[0] + ry * sg.n[1];
        if (dist * 16 >= 0 && dist * 16 < D && (!best || dist < best[1]))
          best = [sg.a0 + t, dist];
      }
      if (!best || insidePolygon(outer, cx, cy)) continue;
      let panel = 0;
      for (let i = 0; i < breaks.length; i++)
        if (breaks[i] <= best[0]) panel = i;
      if (!cols.has(yt)) cols.set(yt, []);
      cols.get(yt)!.push([xt, panel, best[1] * 16]);
    }
  const plans = new Map<number, [number, number, ShipKitSlot, number][]>();
  const plan = (panel: number) => {
    const out: [number, number, ShipKitSlot, number][] = [];
    tiers.forEach(([t0, t1], ti) => {
      const h = hash01(seed, panel, ti, 3);
      const dep = 2 + Math.floor(hash01(seed, panel, ti, 4) * 3);
      if (h < 0.16 && t1 - t0 >= 10) {
        for (let zz = t0 + 1; zz < t1 - 1; zz++)
          out.push([
            zz,
            zz + 1,
            zz % 2 ? "metal" : "dark",
            dep - (zz % 2 ? 0 : 1),
          ]);
        out.push([t0, t0 + 1, "trim", dep]);
        out.push([t1 - 1, t1, "trim", dep]);
      } else {
        let slot = (
          [
            "primary",
            "primary",
            "secondary",
            "accent",
            "primary",
          ] as ShipKitSlot[]
        )[Math.floor(hash01(seed, panel, ti, 5) * 5)];
        if (ti === 0 && tiers.length > 1 && slot === "primary")
          slot = "secondary";
        out.push([t0 + 1, t1 - 1, slot, dep]);
        if (hash01(seed, panel, ti, 6) < 0.3 && t1 - t0 >= 10)
          out.push([
            t1 - 5,
            t1 - 4,
            hash01(seed, panel, 7) < 0.5 ? "emit_a" : "emit_b",
            dep + 1,
          ]);
        if (hash01(seed, panel, ti, 8) < 0.35)
          out.push([t0 + 2, t0 + 4, "metal", dep + 1]);
      }
    });
    if (rim) out.push([rim[0], rim[1], "secondary", 3]);
    return out;
  };
  const boxes: DressBox[] = [];
  const runs = new Map<string, number>();
  const emit = (key: string, ya: number, yb: number) => {
    const [panel, li, xa, xb] = key.split(":").map(Number);
    const [z0, z1, slot] = plans.get(panel)![li];
    if (z1 > z0) boxes.push([xa, ya, z0, xb, yb, z1, SLOT[slot]]);
  };
  for (let yt = ya0; yt < yb0 + ROW; yt += ROW) {
    const cur = new Set<string>();
    const row = [...(cols.get(yt) ?? [])].sort(
      (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2],
    );
    const panels = [...new Set(row.map((c) => c[1]))].sort((a, b) => a - b);
    for (const panel of panels) {
      if (!plans.has(panel)) plans.set(panel, plan(panel));
      plans.get(panel)!.forEach(([, , , dep], li) => {
        const xsIn = row
          .filter((c) => c[1] === panel && c[2] < dep)
          .map((c) => c[0]);
        if (!xsIn.length) return;
        let start = xsIn[0];
        let prev = xsIn[0];
        for (const xt of [...xsIn.slice(1), null]) {
          if (xt !== null && xt === prev + 2) {
            prev = xt;
            continue;
          }
          cur.add(`${panel}:${li}:${start}:${prev + 2}`);
          if (xt !== null) start = prev = xt;
        }
      });
    }
    for (const [key, ya] of [...runs.entries()])
      if (!cur.has(key)) {
        emit(key, ya, yt);
        runs.delete(key);
      }
    for (const key of [...cur].sort()) if (!runs.has(key)) runs.set(key, yt);
  }
  return boxes;
}

/** Split a CCW outline loop into axis edges and chains of consecutive non-axis edges. */
export function faceChains(poly: readonly Pt[]): {
  axis: [Pt, Pt][];
  chains: [Pt, Pt][][];
} {
  const n = poly.length;
  const axis: [Pt, Pt][] = [];
  const chains: [Pt, Pt][][] = [];
  let chain: [Pt, Pt][] = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    if (Math.abs(p[0] - q[0]) < 1e-6 || Math.abs(p[1] - q[1]) < 1e-6) {
      if (chain.length) (chains.push(chain), (chain = []));
      axis.push([p, q]);
    } else chain.push([p, q]);
  }
  if (chain.length) {
    const first = chains[0]?.[0]?.[0];
    const last = chain[chain.length - 1][1];
    if (
      first &&
      Math.abs(first[0] - last[0]) < 1e-9 &&
      Math.abs(first[1] - last[1]) < 1e-9
    )
      chains[0] = [...chain, ...chains[0]];
    else chains.push(chain);
  }
  return { axis, chains };
}

function subtract(
  a: number,
  b: number,
  holes: readonly [number, number][],
): [number, number][] {
  let segs: [number, number][] = [[a, b]];
  for (const [h0, h1] of holes) {
    const next: [number, number][] = [];
    for (const [s0, s1] of segs) {
      if (h1 <= s0 || h0 >= s1) next.push([s0, s1]);
      else {
        if (s0 < h0) next.push([s0, h0]);
        if (h1 < s1) next.push([h1, s1]);
      }
    }
    segs = next;
  }
  return segs;
}

function pack(interval: [number, number], seed: number): [number, number][] {
  const [a, b] = interval;
  const out: [number, number][] = [];
  for (let u = a; u < b;) {
    const wm = Math.min(
      b - u,
      G.cassettes.packWidths[Math.floor(hash01(u, seed) * 4)],
    );
    out.push([u, wm]);
    u += wm;
  }
  return out;
}

const sumCodes = (s: string) =>
  Array.from(s).reduce((t, c) => t + c.charCodeAt(0), 0);

function pickFace(
  seed: (string | number)[],
  width: number,
  upper: boolean,
  windows: boolean,
): string {
  const h = hash01(...seed, 1);
  if (windows && upper) return width >= 2 ? "full" : "port";
  const list = faceKinds(width >= 3 ? 3 : width, upper, false);
  return list[Math.floor(h * list.length)];
}

export interface DressOptions {
  catalog: PrefabComponentCatalog;
}

const DRESS_CACHE_LIMIT = 4;
const dressCache = new WeakMap<
  PrefabComponentCatalog,
  Map<string, DressedShip>
>();

/** Dress a prefab. Both views are produced at once; the renderer toggles by `view`. */
export function dressShip(
  doc: ShipPrefabDocumentV1,
  options: DressOptions,
): DressedShip {
  let byDoc = dressCache.get(options.catalog);
  const cacheKey = JSON.stringify(doc);
  const cached = byDoc?.get(cacheKey);
  if (cached) return cached;
  const result = computeDressedShip(doc, options);
  if (!byDoc) {
    byDoc = new Map();
    dressCache.set(options.catalog, byDoc);
  }
  byDoc.set(cacheKey, result);
  while (byDoc.size > DRESS_CACHE_LIMIT) {
    const oldest = byDoc.keys().next().value;
    if (oldest !== undefined) byDoc.delete(oldest);
  }
  return result;
}

function computeDressedShip(
  doc: ShipPrefabDocumentV1,
  options: DressOptions,
): DressedShip {
  const geoms = doc.volumes.map(volumeGeometry).filter((g) => g.outline);
  const deck = deckVolume(doc, 0);
  const deckId = deck && doc.rooms.length ? deck.volume.id : null;
  const kit: KitPlacement[] = [];
  const generated: GeneratedGeometry[] = [];
  const decals: DecalPlacement[] = [];
  const stats = {
    cassettes: 0,
    roof: 0,
    skins: 0,
    floors: 0,
    walls: 0,
    partitions: 0,
    doors: 0,
    posts: 0,
    sockets: 0,
  };
  const place = (
    piece: string,
    x: number,
    y: number,
    z: number,
    rotDeg: number,
    view: DressView,
    mirror = false,
    tile?: string,
  ) =>
    kit.push({
      ...(tile ? { tile } : {}),
      piece,
      x,
      y,
      z,
      rotDeg: ((rotDeg % 360) + 360) % 360,
      view,
      ...(mirror ? { mirror } : {}),
    });
  // Tile modules (kit r002) live in the unrotated shape-tile frame: place them with the tile's turns/mirror.
  const placeTile = (piece: string, t: ShapeTilePlacement, view: DressView) => {
    const f = tileFrame(t);
    place(piece, f.x, f.y, 0, f.rotDeg, view, f.mirror);
  };
  const decoKind = G.decorators[doc.theme] ?? "antenna";

  const mounts = doc.mounts.map((m) =>
    placeMount(m, options.catalog.get(m.component), geoms, doc),
  );
  const tilePlacements = (doc.mountTiles ?? []).map((t) =>
    placeMountTile(t, geoms),
  );
  const topTaken = new Set<string>();
  for (const mp of mounts)
    if (mp.mount.attach === "top") {
      const [x0, y0, x1, y1] = mp.rect;
      for (let cx = Math.floor(x0); cx < Math.ceil(x1); cx++)
        for (let cy = Math.floor(y0); cy < Math.ceil(y1); cy++)
          topTaken.add(`${cx},${cy}`);
    }
  for (const tp of tilePlacements) {
    const [x0, y0, x1, y1] = tp.rect;
    for (let cx = Math.floor(x0); cx < Math.ceil(x1); cx++)
      for (let cy = Math.floor(y0); cy < Math.ceil(y1); cy++)
        topTaken.add(`${cx},${cy}`);
  }
  for (const s of doc.skylights)
    for (let cx = s.at[0]; cx < s.at[0] + s.size[0]; cx++)
      for (let cy = s.at[1]; cy < s.at[1] + s.size[1]; cy++)
        topTaken.add(`${cx},${cy}`);

  const otherCovers = (
    v: VolumeGeometry,
    x: number,
    y: number,
    z0: number,
    z1: number,
  ) =>
    geoms.some(
      (w) =>
        w !== v &&
        w.z[0] < z1 &&
        z0 < w.z[1] &&
        insideOutline(w.outline!, x, y),
    );
  // Cassette tiers only give way when another volume hides most of the tier (a wing covering the
  // lower 5 texels of an upper tier still leaves a visible band that needs cassettes).
  const mostlyCovered = (
    v: VolumeGeometry,
    x: number,
    y: number,
    z0: number,
    z1: number,
  ) =>
    geoms.some(
      (w) =>
        w !== v &&
        insideOutline(w.outline!, x, y) &&
        Math.min(z1, w.z[1]) - Math.max(z0, w.z[0]) > 0.6 * (z1 - z0),
    );

  const interior = deckId ? deriveInterior(doc, 0, options.catalog) : null;
  // Exterior outline runs marked as canopy glass (edge type "canopy"), as outline segment keys.
  const canopyRuns: [Pt, Pt][] = [];
  for (const g of geoms)
    if (g.outline)
      canopyRuns.push(...canopySegments(doc, ccw(g.outline.outer)));
  const canopy = {
    has: (a: Pt, b: Pt) => {
      // Straight grammar runs arrive as 1 m segments; outline turns use the whole
      // merged edge. Check their union so a 2+ m nose still gets its corner joins.
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const length2 = dx * dx + dy * dy;
      if (length2 < 1e-12) return false;
      const spans: [number, number][] = [];
      for (const [p, q] of canopyRuns) {
        if (
          [p, q].some(
            (v) => Math.abs(dx * (v[1] - a[1]) - dy * (v[0] - a[0])) > 1e-6,
          )
        )
          continue;
        const u = (v: Pt) =>
          ((v[0] - a[0]) * dx + (v[1] - a[1]) * dy) / length2;
        spans.push([Math.min(u(p), u(q)), Math.max(u(p), u(q))]);
      }
      return subtract(0, 1, spans).every(([lo, hi]) => hi - lo < 1e-6);
    },
  };
  const bowTiles = doc.volumes.flatMap((v) => v.tiles.filter((t) => t.bow));
  const onBow = (a: Pt, b: Pt) =>
    bowTiles.some((t) =>
      onSegments(
        bowLocalEdges(t).map(([p, q]) => [tileWorld(t, p), tileWorld(t, q)]),
        a,
        b,
      ),
    );
  const inBow = (x: number, y: number) =>
    bowTiles.some((t) => insidePolygon(placedTilePolygon(t), x, y));
  const uprightRuns = geoms.flatMap((g) =>
    g.outline
      ? canopySegments(
          {
            ...doc,
            edges: doc.edges.filter((e) => e.type === "canopy.upright"),
          },
          ccw(g.outline.outer),
        )
      : [],
  );
  const upright = (a: Pt, b: Pt) => onSegments(uprightRuns, a, b);
  const exteriorDoors = interior?.doors.filter((d) => d.exterior) ?? [];

  geoms.forEach((g, vi) => {
    const v = g.volume;
    const outline: Outline = {
      outer: ccw(g.outline!.outer),
      holes: g.outline!.holes,
    };
    const isDeck = v.id === deckId;
    const { tiers, rim } = tierInfo(g.z);
    const [z0, z1] = g.z;
    // Hull body and angled faces: Blender kit modules per shape tile (kit r002), placed with the tile's
    // quarter turns and mirror. Deck volumes swap the body for floors + walls in deck view.
    const { axis } = faceChains(outline.outer);
    const outlineSegs = outline.outer.map(
      (pt, i) =>
        [pt, outline.outer[(i + 1) % outline.outer.length]] as [Pt, Pt],
    );
    const bodyView: DressView = isDeck ? "flight" : "both";
    for (const t of v.tiles) {
      const poly = placedTilePolygon(t);
      if (t.bow) {
        const id = (part: string) =>
          kitId.bow(t.shape, v.height, t.bow!.step, t.bow!.axis, part);
        placeTile(id("base"), t, "both");
        placeTile(id("roof"), t, isDeck ? "flight" : "both");
        bowLocalEdges(t).forEach(([a, b], i) => {
          if (onSegments(outlineSegs, tileWorld(t, a), tileWorld(t, b)))
            placeTile(id(`edge${i}`), t, "both");
        });
        continue;
      }
      // Tiles with an edge behind canopy glass get the hollow cockpit body.
      const cockpit =
        v.kind === "hull" &&
        poly.some((a, i) => canopy.has(a, poly[(i + 1) % poly.length]));
      placeTile(kitId.hull(t.shape, v.height, cockpit), t, bodyView);
      if (t.shape === "square") continue;
      const angled = angledEdges(poly);
      if (
        !angled.length ||
        !angled.every(([a, b]) => onSegments(outlineSegs, a, b))
      )
        continue;
      const glass = angled.every(([a, b]) => canopy.has(a, b));
      const id = glass
        ? (shape: string, hc: string, cut: boolean) =>
            kitId
              .canopy(shape, hc, cut)
              .replace(
                "canopy.",
                angled.every(([a, b]) => upright(a, b))
                  ? "canopy.upright."
                  : "canopy.",
              )
        : kitId.face;
      stats.skins++;
      if (!isDeck) placeTile(id(t.shape, v.height, false), t, "both");
      else {
        placeTile(id(t.shape, v.height, false), t, "flight");
        placeTile(id(t.shape, "deck", true), t, "deck");
        placeTile(kitId.shellWall(t.shape), t, "deck");
      }
    }
    // Corner posts on outline turns: cover every face-to-face join (straight, angled, curved).
    const ring = outline.outer;
    ring.forEach((pt, i) => {
      if (
        bowTiles.some((t) =>
          placedTilePolygon(t).some(
            (p) => Math.hypot(p[0] - pt[0], p[1] - pt[1]) < 1e-6,
          ),
        )
      )
        return;
      const prev = ring[(i - 1 + ring.length) % ring.length];
      const next = ring[(i + 1) % ring.length];
      const din: Pt = [pt[0] - prev[0], pt[1] - prev[1]];
      const dout: Pt = [next[0] - pt[0], next[1] - pt[1]];
      const turn = Math.abs(
        Math.atan2(
          din[0] * dout[1] - din[1] * dout[0],
          din[0] * dout[0] + din[1] * dout[1],
        ),
      );
      // Projecting canopy shells meet with authored radial sectors. A vertical
      // full-height post here would recreate the house-window silhouette.
      if (
        canopy.has(prev, pt) &&
        canopy.has(pt, next) &&
        !upright(prev, pt) &&
        !upright(pt, next)
      ) {
        const signed =
          (Math.atan2(
            din[0] * dout[1] - din[1] * dout[0],
            din[0] * dout[0] + din[1] * dout[1],
          ) *
            180) /
          Math.PI;
        if (signed > 0.01) {
          const start = (Math.atan2(-din[0], din[1]) * 180) / Math.PI;
          // Broad 45/90 degree panes avoid transparent internal sector seams on
          // ordinary chamfers; small sectors cover other grammar tangent angles.
          const degrees =
            Math.abs(signed - 90) < 1e-5
              ? 90
              : Math.abs(signed - 45) < 1e-5
                ? 45
                : 5;
          const count = Math.ceil(signed / degrees);
          for (let k = 0; k < count; k++) {
            const angle =
              start + Math.min(k * degrees, Math.max(0, signed - degrees));
            place(
              kitId.canopy(`corner${degrees}`, v.height, false),
              pt[0],
              pt[1],
              0,
              angle,
              isDeck ? "flight" : "both",
            );
            if (isDeck)
              place(
                kitId.canopy(`corner${degrees}`, "deck", true),
                pt[0],
                pt[1],
                0,
                angle,
                "deck",
              );
          }
          return;
        }
      }
      if (turn < (30 * Math.PI) / 180) return;
      // One post per vertex: where a lower volume's corner meets a taller volume's corner (a wing
      // root on the hull corner) the taller post already covers it, and a second post over the
      // same footprint z-fights on every side.
      if (
        !isDeck &&
        geoms.some(
          (w) =>
            w !== g &&
            w.z[0] <= z0 &&
            w.z[1] >= z1 &&
            (w.z[0] < z0 || w.z[1] > z1 || w.volume.id < v.id) &&
            cornerTurn(w.outline?.outer ?? [], pt) >= (30 * Math.PI) / 180,
        )
      )
        return;
      if (!isDeck)
        place(kitId.hullPost(v.height, false), pt[0], pt[1], 0, 0, "both");
      else {
        place(kitId.hullPost(v.height, false), pt[0], pt[1], 0, 0, "flight");
        place(kitId.hullPost("deck", true), pt[0], pt[1], 0, 0, "deck");
      }
    });

    // Straight faces: cassettes in tiers plus a rim band.
    const byLength = [...axis].sort(
      (m, n) =>
        Math.hypot(n[1][0] - n[0][0], n[1][1] - n[0][1]) -
        Math.hypot(m[1][0] - m[0][0], m[1][1] - m[0][1]),
    );
    const longAxis = byLength.slice(0, 2);
    for (const edge of axis) {
      const [p, q] = edge;
      const L = Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]));
      if (
        L < 1 ||
        Math.abs(p[0] - Math.round(p[0])) > 1e-6 ||
        Math.abs(p[1] - Math.round(p[1])) > 1e-6
      )
        continue;
      const d: Pt = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
      const nrm: Pt = [d[1], -d[0]];
      const rot = (Math.atan2(d[1], d[0]) * 180) / Math.PI + 180;
      const logo =
        v.kind === "hull" &&
        tiers.length === 2 &&
        longAxis.includes(edge) &&
        L >= 6 &&
        (v.logo ?? true);
      tiers.forEach(([t0, t1], ti) => {
        const h = t1 - t0;
        if (h < G.tierRule.cassetteMinTexels) return;
        const upper = ti === tiers.length - 1 && tiers.length > 1;
        const tierView: DressView =
          isDeck && t0 >= G.deck.shellCutTexels - 12 ? "flight" : "both";
        const holes: [number, number][] = [];
        for (let u = 0; u < L; u++) {
          const px = p[0] + d[0] * (u + 0.5) + nrm[0] * 0.3;
          const py = p[1] + d[1] * (u + 0.5) + nrm[1] * 0.3;
          if (
            mostlyCovered(g, px, py, t0, t1) ||
            onBow(
              [p[0] + d[0] * u, p[1] + d[1] * u],
              [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)],
            )
          )
            holes.push([u, u + 1]);
        }
        for (const mp of mounts) {
          if (mp.mount.attach !== "face") continue;
          const n = mp.mount.normal!;
          const nv = {
            fore: [1, 0],
            aft: [-1, 0],
            port: [0, 1],
            starboard: [0, -1],
          }[n];
          if (
            Math.abs(nv[0] - nrm[0]) > 1e-3 ||
            Math.abs(nv[1] - nrm[1]) > 1e-3
          )
            continue;
          if (
            Math.abs(
              (mp.anchor[0] - p[0]) * nrm[0] + (mp.anchor[1] - p[1]) * nrm[1],
            ) > 0.05
          )
            continue;
          if (!(mp.z[0] < t1 && t0 < mp.z[1])) continue;
          const w = mp.spec ? mp.spec.cells[0] : 1;
          const ua =
            (mp.anchor[0] - p[0]) * d[0] + (mp.anchor[1] - p[1]) * d[1] - w / 2;
          holes.push([Math.floor(ua + 1e-6), Math.ceil(ua + w - 1e-6)]);
        }
        for (let u = 0; u < L; u++)
          if (
            canopy.has(
              [p[0] + d[0] * u, p[1] + d[1] * u],
              [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)],
            )
          )
            holes.push([u, u + 1]);
        for (const door of exteriorDoors) {
          if (!(8 < t1 && t0 < 48)) continue;
          const ua = (door.a[0] - p[0]) * d[0] + (door.a[1] - p[1]) * d[1];
          const ub = (door.b[0] - p[0]) * d[0] + (door.b[1] - p[1]) * d[1];
          const off = (door.a[0] - p[0]) * nrm[0] + (door.a[1] - p[1]) * nrm[1];
          if (Math.abs(off) > 1e-6) continue;
          if (Math.max(ua, ub) <= 0 || Math.min(ua, ub) >= L) continue;
          holes.push([
            Math.floor(Math.min(ua, ub)),
            Math.ceil(Math.max(ua, ub)),
          ]);
        }
        const items: [number, number, string | null][] = [];
        if (logo && ti === 1) {
          const cands = [...Array(Math.max(0, L - 2)).keys()].sort(
            (a, b) =>
              Math.abs(a + 1.5 - L / 2) - Math.abs(b + 1.5 - L / 2) || a - b,
          );
          for (const lu of cands)
            if (!holes.some(([a, b]) => a < lu + 3 && lu < b)) {
              items.push([lu, 3, "logo"]);
              holes.push([lu, lu + 3]);
              break;
            }
        }
        for (const seg of subtract(0, L, holes))
          for (const [u, wm] of pack(
            seg,
            sumCodes(doc.id) +
              vi * 7 +
              ti * 13 +
              Math.trunc(p[0] * 3 + p[1] * 5),
          ))
            items.push([u, wm, null]);
        for (const [u, wm, fixed] of items) {
          const ox = p[0] + d[0] * (u + wm);
          const oy = p[1] + d[1] * (u + wm);
          const seed: (string | number)[] = [
            doc.id,
            vi,
            Math.trunc(p[0]),
            Math.trunc(p[1]),
            ti,
            u,
          ];
          if (
            !fixed &&
            wm <= 2 &&
            h >= G.tierRule.smallSplitMinTexels &&
            hash01(...seed, 91) < G.cassettes.smallSplitChance
          ) {
            const h1 = Math.floor(h / 2);
            (
              [
                [t0, h1],
                [t0 + h1, h - h1],
              ] as [number, number][]
            ).forEach(([za, hh], k) => {
              const kind =
                G.cassettes.pickSmall[
                  Math.floor(
                    hash01(...seed, k, 2) * G.cassettes.pickSmall.length,
                  )
                ];
              const view: DressView =
                isDeck && za >= G.deck.shellCutTexels - 12
                  ? "flight"
                  : tierView;
              place(facePieceId(kind, wm, hh), ox, oy, za * TEXEL, rot, view);
              stats.cassettes++;
            });
            continue;
          }
          const kind =
            fixed ?? pickFace(seed, wm, upper, v.faceStyle === "windows");
          place(facePieceId(kind, wm, h), ox, oy, t0 * TEXEL, rot, tierView);
          stats.cassettes++;
          if (kind === "logo") {
            // Name decal on the logo cassette face (socket rect 3..w-3 x 3..h-3 texels, y = 3).
            const a0 = 3 * TEXEL;
            const a1 = (wm * 16 - 3) * TEXEL;
            const zb = t0 * TEXEL + 3 * TEXEL;
            const zt = t1 * TEXEL - 3 * TEXEL;
            const out = 3 * TEXEL + 0.004;
            const at = (s: number, zz: number): [number, number, number] => [
              ox - d[0] * s + nrm[0] * out,
              oy - d[1] * s + nrm[1] * out,
              zz,
            ];
            decals.push({
              kind: "name",
              corners: [at(a1, zb), at(a0, zb), at(a0, zt), at(a1, zt)],
              normal: [nrm[0], nrm[1], 0],
              view: tierView,
            });
          }
        }
      });
      const glassAt = (u: number) =>
        canopy.has(
          [p[0] + d[0] * u, p[1] + d[1] * u],
          [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)],
        );
      for (let u = 0; u < L; u++) {
        if (
          !glassAt(u) ||
          onBow(
            [p[0] + d[0] * u, p[1] + d[1] * u],
            [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)],
          )
        )
          continue;
        const [ex, ey] = [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)];
        if (u === 0 || u === L - 1)
          place(
            kitId.canopy("nav", v.height, false),
            ex,
            ey,
            0,
            rot,
            isDeck ? "flight" : "both",
          );
        if (!isDeck)
          place(
            kitId
              .canopy("straight.w1", v.height, false)
              .replace(
                "canopy.",
                upright([p[0] + d[0] * u, p[1] + d[1] * u], [ex, ey])
                  ? "canopy.upright."
                  : "canopy.",
              ),
            ex,
            ey,
            0,
            rot,
            "both",
          );
        else {
          place(
            kitId
              .canopy("straight.w1", v.height, false)
              .replace(
                "canopy.",
                upright([p[0] + d[0] * u, p[1] + d[1] * u], [ex, ey])
                  ? "canopy.upright."
                  : "canopy.",
              ),
            ex,
            ey,
            0,
            rot,
            "flight",
          );
          place(
            kitId
              .canopy("straight.w1", "deck", true)
              .replace(
                "canopy.",
                upright([p[0] + d[0] * u, p[1] + d[1] * u], [ex, ey])
                  ? "canopy.upright."
                  : "canopy.",
              ),
            ex,
            ey,
            0,
            rot,
            "deck",
          );
        }
      }
      if (isDeck) {
        // The shell band leaves exterior door spans open (the hatch sits recessed in that gap).
        const doorSpans = exteriorDoors.map((dr) => [dr.a, dr.b] as [Pt, Pt]);
        for (let u = 0; u < L; u++) {
          const a: Pt = [p[0] + d[0] * u, p[1] + d[1] * u];
          const b: Pt = [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)];
          if (onBow(a, b) || onSegments(doorSpans, a, b)) continue;
          place(kitId.shellStraight(), b[0], b[1], 0, rot, "deck");
        }
      }
      if (rim) {
        for (let u = 0; u < L; u++) {
          const px = p[0] + d[0] * (u + 0.5) + nrm[0] * 0.3;
          const py = p[1] + d[1] * (u + 0.5) + nrm[1] * 0.3;
          if (
            otherCovers(g, px, py, rim[0], rim[1]) ||
            glassAt(u) ||
            onBow(
              [p[0] + d[0] * u, p[1] + d[1] * u],
              [p[0] + d[0] * (u + 1), p[1] + d[1] * (u + 1)],
            )
          )
            continue;
          const lit = hash01(doc.id, vi, u, Math.trunc(p[0] + p[1]), 5) < 0.3;
          place(
            kitId.rim(rim[1] - rim[0], lit),
            p[0] + d[0] * (u + 1),
            p[1] + d[1] * (u + 1),
            rim[0] * TEXEL,
            rot,
            isDeck ? "flight" : "both",
          );
        }
      }
    }

    // Roof.
    const zt = z1 * TEXEL;
    const roofView: DressView = isDeck ? "flight" : "both";
    if (v.kind === "hull") {
      const cells = new Set<string>();
      for (const [cx, cy] of fullCells(outline))
        if (
          !inBow(cx + 0.5, cy + 0.5) &&
          !otherCovers(g, cx + 0.5, cy + 0.5, z1, z1 + 20)
        )
          cells.add(`${cx},${cy}`);
      const free = new Set([...cells].filter((c) => !topTaken.has(c)));
      const rimc = new Set(
        [...free].filter((c) => {
          const [x, y] = c.split(",").map(Number);
          for (const a of [-1, 0, 1])
            for (const b of [-1, 0, 1])
              if (!cells.has(`${x + a},${y + b}`)) return true;
          return false;
        }),
      );
      const interiorCells = new Set([...free].filter((c) => !rimc.has(c)));
      const has = (x: number, y: number) => interiorCells.has(`${x},${y}`);
      const take = (x: number, y: number) => interiorCells.delete(`${x},${y}`);
      if (v.spine && interiorCells.size) {
        const cyv = [...interiorCells].map((c) => Number(c.split(",")[1]));
        const mid = pyRound((Math.min(...cyv) + Math.max(...cyv) + 1) / 2) - 1;
        const xsSp = [
          ...new Set(
            [...interiorCells]
              .map((c) => c.split(",").map(Number))
              .filter(([, y]) => y === mid || y === mid + 1)
              .map(([x]) => x),
          ),
        ].sort((a, b) => a - b);
        const logoX =
          xsSp.length >= 8 ? xsSp[Math.floor(xsSp.length / 2) - 2] : null;
        let x = xsSp.length ? xsSp[0] : 0;
        while (xsSp.length && x <= xsSp[xsSp.length - 1]) {
          if (
            logoX !== null &&
            x === logoX &&
            [0, 1, 2, 3].every((a) => has(x + a, mid) && has(x + a, mid + 1))
          ) {
            place(kitId.roof("logo", 4, 2), x, mid, zt, 0, roofView);
            if (doc.markings.emblem !== "none") {
              const e = 3 * TEXEL;
              const zz = zt + 3 * TEXEL + 0.004;
              decals.push({
                kind: "emblem",
                corners: [
                  [x + e, mid + e, zz],
                  [x + 4 - e, mid + e, zz],
                  [x + 4 - e, mid + 2 - e, zz],
                  [x + e, mid + 2 - e, zz],
                ],
                normal: [0, 0, 1],
                view: roofView,
              });
            }
            for (const a of [0, 1, 2, 3])
              (take(x + a, mid), take(x + a, mid + 1));
            x += 4;
            continue;
          }
          if ([0, 1].every((a) => has(x + a, mid) && has(x + a, mid + 1))) {
            place(kitId.roof("spine", 2, 2), x, mid, zt, 0, roofView);
            for (const a of [0, 1]) (take(x + a, mid), take(x + a, mid + 1));
            x += 2;
          } else x += 1;
        }
      }
      const sorted = [...interiorCells]
        .map((c) => c.split(",").map(Number) as [number, number])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      for (const [cx, cy] of sorted) {
        if (!has(cx, cy)) continue;
        let order = [...G.roof.moduleSizes];
        const k0 = Math.floor(hash01(doc.id, vi, cx, cy, 17) * order.length);
        order = [...order.slice(k0), ...order.slice(0, k0), [1, 1]];
        let w = 1;
        let dd = 1;
        for (const [ow, od] of order) {
          let ok = true;
          for (let a = 0; a < ow && ok; a++)
            for (let b = 0; b < od; b++) if (!has(cx + a, cy + b)) ok = false;
          if (ok) {
            w = ow;
            dd = od;
            break;
          }
        }
        for (let a = 0; a < w; a++)
          for (let b = 0; b < dd; b++) take(cx + a, cy + b);
        if (w === 1 && dd === 1) {
          const kind =
            G.roof.smallKinds[
              Math.floor(hash01(doc.id, cx, cy, 19) * G.roof.smallKinds.length)
            ];
          place(kitId.roofSmall(kind), cx, cy, zt, 0, roofView);
        } else {
          const pool =
            Math.min(w, dd) >= 2 ? G.roof.bigKinds : G.roof.thinKinds;
          const kind =
            pool[Math.floor(hash01(doc.id, cx, cy, 23) * pool.length)];
          place(kitId.roof(kind, w, dd), cx, cy, zt, 0, roofView);
          if (kind === "greeble")
            place(
              kitId.decorator(decoKind),
              cx + 0.4,
              cy + 0.4,
              zt + 2 * TEXEL,
              0,
              roofView,
            );
        }
        stats.roof++;
      }
      // Roof rim: Blender roof-rim modules on the edge cells (plain, bump, lit, vent).
      for (const c of [...rimc].sort()) {
        const [x, y] = c.split(",").map(Number);
        const kind =
          G.roof.rimKinds[
            Math.floor(hash01(doc.id, x, y, 3) * G.roof.rimKinds.length)
          ];
        place(kitId.roofRim(kind), x, y, zt, 0, roofView);
      }
      [...rimc]
        .sort()
        .map((c) => c.split(",").map(Number) as [number, number])
        .forEach(([cx, cy], k) => {
          if (doc.theme === "riftjack" && k % 3 === 0)
            place(
              kitId.decorator("spike"),
              cx + 0.3,
              cy + 0.3,
              zt + 3 * TEXEL,
              0,
              roofView,
            );
        });
    } else if (doc.theme === "aurelian" || doc.theme === "crystalline") {
      const poly = outline.outer;
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
      const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      for (
        let k = 0;
        k < poly.length;
        k += Math.max(1, Math.floor(poly.length / 3))
      ) {
        const [x, y] = poly[k];
        place(
          kitId.decorator("crystal"),
          x + (cx - x) * 0.25,
          y + (cy - y) * 0.25,
          zt,
          0,
          "both",
        );
      }
    }
  });

  // Skylights.
  for (const s of doc.skylights) {
    const host = geoms
      .filter((g) => insideOutline(g.outline!, s.at[0] + 0.5, s.at[1] + 0.5))
      .sort((a, b) => b.z[1] - a.z[1])[0];
    if (!host) continue;
    place(
      kitId.skylight(s.size[0], s.size[1]),
      s.at[0],
      s.at[1],
      host.z[1] * TEXEL,
      0,
      host.volume.id === deckId ? "flight" : "both",
    );
  }

  // Roof mount tiles (Blender kit bundle `mount-tiles.glb`): the piece origin is the tile centre on
  // the roof, its +Y the boresight/rest direction. Weapons and sensors stand on the tile's top plane.
  for (const tp of tilePlacements)
    place(
      mountTilePiece(tp.tile.kind, tp.tile.size),
      tp.centre[0],
      tp.centre[1],
      tp.z[0] * TEXEL,
      tp.rotDeg,
      tp.host === deckId ? "flight" : "both",
      false,
      tp.tile.id,
    );

  // Components on hardpoints.
  const components: ComponentPlacement[] = mounts.map((mp) => ({
    mount: mp.mount.id,
    component: mp.mount.component,
    placement: mp,
    // Edge hatches (airlocks, cargo doors) stand in the hull wall: flight only, the cut-away shows the door opening.
    view:
      mp.mount.attach === "interior"
        ? bowTiles.length && mp.mount.component.startsWith("console.")
          ? "both"
          : "deck"
        : (mp.mount.attach === "top" && mp.host === deckId) ||
            mp.mount.attach === "edge"
          ? "flight"
          : "both",
  }));

  // Plate decals (number strip on the first plate, emblem on the second). A mark
  // under a gun moves to the nearest clear place on its plate, smaller if need be.
  const standing = [
    ...mounts.filter((m) => m.mount.attach !== "interior"),
    ...tilePlacements,
  ];
  const clearPlace = (
    w: VolumeGeometry,
    x: number,
    y: number,
    hw: number,
    hh: number,
  ) => {
    const top = w.z[1];
    const clear = (cx: number, cy: number, k: number, gap: number) =>
      standing.every(
        ({ rect: [x0, y0, x1, y1], z }) =>
          z[1] <= top ||
          x0 >= cx + hw * k + gap ||
          x1 <= cx - hw * k - gap ||
          y0 >= cy + hh * k + gap ||
          y1 <= cy - hh * k - gap,
      );
    if (clear(x, y, 1, -1e-6)) return { x, y, k: 1 };
    // The frame along a higher part of the hull stands over the plate beside it.
    const FRAME_M = 0.45;
    const onPlate = (cx: number, cy: number, k: number) => {
      const n = Math.ceil((hw * k) / 0.2);
      for (let i = -n; i <= n; i++)
        for (const j of [-1, 0, 1]) {
          const at = (edge: number) =>
            [cx + ((hw * k + edge) * i) / n, cy + (hh * k + edge) * j] as const;
          if (
            !insideOutline(w.outline!, ...at(0)) ||
            otherCovers(w, ...at(FRAME_M), top, Infinity)
          )
            return false;
        }
      return true;
    };
    const steps = 24;
    for (const k of [1, 0.85, 0.7, 0.55, 0.4, 0.3]) {
      // No smaller than the marks of the smallest ships.
      if (hw * k < (hw > hh ? 0.9 : 0.35)) break;
      let best: { x: number; y: number; k: number } | undefined,
        far = Infinity;
      for (let i = -steps; i <= steps; i++)
        for (let j = -steps; j <= steps; j++) {
          const cx = x + i / 4,
            cy = y + j / 4,
            d = Math.hypot(i, j);
          if (d < far && clear(cx, cy, k, 0.1) && onPlate(cx, cy, k))
            ((best = { x: cx, y: cy, k }), (far = d));
        }
      if (best) return best;
    }
    return { x, y, k: 1 };
  };
  const plates = geoms.filter((g) => g.volume.kind === "plate");
  plates.slice(0, 2).forEach((w, k) => {
    const xs = w.outline!.outer.map((p) => p[0]);
    const ys = w.outline!.outer.map((p) => p[1]);
    const midX = xs.reduce((a, b) => a + b, 0) / xs.length;
    const midY = ys.reduce((a, b) => a + b, 0) / ys.length;
    const spanX = (Math.max(...xs) - Math.min(...xs)) * 0.45;
    const spanY = (Math.max(...ys) - Math.min(...ys)) * 0.35;
    const halfW =
      k === 0 ? Math.min(spanX, spanY * 3.5) : Math.min(spanX, spanY);
    const halfH = k === 0 ? halfW / 3.5 : halfW;
    if (halfW <= 0.3) return;
    if (k === 0 && !doc.markings.number) return;
    if (k === 1 && doc.markings.emblem === "none") return;
    const at = clearPlace(w, midX, midY, halfW, halfH);
    const [cx, cy, hw, hh] = [at.x, at.y, halfW * at.k, halfH * at.k];
    const z = w.z[1] * TEXEL + 0.004;
    decals.push({
      kind: k === 0 ? "number" : "emblem",
      corners: [
        [cx - hw, cy - hh, z],
        [cx + hw, cy - hh, z],
        [cx + hw, cy + hh, z],
        [cx - hw, cy + hh, z],
      ],
      normal: [0, 0, 1],
      view: "both",
    });
  });

  // Interior (deck view).
  const objects: DressedShip["objects"] = [];
  const lights: DressedShip["lights"] = [];
  const labels: DressedShip["labels"] = [];
  const contacts: [Pt, Pt][] = [];
  if (interior && deck?.outline) {
    const ft = G.deck.floorTopTexels * TEXEL;
    const cutT = G.deck.interiorCutTexels;
    const full = new Set(
      interior.floors
        .filter((f) => !f.partial)
        .map((f) => `${f.cell[0]},${f.cell[1]}`),
    );
    for (const f of interior.floors) {
      if (f.partial) continue;
      place(kitId.floor(f.kind), f.cell[0], f.cell[1], 0, 0, "deck");
      stats.floors++;
    }
    // Partial floor cells: Blender floor-part modules per angled deck tile (kit r002).
    for (const t of deck.volume.tiles)
      if (!t.bow && t.shape !== "square")
        placeTile(kitId.floorPart(t.shape), t, "deck");
    const edgePlace = (
      piece: string,
      a: Pt,
      b: Pt,
      thickness: number,
      centred: boolean,
    ) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const left: Pt = [-d[1], d[0]];
      const off = centred ? (-thickness * TEXEL) / 2 : 0;
      place(
        piece,
        a[0] + left[0] * off,
        a[1] + left[1] * off,
        ft,
        (Math.atan2(d[1], d[0]) * 180) / Math.PI,
        "deck",
      );
    };
    for (const w of interior.exteriorWalls) {
      if (onBow(w.a, w.b)) continue;
      edgePlace(kitId.edge(w.variant, true), w.a, w.b, 4, false);
      stats.walls++;
    }
    for (const w of interior.partitions) {
      const variant =
        w.type === "wall.glazed" || w.type === "window"
          ? "glazed"
          : w.type === "wall.half"
            ? "half"
            : w.variant;
      edgePlace(
        kitId.edge(variant, true),
        w.a,
        w.b,
        variant === "reinforced" ? 6 : 4,
        true,
      );
      stats.partitions++;
    }
    for (const dr of interior.doors) {
      const kind = dr.type.split(".")[1];
      edgePlace(kitId.door(kind, true), dr.a, dr.b, 6, !dr.exterior);
      stats.doors++;
      const edgeSpec = options.catalog.get(
        doc.mounts.find((m) => m.id === dr.id)?.component ?? "",
      );
      if (dr.exterior && !edgeSpec?.visual) {
        // Exterior airlock hatch on the hull face, outward of the door span.
        const L = Math.hypot(dr.b[0] - dr.a[0], dr.b[1] - dr.a[1]);
        const d: Pt = [(dr.b[0] - dr.a[0]) / L, (dr.b[1] - dr.a[1]) / L];
        const rot = (Math.atan2(d[1], d[0]) * 180) / Math.PI + 180;
        place(
          kitId.exterior("airlock"),
          dr.b[0],
          dr.b[1],
          8 * TEXEL,
          rot,
          "both",
        );
      }
    }
    for (const p of interior.posts) {
      if (
        bowTiles.some((t) =>
          placedTilePolygon(t).some(
            (v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < 1e-6,
          ),
        )
      )
        continue;
      place(
        kitId.post(true),
        p[0] - 3 * TEXEL,
        p[1] - 3 * TEXEL,
        ft,
        0,
        "deck",
      );
      stats.posts++;
    }
    // deriveInterior already drops sockets under interior modules (one object per footprint).
    for (const s of interior.sockets) {
      objects.push({ ...s, view: "deck" });
      stats.sockets++;
    }
    for (const w of [...interior.exteriorWalls, ...interior.partitions])
      contacts.push([w.a, w.b]);
    for (const s of interior.exteriorSlopes) contacts.push([s.a, s.b]);
    for (const l of interior.lights)
      lights.push({
        room: l.room,
        at: [l.at[0], l.at[1], 2.3],
        colour: l.colour,
        intensity: Math.min(1.5, 0.25 + l.area * 0.04),
        view: "deck",
      });
    for (const l of interior.labels)
      labels.push({ text: l.text, at: [l.at[0], l.at[1], 2.6], view: "deck" });
  }

  const allB = geoms.map((g) => g.bounds);
  const bounds: [number, number, number, number] = allB.length
    ? [
        Math.min(...allB.map((b) => b[0])),
        Math.min(...allB.map((b) => b[1])),
        Math.max(...allB.map((b) => b[2])),
        Math.max(...allB.map((b) => b[3])),
      ]
    : [0, 0, 0, 0];
  return {
    id: doc.id,
    theme: doc.theme,
    markings: doc.markings,
    kit,
    generated,
    decals,
    components,
    objects,
    lights,
    labels,
    contacts,
    bounds,
    stats,
  };
}

/**
 * Offset a CCW loop outward (positive) or inward (negative) by `d` metres using mitred
 * corners. Used only for thin presentation bands.
 */
export function offsetLoop(loop: readonly Pt[], d: number): Pt[] {
  const n = loop.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = loop[(i - 1 + n) % n];
    const b = loop[i];
    const c = loop[(i + 1) % n];
    const n1 = unitNormal(a, b);
    const n2 = unitNormal(b, c);
    const bis: Pt = [n1[0] + n2[0], n1[1] + n2[1]];
    const bl = Math.hypot(bis[0], bis[1]) || 1;
    const cosHalf = Math.max(0.35, (n1[0] * bis[0] + n1[1] * bis[1]) / bl);
    const k = d / cosHalf;
    out.push([b[0] + (bis[0] / bl) * k, b[1] + (bis[1] / bl) * k]);
  }
  return out;
}

function unitNormal(a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy) || 1;
  return [dy / L, -dx / L];
}

/** Stable content hash of a dressing (for determinism tests and caching). */
export function dressFingerprint(ship: DressedShip): string {
  let h = 2166136261;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++)
      h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  };
  for (const k of ship.kit)
    feed(
      `${k.piece}|${k.x.toFixed(4)}|${k.y.toFixed(4)}|${k.z.toFixed(4)}|${k.rotDeg.toFixed(2)}|${k.view};`,
    );
  for (const g of ship.generated) {
    feed(`${g.id}|${g.view}|${g.boxes.length};`);
    for (const b of g.boxes) feed(b.join(","));
  }
  return h.toString(16).padStart(8, "0");
}

export const SHIP_DRESSER_VERSION = "ship-dresser-3";
