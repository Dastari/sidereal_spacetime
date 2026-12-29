/**
 * Pure numeric worn-clothes processor (stains, subdivision, fading, patches,
 * holes, bare arm). Free of Babylon Scene/Mesh imports so it runs identically
 * in `people-worker.ts` and on the main thread as fallback.
 */
import type { ClothesWear } from "@sidereal/content/station-wardrobe";
import {
  packFloat32,
  packIndices,
  type IndexArray,
  type WornSheetCache,
} from "./outfit-cache";

/** Linear. Old oil on light cloth, dust on dark cloth. */
const OIL = [0.03, 0.02, 0.013] as const;
const DUST = [0.07, 0.05, 0.034] as const;
/** Not cloth. */
export const BARE_CLOTH_SLOTS = new Set([
  "skin",
  "hair",
  "eye",
  "emit",
  "emit_b",
  "visor",
  "glass",
]);
const ARMS = ["upperArms", "forearms"];
/** Half the edge of a patch and of a hole, metres, and how far they stand off the cloth. */
const PATCH_M = [0.034, 0.085] as const;
const HOLE_M = [0.007, 0.024] as const;
const OFF_M = 0.006;
/** A triangle further than this from a place does not reach over it. */
const REACH_M = 0.3;
/** Cloth with a longer side is cut where a stain ends on it, if the stain is this strong. */
const PANEL_M = 0.12;
/** Edges and strips narrower than this stay whole: nobody sees a stain on them. */
const STRIP_M = 0.03;
const STAIN = 0.3;
/** Babylon `Color3.ToLinearSpace` exponent (`exact = false`). */
const TO_LINEAR = 2.2;

export interface WornSheetInput {
  readonly name: string;
  readonly body: boolean;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly matricesIndices: Float32Array;
  readonly matricesWeights: Float32Array;
  readonly indices: IndexArray;
  readonly spans: readonly (readonly [string, number])[];
  readonly bones: readonly string[];
}

export interface WornClothesJobInput {
  readonly sheets: readonly WornSheetInput[];
  readonly covers: readonly string[];
  readonly wear: ClothesWear;
  readonly equippedComponentsJson: string;
  readonly skinHex: string;
}

type Vec3 = [number, number, number];

function boneRegion(bone: string): string {
  if (bone === "neck") return "neck";
  if (/^(spine|chest)$/.test(bone)) return "torso";
  if (bone === "pelvis") return "hips";
  if (/^(shoulder|upper_arm)\./.test(bone)) return "upperArms";
  if (/^forearm\./.test(bone)) return "forearms";
  if (/^(thigh|shin)\./.test(bone)) return "legs";
  if (/^(foot|toe)\./.test(bone)) return "feet";
  return "unclassified";
}

function hexToLinearRgb(hex: string): Vec3 {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Math.pow(r, TO_LINEAR),
    Math.pow(g, TO_LINEAR),
    Math.pow(b, TO_LINEAR),
  ];
}

function dice(text: string) {
  let n = 0x811c9dc5;
  for (const letter of text)
    n = Math.imul(n ^ letter.charCodeAt(0), 0x01000193);
  return () => {
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d) + 0x6d2b79f5;
    return ((n ^ (n >>> 13)) >>> 0) / 0x100000000;
  };
}

const at = (x: number, y: number, z: number) => {
  let n =
    Math.imul(x, 374761393) ^
    Math.imul(y, 668265263) ^
    Math.imul(z, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1103515245);
  return ((n ^ (n >>> 16)) >>> 0) / 0x100000000;
};

const ease = (t: number) => t * t * (3 - 2 * t);

function cloud(x: number, y: number, z: number) {
  const X = Math.floor(x),
    Y = Math.floor(y),
    Z = Math.floor(z),
    u = ease(x - X),
    v = ease(y - Y),
    w = ease(z - Z);
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const a = i & 1,
      b = (i >> 1) & 1,
      c = i >> 2;
    sum +=
      at(X + a, Y + b, Z + c) *
      (a ? u : 1 - u) *
      (b ? v : 1 - v) *
      (c ? w : 1 - w);
  }
  return sum;
}

const ramp = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

