/**
 * Clothes of station people that saw years of use: dirt, faded cloth, patches, holes, a sleeve that
 * is gone. It is painted into the points of the clothes once, before a body is joined, so it costs no
 * draw, no texture and nothing per frame. The points stay on their bones: a still body and one that
 * moves wear the same clothes.
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ClothesWear } from "@sidereal/content/station-wardrobe";
import type { CrewAppearance } from "../crew/appearance";
import type { createVoxelCrewVisual } from "../crew/voxel-crew";
import { crewBoneRegion } from "../crew/voxel-crew-regions";

type Crew = Pick<
  Awaited<ReturnType<typeof createVoxelCrewVisual>>,
  "root" | "setStudyCoverage"
>;
/** Linear. Old oil on light cloth, dust on dark cloth. */
const OIL = [0.03, 0.02, 0.013],
  DUST = [0.07, 0.05, 0.034];
/** Not cloth. */
const BARE = new Set([
  "skin",
  "hair",
  "eye",
  "emit",
  "emit_b",
  "visor",
  "glass",
]);
const ARMS = ["upperArms", "forearms"];
const isBody = (mesh: Mesh) => mesh.name.startsWith("GEO-crew-base");
/** Half the edge of a patch and of a hole, metres, and how far they stand off the cloth. */
const PATCH_M = [0.034, 0.085] as const,
  HOLE_M = [0.007, 0.024] as const,
  OFF_M = 0.006,
  /** A triangle further than this from a place does not reach over it. */
  REACH_M = 0.3,
  /** Cloth with a longer side is cut where a stain ends on it, if the stain is this strong. */
  PANEL_M = 0.12,
  /** Edges and strips narrower than this stay whole: nobody sees a stain on them. */
  STRIP_M = 0.03,
  STAIN = 0.3;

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
/** Soft spots in space, 0 to 1. */
function cloud(x: number, y: number, z: number) {
  const X = Math.floor(x),
    Y = Math.floor(y),
    Z = Math.floor(z),
    ease = (t: number) => t * t * (3 - 2 * t),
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
/** How soiled the cloth is here, 0 to 1.35. */
const stains = (x: number, y: number, z: number) =>
  ramp(0.48, 0.66, cloud(x * 9 + 40, y * 9, z * 9)) +
  ramp(0.55, 0.7, cloud(x * 23, y * 23 + 9, z * 23)) * 0.35;
const ramp = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

interface Sheet {
  mesh: Mesh;
  data: VertexData;
  /** The paint slot of every point, and its bone. */
  slot: string[];
  bone: string[];
}
/** A flat rectangle of cloth that something can be sewn on. */
interface Spot {
  sheet: Sheet;
  corner: number;
  middle: Vector3;
  normal: Vector3;
  half: number;
  /** From the middle to two sides that meet. */
  sides: readonly [Vector3, Vector3];
}

function read(mesh: Mesh): Sheet | undefined {
  const spans: [string, number][] | undefined =
    mesh.material?.metadata?.gltf?.extras?.crewPaint;
  // Hair, skin and lenses stay as they are; of the body itself an arm may be needed.
  if (!isBody(mesh) && !spans?.some(([name]) => !BARE.has(name)))
    return undefined;
  const data = VertexData.ExtractFromMesh(mesh, true, true),
    bones = mesh.skeleton?.bones ?? [],
    { matricesIndices: ids, matricesWeights: weights } = data;
  if (!data.positions || !data.indices || !ids || !weights) return undefined;
  // Patches are added at the end.
  for (const kind of [
    "positions",
    "normals",
    "colors",
    "matricesIndices",
    "matricesWeights",
    "indices",
  ] as const)
    if (data[kind]) data[kind] = Array.from(data[kind]!);
  const bone = Array.from({ length: data.positions.length / 3 }, (_, i) => {
    let best = 0;
    for (let c = 1; c < 4; c++)
      if (weights[i * 4 + c]! > weights[i * 4 + best]!) best = c;
    return bones[ids[i * 4 + best]!]?.name ?? "";
  });
  return {
    mesh,
    data,
    bone,
    slot: (spans ?? []).flatMap(([name, count]) =>
      Array<string>(count).fill(name),
    ),
  };
}

/**
 * Large panels are cut where a stain ends on them. Points are only added, and only where one sees it:
 * a person keeps close to the triangles it had.
 */
function cutUp({ data, slot, bone }: Sheet, dirt: number) {
  const kinds = [
      [data.positions as number[], 3],
      [data.normals as number[], 3],
      [data.colors as number[], 4],
      [data.matricesIndices as number[], 4],
      [data.matricesWeights as number[], 4],
    ] as const,
    p = data.positions as number[],
    done: number[] = [],
    todo = data.indices as number[],
    soiled = slot.map((_, i) =>
      stains(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!),
    );
  const length = (a: number, b: number) =>
    Math.hypot(
      p[a * 3]! - p[b * 3]!,
      p[a * 3 + 1]! - p[b * 3 + 1]!,
      p[a * 3 + 2]! - p[b * 3 + 2]!,
    );
  while (todo.length) {
    let [a, b, c] = todo.splice(-3) as [number, number, number];
    const ab = length(a, b),
      bc = length(b, c),
      ca = length(c, a),
      long = Math.max(ab, bc, ca);
    // Only between points on one bone: a bend keeps its shape.
    if (
      long < PANEL_M ||
      Math.min(ab, bc, ca) < STRIP_M ||
      BARE.has(slot[a]!) ||
      bone[a] !== bone[b] ||
      bone[b] !== bone[c]
    ) {
      done.push(a, b, c);
      continue;
    }
    // Turned until the longest side is the first.
    if (long === bc) [a, b, c] = [b, c, a];
    else if (long === ca) [a, b, c] = [c, a, b];
    const half = (k: number) => (p[a * 3 + k]! + p[b * 3 + k]!) / 2,
      here = stains(half(0), half(1), half(2)),
      flat = (soiled[a]! + soiled[b]!) / 2;
    if (Math.abs(here - flat) * dirt < STAIN) {
      done.push(a, b, c);
      continue;
    }
    const middle = p.length / 3;
    soiled.push(here);
    for (const [values, size] of kinds)
      for (let k = 0; k < size; k++) {
        const from = values[a * size + k]!;
        values.push(
          values === kinds[3][0] || values === kinds[4][0]
            ? from
            : (from + values[b * size + k]!) / 2,
        );
      }
    slot.push(slot[a]!);
    bone.push(bone[a]!);
    todo.push(a, middle, c, middle, b, c);
  }
  data.indices = done;
}

function dirty({ data, slot, bone }: Sheet, dirt: number) {
  const { positions: p, colors: c, normals: n } = data;
  for (let i = 0; i < slot.length; i++) {
    if (BARE.has(slot[i]!)) continue;
    const x = p![i * 3]!,
      y = p![i * 3 + 1]!,
      z = p![i * 3 + 2]!,
      // One plane of cloth has one shade: it faded as a whole.
      side = n
        ? at(
            Math.round(n[i * 3]! * 4),
            Math.round(n[i * 3 + 1]! * 4),
            Math.round(n[i * 3 + 2]! * 4) + Math.floor(y * 5),
          )
        : 0.5,
      fade = 1 + (side - 0.6) * 0.5 * dirt,
      low = ramp(0.5, 0.04, y),
      cuff = /^(forearm|hand)\./.test(bone[i]!) ? 0.15 : 0,
      much = Math.min(
        0.88,
        dirt * (0.08 + low * 0.22 + cuff + stains(x, y, z)),
      ),
      light = 0.3 * c![i * 4]! + 0.6 * c![i * 4 + 1]! + 0.1 * c![i * 4 + 2]!,
      soil = light < 0.045 ? DUST : OIL;
    for (let k = 0; k < 3; k++)
      c![i * 4 + k] = c![i * 4 + k]! * fade * (1 - much) + soil[k]! * much;
  }
}

function spotsOf(sheet: Sheet): Spot[] {
  const { positions, normals, indices } = sheet.data,
    point = (i: number) => Vector3.FromArray(positions!, i * 3),
    out: Spot[] = [],
    halves = new Map<string, Spot>();
  for (let t = 0; t < indices!.length; t += 3) {
    const ids = [indices![t]!, indices![t + 1]!, indices![t + 2]!];
    if (BARE.has(sheet.slot[ids[0]!]!)) continue;
    const corners = ids.map(point),
      // The longest side goes from corner to corner of the rectangle.
      sides = [0, 1, 2].map((k) =>
        Vector3.Distance(corners[k]!, corners[(k + 1) % 3]!),
      ),
      long = sides.indexOf(Math.max(...sides)),
      middle = corners[long]!.add(corners[(long + 1) % 3]!).scale(0.5),
      normal = Vector3.Cross(
        corners[1]!.subtract(corners[0]!),
        corners[2]!.subtract(corners[0]!),
      ).normalize(),
      shaded = Vector3.FromArray(normals!, ids[0]! * 3);
    if (Vector3.Dot(normal, shaded) < 0) normal.scaleInPlace(-1);
    const key = [middle.x, middle.y, middle.z, normal.x, normal.y, normal.z]
        .map((v) => Math.round(v * 200))
        .join(),
      spot: Spot = {
        sheet,
        corner: ids[0]!,
        middle,
        normal,
        half: Math.min(...sides) / 2,
        sides: [
          corners[(long + 2) % 3]!.subtract(corners[long]!).scale(0.5),
          corners[(long + 2) % 3]!.subtract(corners[(long + 1) % 3]!).scale(
            0.5,
          ),
        ],
      };
    // Two triangles make a rectangle; one alone would let the patch hang over its edge.
    const other = halves.get(key);
    if (other) out.push({ ...spot, half: Math.min(spot.half, other.half) });
    else halves.set(key, spot);
  }
  return out;
}

/** Whether nothing else that is worn lies over this place or cuts into it. */
const open = (spot: Spot, size: number, sheets: readonly Sheet[]) => {
  const up = new Vector3(0, Math.abs(spot.normal.y) > 0.9 ? 0 : 1, 0.01),
    right = Vector3.Cross(up, spot.normal).normalize().scale(size),
    top = Vector3.Cross(spot.normal, right);
  return [
    spot.middle,
    spot.middle.add(right).add(top),
    spot.middle.add(right).subtract(top),
    spot.middle.subtract(right).add(top),
    spot.middle.subtract(right).subtract(top),
  ].every((point) => bare(point, spot.normal, sheets));
};
function bare(middle: Vector3, normal: Vector3, sheets: readonly Sheet[]) {
  const { x: nx, y: ny, z: nz } = normal,
    off = OFF_M * 0.7,
    ox = middle.x + nx * off,
    oy = middle.y + ny * off,
    oz = middle.z + nz * off;
  // Whether a line straight out from the cloth meets another triangle, in plain numbers: a person has
  // thousands of them.
  for (const { data } of sheets) {
    const p = data.positions!,
      indices = data.indices!;
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]! * 3,
        ax = ox - p[a]!,
        ay = oy - p[a + 1]!,
        az = oz - p[a + 2]!;
      if (
        ax > REACH_M ||
        ax < -REACH_M ||
        ay > REACH_M ||
        ay < -REACH_M ||
        az > REACH_M ||
        az < -REACH_M
      )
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

/** A square of `inner` with a border, on the cloth of this spot and on its bone. */
function sew(
  { sheet, corner, middle, normal }: Spot,
  half: number,
  turn: number,
  inner: Color3,
  border: Color3,
  edge: number,
) {
  const { data } = sheet;
  let up = new Vector3(0, 1, 0);
  if (Math.abs(normal.y) > 0.9) up = new Vector3(0, 0, 1);
  const right = Vector3.Cross(up, normal).normalize(),
    top = Vector3.Cross(normal, right).normalize(),
    across = right.scale(Math.cos(turn)).add(top.scale(Math.sin(turn))),
    along = top.scale(Math.cos(turn)).subtract(right.scale(Math.sin(turn)));
  const square = (size: number, off: number) =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([x, y]) =>
      middle
        .add(across.scale(x! * size))
        .add(along.scale(y! * size))
        .add(normal.scale(off)),
    );
  const positions = data.positions as number[],
    normals = data.normals as number[],
    colors = data.colors as number[],
    indices = data.indices as number[],
    ids = data.matricesIndices as number[],
    weights = data.matricesWeights as number[];
  // Models may be wound either way: as the triangle that the patch lies on.
  const wound = (points: Vector3[]) =>
    Vector3.Dot(
      Vector3.Cross(
        points[1]!.subtract(points[0]!),
        points[2]!.subtract(points[0]!),
      ),
      normal,
    ) > 0;
  const first = indices.indexOf(corner),
    base = first - (first % 3),
    same = wound(
      [0, 1, 2].map((k) =>
        Vector3.FromArray(positions, indices[base + k]! * 3),
      ),
    );
  const face = (points: Vector3[], out: Vector3, colour: Color3) => {
    const start = positions.length / 3;
    for (const point of points) {
      positions.push(point.x, point.y, point.z);
      normals.push(out.x, out.y, out.z);
      colors.push(colour.r, colour.g, colour.b, 1);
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
    ])
      indices.push(
        start + a!,
        start + (same ? b! : c!),
        start + (same ? c! : b!),
      );
  };
  const low = square(half, -OFF_M),
    rim = square(half, OFF_M),
    mid = square(half * (1 - edge), OFF_M);
  face(mid, normal, inner);
  for (let k = 0; k < 4; k++) {
    const next = (k + 1) % 4;
    face([rim[k]!, rim[next]!, mid[next]!, mid[k]!], normal, border);
    const out = rim[k]!.add(rim[next]!).scale(0.5).subtract(middle).normalize();
    face([low[k]!, low[next]!, rim[next]!, rim[k]!], out, border);
  }
}

