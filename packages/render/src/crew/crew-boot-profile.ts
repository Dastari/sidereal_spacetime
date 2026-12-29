import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** Outline of the lowest band of one rigid leg part, rest-pose rig metres (Y up, -Z forward). */
type Band = {
  y: number;
  outline: Vector3[];
  /** Points above the lowest band that come down first once the part leans over. */
  overhang?: Vector3[];
};
type Bands = Partial<Record<string, Band>>;
const PARTS = ["foot", "toe", "shin"] as const;
const VOX = 1 / 32;
/** Only points this close to a part's lowest one can touch the deck. */
const BAND = 0.45 * VOX;
/** The study boots, used only while no readable mesh covers the feet: x, z ranges and height. */
const DEFAULT: Record<(typeof PARTS)[number], number[]> = {
  foot: [1.6, 5.2, -2.75, 2.75, 0],
  toe: [1.6, 5.2, -4.85, -3.3, 0],
  shin: [1.05, 5.65, -3.2, 3.2, 1.16],
};
/** A tilting part first touches at one of its outermost points; eight directions find them. */
const AROUND = Array.from({ length: 8 }, (_, i) => [
  Math.cos((i * Math.PI) / 4),
  Math.sin((i * Math.PI) / 4),
]);
function outline(points: readonly Vector3[]) {
  const kept = new Set<Vector3>();
  for (const [x, z] of AROUND) {
    // Corners win ties, so a square sole keeps all four.
    for (const side of [-0.02, 0.02]) {
      const ax = x - z * side,
        az = z + x * side;
      kept.add(
        points.reduce((best, p) =>
          p.x * ax + p.z * az > best.x * ax + best.z * az ? p : best,
        ),
      );
    }
  }
  return [...kept];
}

/** What leads when a shin leans, e.g. a plate standing proud of the boot above its cuff. */
function overhang(points: readonly Vector3[]) {
  const kept = new Set<Vector3>();
  for (const tilt of [0.5, 1])
    for (const [x, z] of AROUND) {
      const drop = (p: Vector3) =>
        p.y * Math.cos(tilt) - (p.x * x + p.z * z) * Math.sin(tilt);
      kept.add(points.reduce((best, p) => (drop(p) < drop(best) ? p : best)));
    }
  return [...kept];
}

const measured = new WeakMap<object, { indices: number; bands: Bands }>();

/** Lowest band of every foot, toe and shin in one skinned mesh, measured once per geometry. */
function measure(mesh: AbstractMesh): Bands {
  const geometry = (mesh as { geometry?: object | null }).geometry;
  const bones = mesh.skeleton?.bones;
  if (!geometry || !bones) return {};
  // Covered regions are cut from the index list, so a changed list is a different shape.
  const indices = mesh.getTotalIndices();
  const known = measured.get(geometry);
  if (known?.indices === indices) return known.bands;
  const bands: Bands = {};
  const at = mesh.getVerticesData(VertexBuffer.PositionKind),
    index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
    weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
  if (at && index && weight) {
    const wanted = bones.map((bone) =>
      /^(foot|toe|shin)\.[LR]$/.test(bone.name) ? bone.name : undefined,
    );
    const parts = new Map<string, Map<string, Vector3>>();
    const vertexCount = Math.floor(at.length / 3);
    const seen = new Uint8Array(vertexCount);
    const idx = mesh.getIndices();
    if (idx) {
      for (let i = 0; i < idx.length; i++) {
        const v = idx[i]!;
        if (v >= vertexCount || seen[v]) continue;
        seen[v] = 1;
        const wOff = v * 4;
        for (let k = 0; k < 4; k++) {
          if (weight[wOff + k]! <= 0.5) continue;
          const name = wanted[index[wOff + k]!];
          if (!name) continue;
          const pOff = v * 3;
          const px = at[pOff]!;
          const py = at[pOff + 1]!;
          const pz = at[pOff + 2]!;
          const key = `${Math.round(px * 2000)},${Math.round(py * 2000)},${Math.round(pz * 2000)}`;
          let points = parts.get(name);
          if (!points) parts.set(name, (points = new Map()));
          if (!points.has(key)) points.set(key, new Vector3(px, py, pz));
        }
      }
    }
    for (const [name, found] of parts) {
      const points = [...found.values()];
      const y = Math.min(...points.map((p) => p.y));
      bands[name] = {
        y,
        outline: outline(points.filter((p) => p.y <= y + BAND)),
        ...(name.startsWith("shin") && { overhang: overhang(points) }),
      };
    }
  }
  measured.set(geometry, { indices, bands });
  return bands;
}