const stains = (x: number, y: number, z: number) =>
  ramp(0.48, 0.66, cloud(x * 9 + 40, y * 9, z * 9)) +
  ramp(0.55, 0.7, cloud(x * 23, y * 23 + 9, z * 23)) * 0.35;

function vDist(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vDot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vNorm(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

interface WorkSheet {
  name: string;
  body: boolean;
  positions: number[];
  normals: number[];
  colors: number[];
  matricesIndices: number[];
  matricesWeights: number[];
  indices: number[];
  slot: string[];
  bone: string[];
  minY: number;
  maxY: number;
}

interface Spot {
  sheet: WorkSheet;
  corner: number;
  middle: Vec3;
  normal: Vec3;
  half: number;
  sides: readonly [Vec3, Vec3];
}

function toArray(src: ArrayLike<number>): number[] {
  const out = new Array<number>(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i]!;
  return out;
}

function buildWorkSheet(input: WornSheetInput): WorkSheet {
  const positions = toArray(input.positions);
  const normals = toArray(input.normals);
  const colors = toArray(input.colors);
  const matricesIndices = toArray(input.matricesIndices);
  const matricesWeights = toArray(input.matricesWeights);
  const indices = toArray(input.indices);
  let minY = Infinity,
    maxY = -Infinity;
  const vCount = positions.length / 3;
  const bone = new Array<string>(vCount);
  for (let i = 0; i < vCount; i++) {
    const y = positions[i * 3 + 1]!;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    let best = 0;
    for (let c = 1; c < 4; c++) {
      if (matricesWeights[i * 4 + c]! > matricesWeights[i * 4 + best]!)
        best = c;
    }
    bone[i] = input.bones[matricesIndices[i * 4 + best]!] ?? "";
  }
  const slot: string[] = [];
  for (const [name, count] of input.spans) {
    for (let i = 0; i < count; i++) slot.push(name);
  }
  return {
    name: input.name,
    body: input.body,
    positions,
    normals,
    colors,
    matricesIndices,
    matricesWeights,
    indices,
    slot,
    bone,
    minY,
    maxY,
  };
}

function cutUp(sheet: WorkSheet, dirt: number) {
  const {
    positions: p,
    normals,
    colors,
    matricesIndices,
    matricesWeights,
    slot,
    bone,
  } = sheet;
  const kinds = [
    [p, 3],
    [normals, 3],
    [colors, 4],
    [matricesIndices, 4],
    [matricesWeights, 4],
  ] as const;
  const done: number[] = [];
  const todo = sheet.indices;
  const soiled = slot.map((_, i) =>
    stains(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!),
  );
  const length = (a: number, b: number) =>
    Math.hypot(
      p[a * 3]! - p[b * 3]!,
      p[a * 3 + 1]! - p[b * 3 + 1]!,
      p[a * 3 + 2]! - p[b * 3 + 2]!,
    );
  while (todo.length) {
    let c = todo.pop()!,
      b = todo.pop()!,
      a = todo.pop()!;
    const ab = length(a, b),
      bc = length(b, c),
      ca = length(c, a),
      long = Math.max(ab, bc, ca);
    if (
      long < PANEL_M ||
      Math.min(ab, bc, ca) < STRIP_M ||
      BARE_CLOTH_SLOTS.has(slot[a]!) ||
      bone[a] !== bone[b] ||
      bone[b] !== bone[c]
    ) {
      done.push(a, b, c);
      continue;
    }
    if (long === bc) [a, b, c] = [b, c, a];
    else if (long === ca) [a, b, c] = [c, a, b];
    const here = stains(
        (p[a * 3]! + p[b * 3]!) / 2,
        (p[a * 3 + 1]! + p[b * 3 + 1]!) / 2,
        (p[a * 3 + 2]! + p[b * 3 + 2]!) / 2,
      ),
      flat = (soiled[a]! + soiled[b]!) / 2;
    if (Math.abs(here - flat) * dirt < STAIN) {
      done.push(a, b, c);
      continue;
    }
    const middle = p.length / 3;
    soiled.push(here);
    for (const [values, size] of kinds) {
      for (let k = 0; k < size; k++) {
        const from = values[a * size + k]!;
        values.push(
          values === matricesIndices || values === matricesWeights
            ? from
            : (from + values[b * size + k]!) / 2,
        );
      }
    }
    slot.push(slot[a]!);
    bone.push(bone[a]!);
    todo.push(a, middle, c, middle, b, c);
  }
  sheet.indices = done;
  return soiled;
}

function dirty(sheet: WorkSheet, dirt: number, soiled: readonly number[]) {
  const { positions: p, colors: c, normals: n, slot, bone } = sheet;
  for (let i = 0; i < slot.length; i++) {
    if (BARE_CLOTH_SLOTS.has(slot[i]!)) continue;
    const y = p[i * 3 + 1]!,
      side = n.length
        ? at(
            Math.round(n[i * 3]! * 4),
            Math.round(n[i * 3 + 1]! * 4),
            Math.round(n[i * 3 + 2]! * 4) + Math.floor(y * 5),
          )
        : 0.5,
      fade = 1 + (side - 0.6) * 0.5 * dirt,
      low = ramp(0.5, 0.04, y),
      cuff = /^(forearm|hand)\./.test(bone[i]!) ? 0.15 : 0,
      much = Math.min(0.88, dirt * (0.08 + low * 0.22 + cuff + soiled[i]!)),
      light = 0.3 * c[i * 4]! + 0.6 * c[i * 4 + 1]! + 0.1 * c[i * 4 + 2]!,
      soil = light < 0.045 ? DUST : OIL;
    for (let k = 0; k < 3; k++)
      c[i * 4 + k] = c[i * 4 + k]! * fade * (1 - much) + soil[k]! * much;
  }
}

const rounded = (v: Vec3) =>
  `${Math.round(v[0] * 200)},${Math.round(v[1] * 200)},${Math.round(v[2] * 200)}`;
const fits = (half: number, least: number) => half * 0.8 >= least;

function spotsOf(sheet: WorkSheet, least: number): Spot[] {
  const { positions, normals, indices } = sheet;
  const out: Spot[] = [];
  const halves = new Map<string, number>();
  const c0: Vec3 = [0, 0, 0],
    c1: Vec3 = [0, 0, 0],
    c2: Vec3 = [0, 0, 0];
  const corners = [c0, c1, c2] as const;
  for (let t = 0; t < indices.length; t += 3) {
    const corner = indices[t]!;
    if (BARE_CLOTH_SLOTS.has(sheet.slot[corner]!)) continue;
    for (let k = 0; k < 3; k++) {
      const idx = indices[t + k]! * 3;
      const dst = corners[k]!;
      dst[0] = positions[idx]!;
      dst[1] = positions[idx + 1]!;
      dst[2] = positions[idx + 2]!;
    }
    const a = vDist(c0, c1),
      b = vDist(c1, c2),
      c = vDist(c2, c0),
      long = a >= b && a >= c ? 0 : b >= c ? 1 : 2,
      start = corners[long]!,
      end = corners[(long + 1) % 3]!,
      opposite = corners[(long + 2) % 3]!;
    const middle: Vec3 = [
      (start[0] + end[0]) * 0.5,
      (start[1] + end[1]) * 0.5,
      (start[2] + end[2]) * 0.5,
    ];
    const u: Vec3 = [c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]];
    const v: Vec3 = [c2[0] - c0[0], c2[1] - c0[1], c2[2] - c0[2]];
    const normal = vNorm(vCross(u, v));
    const shaded: Vec3 = [
      normals[corner * 3]!,
      normals[corner * 3 + 1]!,
      normals[corner * 3 + 2]!,
    ];
    if (vDot(normal, shaded) < 0) {
      normal[0] = -normal[0];
      normal[1] = -normal[1];
      normal[2] = -normal[2];
    }
    const key = `${rounded(middle)},${rounded(normal)}`,
      half = Math.min(a, b, c) / 2,
      other = halves.get(key);
    if (other === undefined) halves.set(key, half);
    else if (fits(Math.min(half, other), least)) {
      out.push({
        sheet,
        corner,
        middle,
        normal,
        half: Math.min(half, other),
        sides: [
          [
            (opposite[0] - start[0]) * 0.5,
            (opposite[1] - start[1]) * 0.5,
            (opposite[2] - start[2]) * 0.5,
          ],
          [
            (opposite[0] - end[0]) * 0.5,
            (opposite[1] - end[1]) * 0.5,
            (opposite[2] - end[2]) * 0.5,
          ],
        ],
      });
    }
  }
  return out;
}

function bare(middle: Vec3, normal: Vec3, sheets: readonly WorkSheet[]) {
  const [nx, ny, nz] = normal,
    off = OFF_M * 0.7,
    ox = middle[0] + nx * off,
    oy = middle[1] + ny * off,
    oz = middle[2] + nz * off;
  for (const { positions: p, indices, minY, maxY } of sheets) {
    if (oy - maxY > REACH_M || oy - minY < -REACH_M) continue;
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]! * 3,
        ay = oy - p[a + 1]!;
      if (ay > REACH_M || ay < -REACH_M) continue;
      const ax = ox - p[a]!,
        az = oz - p[a + 2]!;
      if (ax > REACH_M || ax < -REACH_M || az > REACH_M || az < -REACH_M)
        continue;
      const b = indices[t + 1]! * 3,
        c = indices[t + 2]! * 3,
        ux = p[b]! - p[a]!,
        uy = p[b + 1]! - p[a + 1]!,
        uz = p[b + 2]! - p[a + 2]!,
        vx = p[c]! - p[a]!,
        vy = p[c + 1]! - p[a + 1]!,
        vz = p[c + 2]! - p[a + 2]!,
        hx = ny * vz - nz * vy,
        hy = nz * vx - nx * vz,
        hz = nx * vy - ny * vx,
        det = ux * hx + uy * hy + uz * hz;
      if (det < 1e-9 && det > -1e-9) continue;
      const u = (ax * hx + ay * hy + az * hz) / det;
      if (u < -0.02 || u > 1.02) continue;
      const qx = ay * uz - az * uy,
        qy = az * ux - ax * uz,
        qz = ax * uy - ay * ux,
        v = (nx * qx + ny * qy + nz * qz) / det;
      if (v < -0.02 || u + v > 1.02) continue;
      const far = (vx * qx + vy * qy + vz * qz) / det;
      if (far > 0 && far < 0.15) return false;
    }
  }
  return true;
}