export function wearClothes(
  crew: Crew,
  covers: readonly string[],
  wear: ClothesWear,
  look: Pick<CrewAppearance, "equippedComponents" | "skin">,
) {
  const { dirt, patches = 0, holes = 0, bareArm, cloth = [] } = wear,
    arm = (bone: string, side: string) =>
      bone.endsWith(`.${side}`) &&
      ARMS.includes(crewBoneRegion(bone)) &&
      !bone.startsWith("shoulder");
  if (bareArm)
    crew.setStudyCoverage(covers.filter((region) => !ARMS.includes(region)));
  const roll = dice(JSON.stringify(look.equippedComponents ?? {})),
    skin = Color3.FromHexString(look.skin ?? "#8F5B41").toLinearSpace();
  const sheets: Sheet[] = [];
  for (const mesh of crew.root.getChildMeshes(false)) {
    if (!(mesh instanceof Mesh) || !mesh.isEnabled() || !mesh.isVisible)
      continue;
    const body = isBody(mesh);
    if (body && !bareArm) continue;
    const sheet = read(mesh);
    if (!sheet) continue;
    if (bareArm) {
      const old = sheet.data.indices!,
        keep: number[] = [];
      for (let t = 0; t < old.length; t += 3) {
        const bone = sheet.bone[old[t]!]!;
        // The sleeve goes and the arm in it shows. The other arm stays in its sleeve.
        const drop = body
          ? !arm(bone, bareArm) && covers.includes(crewBoneRegion(bone))
          : arm(bone, bareArm);
        if (!drop) keep.push(old[t]!, old[t + 1]!, old[t + 2]!);
      }
      sheet.data.indices = keep;
    }
    sheets.push(sheet);
  }
  const clothes = sheets.filter(({ mesh }) => !isBody(mesh));
  const all = patches || holes ? clothes.flatMap(spotsOf) : [];
  for (const sheet of clothes) {
    cutUp(sheet, dirt);
    dirty(sheet, dirt);
  }

  const place = (
    count: number,
    [least, most]: readonly [number, number],
    where: (spot: Spot, bone: string) => boolean,
    paint: (spot: Spot, half: number) => void,
  ) => {
    const used: Vector3[] = [],
      // Large panels first, mostly.
      from = all
        .filter(
          (spot) =>
            spot.half * 0.8 >= least &&
            where(spot, spot.sheet.bone[spot.corner]!),
        )
        .map((spot) => ({
          spot,
          turn: Math.min(most, spot.half) * (0.3 + roll()),
        }))
        .sort((a, b) => b.turn - a.turn)
        .slice(0, 40);
    for (const { spot } of from) {
      if (used.length === count) break;
      // Somewhere on the panel, smaller where there is not room for a large one.
      for (let tries = 0; tries < 8; tries++) {
        const half = Math.min(most, spot.half * 0.85) * (1 - tries * 0.07);
        if (half < least) break;
        const middle = spot.middle.clone();
        for (const side of spot.sides)
          middle.addInPlace(
            side.scale((roll() * 2 - 1) * (1 - half / side.length())),
          );
        const here = { ...spot, middle };
        if (
          used.some((p) => Vector3.Distance(p, middle) < 0.16) ||
          !open(here, half, clothes)
        )
          continue;
        used.push(middle);
        paint(here, half);
        break;
      }
    }
  };
  const colours = cloth.map((hex) => Color3.FromHexString(hex).toLinearSpace());
  if (colours.length)
    place(
      patches,
      PATCH_M,
      // Upright cloth, where one sees it.
      ({ normal }, bone) =>
        Math.abs(normal.y) < 0.6 &&
        /^(torso|hips|legs|upperArms)$/.test(crewBoneRegion(bone)),
      (spot, half) => {
        const inner = colours[Math.floor(roll() * colours.length)]!;
        sew(
          spot,
          half,
          (roll() - 0.5) * 0.35,
          inner.scale(1 - dirt * 0.35),
          inner.scale(0.3),
          0.24,
        );
      },
    );
  place(
    holes,
    HOLE_M,
    (_, bone) => /^(hand|finger|thumb|forearm|shin)/.test(bone),
    (spot, half) =>
      sew(
        spot,
        half,
        (roll() - 0.5) * 0.8,
        skin.scale(0.75),
        new Color3(0.03, 0.022, 0.016),
        0.28,
      ),
  );
  for (const { mesh, data } of sheets) {
    mesh.makeGeometryUnique();
    data.applyToMesh(mesh);
  }
}