export type BootProfile = {
  /** Points that can touch the deck, in the owning joint's space. */
  foot: Vector3[];
  toe: Vector3[];
  /** Lower rim of whatever is rigid with the shin. */
  cuff: Vector3[];
  /** Where the toe joins the foot, in foot-joint space. */
  toeJoint: Vector3;
  /** The two points a stance rolls about, in foot-joint space. */
  heel: Vector3;
  ball: Vector3;
  /** Rest forward direction in foot-joint space. */
  forward: Vector3;
};

/**
 * Deck contact of the footwear a crew member is wearing now, from its own vertices, so a larger or
 * smaller boot needs no constants here. Bare feet inside a boot fall within its box.
 */
export function bootProfiles(
  meshes: readonly AbstractMesh[],
  skeleton: Skeleton,
  joints: ReadonlyMap<string, TransformNode>,
): Record<"L" | "R", BootProfile> {
  const union: Bands = {};
  for (const mesh of meshes) {
    if (!mesh.isEnabled()) continue;
    for (const [name, band] of Object.entries(measure(mesh))) {
      if (!band) continue;
      const sum = union[name];
      const proud = [...(sum?.overhang ?? []), ...(band.overhang ?? [])];
      // A part that ends clearly higher (a trouser leg over a boot cuff) sets no contact.
      const next =
        sum && band.y > sum.y + BAND
          ? sum
          : !sum || band.y < sum.y - BAND
            ? band
            : {
                y: Math.min(sum.y, band.y),
                outline: outline([...sum.outline, ...band.outline]),
              };
      union[name] = { ...next, overhang: proud };
    }
  }
  const profile = (side: "L" | "R"): BootProfile => {
    const band = (part: (typeof PARTS)[number]): Band => {
      const found = union[`${part}.${side}`];
      if (found) return found;
      const [x0, x1, z0, z1, y] = DEFAULT[part].map((n) => n * VOX);
      const m = side === "R" ? 1 : -1;
      return {
        y,
        outline: [x0, x1].flatMap((x) =>
          [z0, z1].map((z) => new Vector3(x * m, y, z)),
        ),
      };
    };
    const inverse = (part: string) =>
      skeleton.bones
        .find((bone) => bone.name === `${part}.${side}`)!
        .getAbsoluteInverseBindMatrix();
    const local = (part: (typeof PARTS)[number]) =>
      band(part).outline.map((p) =>
        // Bevelled rims and a bare foot inside the boot sit a little higher: use the lowest height.
        Vector3.TransformCoordinates(
          new Vector3(p.x, band(part).y, p.z),
          inverse(part),
        ),
      );
    const sole = band("foot");
    const xs = sole.outline.map((p) => p.x);
    const heel = new Vector3(
      (Math.min(...xs) + Math.max(...xs)) / 2,
      sole.y,
      Math.max(...sole.outline.map((p) => p.z)),
    );
    // A rising heel turns about the toe joint while the toe stays flat. Where the stiff part of the
    // sole reaches well past that joint it rolls over its own front edge instead.
    const hinge = joints.get(`toe.${side}`)!.position.clone();
    const front = Vector3.TransformCoordinates(
      new Vector3(heel.x, sole.y, Math.min(...sole.outline.map((p) => p.z))),
      inverse("foot"),
    );
    const heelAt = Vector3.TransformCoordinates(heel, inverse("foot"));
    const forward = Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      inverse("foot"),
    );
    const past = Vector3.Dot(front.subtract(hinge), forward);
    const height = front.subtract(hinge).subtract(forward.scale(past)).length();
    return {
      foot: local("foot"),
      toe: local("toe"),
      cuff: [
        ...local("shin"),
        ...(union[`shin.${side}`]?.overhang ?? []).map((p) =>
          Vector3.TransformCoordinates(p, inverse("shin")),
        ),
      ],
      toeJoint: hinge,
      heel: heelAt,
      ball: past > height * 0.45 ? front : hinge,
      forward,
    };
  };
  return { L: profile("L"), R: profile("R") };
}