function open(spot: Spot, size: number, sheets: readonly WorkSheet[]) {
  const up: Vec3 = [0, Math.abs(spot.normal[1]) > 0.9 ? 0 : 1, 0.01];
  const rUnit = vNorm(vCross(up, spot.normal));
  const right: Vec3 = [rUnit[0] * size, rUnit[1] * size, rUnit[2] * size];
  const top = vCross(spot.normal, right);
  const m = spot.middle;
  const pts: Vec3[] = [
    m,
    [
      m[0] + right[0] + top[0],
      m[1] + right[1] + top[1],
      m[2] + right[2] + top[2],
    ],
    [
      m[0] + right[0] - top[0],
      m[1] + right[1] - top[1],
      m[2] + right[2] - top[2],
    ],
    [
      m[0] - right[0] + top[0],
      m[1] - right[1] + top[1],
      m[2] - right[2] + top[2],
    ],
    [
      m[0] - right[0] - top[0],
      m[1] - right[1] - top[1],
      m[2] - right[2] - top[2],
    ],
  ];
  return pts.every((point) => bare(point, spot.normal, sheets));
}

function sew(
  { sheet, corner, middle, normal }: Spot,
  half: number,
  turn: number,
  inner: Vec3,
  border: Vec3,
  edge: number,
) {
  const up: Vec3 = Math.abs(normal[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  const right = vNorm(vCross(up, normal));
  const top = vNorm(vCross(normal, right));
  const ct = Math.cos(turn),
    st = Math.sin(turn);
  const across: Vec3 = [
    right[0] * ct + top[0] * st,
    right[1] * ct + top[1] * st,
    right[2] * ct + top[2] * st,
  ];
  const along: Vec3 = [
    top[0] * ct - right[0] * st,
    top[1] * ct - right[1] * st,
    top[2] * ct - right[2] * st,
  ];
  const square = (size: number, off: number): Vec3[] =>
    (
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const
    ).map(([x, y]) => [
      middle[0] +
        across[0] * (x * size) +
        along[0] * (y * size) +
        normal[0] * off,
      middle[1] +
        across[1] * (x * size) +
        along[1] * (y * size) +
        normal[1] * off,
      middle[2] +
        across[2] * (x * size) +
        along[2] * (y * size) +
        normal[2] * off,
    ]);

  const {
    positions,
    normals,
    colors,
    indices,
    matricesIndices: ids,
    matricesWeights: weights,
  } = sheet;
  const first = indices.indexOf(corner),
    base = first - (first % 3);
  const p0: Vec3 = [
    positions[indices[base]! * 3]!,
    positions[indices[base]! * 3 + 1]!,
    positions[indices[base]! * 3 + 2]!,
  ];
  const p1: Vec3 = [
    positions[indices[base + 1]! * 3]!,
    positions[indices[base + 1]! * 3 + 1]!,
    positions[indices[base + 1]! * 3 + 2]!,
  ];
  const p2: Vec3 = [
    positions[indices[base + 2]! * 3]!,
    positions[indices[base + 2]! * 3 + 1]!,
    positions[indices[base + 2]! * 3 + 2]!,
  ];
  const same =
    vDot(
      vCross(
        [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
        [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]],
      ),
      normal,
    ) > 0;

  const face = (points: Vec3[], out: Vec3, colour: Vec3) => {
    const start = positions.length / 3;
    for (const point of points) {
      if (point[1] < sheet.minY) sheet.minY = point[1];
      if (point[1] > sheet.maxY) sheet.maxY = point[1];
      positions.push(point[0], point[1], point[2]);
      normals.push(out[0], out[1], out[2]);
      colors.push(colour[0], colour[1], colour[2], 1);
      for (let k = 0; k < 4; k++) {
        ids.push(ids[corner * 4 + k]!);
        weights.push(weights[corner * 4 + k]!);
      }
      sheet.slot.push(sheet.slot[corner]!);
      sheet.bone.push(sheet.bone[corner]!);
    }
    for (const [a, b, c] of [
      [0, 1, 2],
      [0, 2, 3],
    ] as const) {
      indices.push(start + a, start + (same ? b : c), start + (same ? c : b));
    }
  };

  const low = square(half, -OFF_M),
    rim = square(half, OFF_M),
    mid = square(half * (1 - edge), OFF_M);
  face(mid, normal, inner);
  for (let k = 0; k < 4; k++) {
    const next = (k + 1) % 4;
    face([rim[k]!, rim[next]!, mid[next]!, mid[k]!], normal, border);
    const out = vNorm([
      (rim[k]![0] + rim[next]![0]) * 0.5 - middle[0],
      (rim[k]![1] + rim[next]![1]) * 0.5 - middle[1],
      (rim[k]![2] + rim[next]![2]) * 0.5 - middle[2],
    ]);
    face([low[k]!, low[next]!, rim[next]!, rim[k]!], out, border);
  }
}

export function runWearClothesCore(
  input: WornClothesJobInput,
): WornSheetCache[] {
  const { dirt, patches = 0, holes = 0, bareArm, cloth = [] } = input.wear;
  const arm = (bone: string, side: string) =>
    bone.endsWith(`.${side}`) &&
    ARMS.includes(boneRegion(bone)) &&
    !bone.startsWith("shoulder");

  const roll = dice(input.equippedComponentsJson);
  const skin = hexToLinearRgb(input.skinHex);
  const sheets: WorkSheet[] = [];
  for (const sheetIn of input.sheets) {
    const sheet = buildWorkSheet(sheetIn);
    if (bareArm) {
      const old = sheet.indices,
        keep: number[] = [];
      for (let t = 0; t < old.length; t += 3) {
        const b = sheet.bone[old[t]!]!;
        const drop = sheet.body
          ? !arm(b, bareArm) && input.covers.includes(boneRegion(b))
          : arm(b, bareArm);
        if (!drop) keep.push(old[t]!, old[t + 1]!, old[t + 2]!);
      }
      sheet.indices = keep;
    }
    sheets.push(sheet);
  }

  const clothes = sheets.filter((s) => !s.body);
  const all =
    patches || holes
      ? clothes.flatMap((sheet) =>
          spotsOf(sheet, holes ? HOLE_M[0] : PATCH_M[0]),
        )
      : [];
  for (const sheet of clothes) {
    const soiled = cutUp(sheet, dirt);
    dirty(sheet, dirt, soiled);
  }

  const place = (
    count: number,
    [least, most]: readonly [number, number],
    where: (spot: Spot, bone: string) => boolean,
    paint: (spot: Spot, half: number) => void,
  ) => {
    const used: Vec3[] = [];
    const from = all
      .filter(
        (spot) =>
          fits(spot.half, least) && where(spot, spot.sheet.bone[spot.corner]!),
      )
      .map((spot) => ({
        spot,
        turn: Math.min(most, spot.half) * (0.3 + roll()),
      }))
      .sort((a, b) => b.turn - a.turn)
      .slice(0, 40);
    for (const { spot } of from) {
      if (used.length === count) break;
      for (let tries = 0; tries < 8; tries++) {
        const half = Math.min(most, spot.half * 0.85) * (1 - tries * 0.07);
        if (half < least) break;
        const middle: Vec3 = [spot.middle[0], spot.middle[1], spot.middle[2]];
        for (const side of spot.sides) {
          const sLen = Math.hypot(side[0], side[1], side[2]);
          const f = (roll() * 2 - 1) * (1 - half / sLen);
          middle[0] += side[0] * f;
          middle[1] += side[1] * f;
          middle[2] += side[2] * f;
        }
        const here = { ...spot, middle };
        if (
          used.some((p) => vDist(p, middle) < 0.16) ||
          !open(here, half, clothes)
        )
          continue;
        used.push(middle);
        paint(here, half);
        break;
      }
    }
  };

  const colours = cloth.map(hexToLinearRgb);
  if (colours.length) {
    place(
      patches,
      PATCH_M,
      ({ normal }, bone) =>
        Math.abs(normal[1]) < 0.6 &&
        /^(torso|hips|legs|upperArms)$/.test(boneRegion(bone)),
      (spot, half) => {
        const inner = colours[Math.floor(roll() * colours.length)]!;
        const s = 1 - dirt * 0.35;
        sew(
          spot,
          half,
          (roll() - 0.5) * 0.35,
          [inner[0] * s, inner[1] * s, inner[2] * s],
          [inner[0] * 0.3, inner[1] * 0.3, inner[2] * 0.3],
          0.24,
        );
      },
    );
  }
  place(
    holes,
    HOLE_M,
    (_, bone) => /^(hand|finger|thumb|forearm|shin)/.test(bone),
    (spot, half) =>
      sew(
        spot,
        half,
        (roll() - 0.5) * 0.8,
        [skin[0] * 0.75, skin[1] * 0.75, skin[2] * 0.75],
        [0.03, 0.022, 0.016],
        0.28,
      ),
  );

  return sheets.map((sheet): WornSheetCache => {
    const vCount = sheet.positions.length / 3;
    if (sheet.body) {
      return {
        body: true,
        name: sheet.name,
        indices: packIndices(sheet.indices, vCount),
      };
    }
    return {
      body: false,
      name: sheet.name,
      positions: packFloat32(sheet.positions),
      normals: packFloat32(sheet.normals),
      colors: packFloat32(sheet.colors),
      matricesIndices: packFloat32(sheet.matricesIndices),
      matricesWeights: packFloat32(sheet.matricesWeights),
      indices: packIndices(sheet.indices, vCount),
    };
  });
}

export function collectWornInputTransfers(
  input: WornClothesJobInput,
): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  const add = (buf: ArrayBufferLike) => {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      out.push(buf);
    }
  };
  for (const s of input.sheets) {
    add(s.positions.buffer);
    add(s.normals.buffer);
    add(s.colors.buffer);
    add(s.matricesIndices.buffer);
    add(s.matricesWeights.buffer);
    add(s.indices.buffer);
  }
  return out;
}

export function collectWornOutputTransfers(
  sheets: readonly WornSheetCache[],
): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  const add = (buf: ArrayBufferLike) => {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
      out.push(buf);
    }
  };
  for (const s of sheets) {
    if (s.body) {
      add(s.indices.buffer);
    } else {
      add(s.positions.buffer);
      add(s.normals.buffer);
      add(s.colors.buffer);
      add(s.matricesIndices.buffer);
      add(s.matricesWeights.buffer);
      add(s.indices.buffer);
    }
  }
  return out;
}
