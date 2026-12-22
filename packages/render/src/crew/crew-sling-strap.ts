import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { setMeshRole } from "../mesh-roles";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { packOf, STRAP, type SlungPose } from "./crew-sling";

const VOX = 1 / 32;
/** Webbing, voxels. */
const WIDTH = 1.7,
  THICK = 0.4,
  LOOSE = 0.08,
  PIECE = 1.25;
/** It crosses the body through this height, leaning enough to pass between neck and arm. */
const THROUGH = 31,
  LEAN = [(33 * Math.PI) / 180, (42 * Math.PI) / 180] as const;

/** A place on the outfit in the plane of the strap: along it, behind the spine, share of the spine. */
type Spot = { s: number; z: number; spine: number };

/** Where a band of the outfit crosses the plane of the strap. */
function slice(meshes: readonly AbstractMesh[], lean: number) {
  const sin = Math.sin(lean),
    cos = Math.cos(lean);
  const spots: Spot[] = [];
  let body: AbstractMesh | undefined;
  const d = [0, 0, 0],
    s = [0, 0, 0],
    z = [0, 0, 0],
    w = [0, 0, 0];
  for (const mesh of meshes) {
    // Worn under a pack, over everything else.
    const bones =
      mesh.isEnabled() && mesh.name !== STRAP && !packOf(mesh.name)
        ? mesh.skeleton?.bones
        : undefined;
    if (!bones) continue;
    const at = mesh.getVerticesData(VertexBuffer.PositionKind),
      index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
      weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind),
      corners = mesh.getIndices();
    if (!at || !index || !weight || !corners) continue;
    const share = (v: number, name: string) => {
      let sum = 0;
      for (let k = 0; k < 4; k++)
        if (bones[index[v * 4 + k]]?.name === name) sum += weight[v * 4 + k];
      return sum;
    };
    for (let i = 0; i < corners.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = corners[i + k],
          x = at[v * 3] / VOX,
          y = at[v * 3 + 1] / VOX - THROUGH;
        d[k] = x * cos - y * sin;
        s[k] = x * sin + y * cos;
        z[k] = at[v * 3 + 2] / VOX;
      }
      if (
        Math.min(d[0], d[1], d[2]) > WIDTH / 2 ||
        Math.max(d[0], d[1], d[2]) < -WIDTH / 2
      )
        continue;
      let on = true;
      for (let k = 0; k < 3; k++) {
        const v = corners[i + k];
        w[k] = share(v, "spine");
        if (w[k] + share(v, "chest") < 0.5) on = false;
      }
      if (!on) continue;
      body ??= mesh;
      for (const o of [-WIDTH / 2, 0, WIDTH / 2])
        for (let k = 0; k < 3; k++) {
          const n = (k + 1) % 3;
          if (d[k] > o === d[n] > o) continue;
          const t = (o - d[k]) / (d[n] - d[k]);
          spots.push({
            s: s[k] + (s[n] - s[k]) * t,
            z: z[k] + (z[n] - z[k]) * t,
            spine: w[k] + (w[n] - w[k]) * t,
          });
        }
    }
  }
  return { spots, body };
}

/** The line a taut strap takes round these places, in order. */
function taut(spots: Spot[]) {
  spots.sort((a, b) => a.s - b.s || a.z - b.z);
  const half = (from: Spot[]) => {
    const out: Spot[] = [];
    for (const c of from) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        if ((b.s - a.s) * (c.z - a.z) - (b.z - a.z) * (c.s - a.s) > 1e-6) break;
        out.pop();
      }
      out.push(c);
    }
    out.pop();
    return out;
  };
  return [...half(spots), ...half([...spots].reverse())];
}

/** The strap of a slung weapon: over one shoulder, across the chest and under the other arm,
 * pulled tight round whatever is worn. It bends with the body under it. */
export function createSlingStrap(
  meshes: readonly AbstractMesh[],
  slant: number,
) {
  const lean = Math.min(LEAN[1], Math.max(LEAN[0], slant));
  const { spots, body } = slice(meshes, lean);
  const line = taut(spots);
  if (!body || line.length < 3) return;
  // Short pieces, so it can bend anywhere.
  const path: Spot[] = [];
  line.forEach((a, i) => {
    const b = line[(i + 1) % line.length];
    const n = Math.max(1, Math.round(Math.hypot(b.s - a.s, b.z - a.z) / PIECE));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      path.push({
        s: a.s + (b.s - a.s) * t,
        z: a.z + (b.z - a.z) * t,
        spine: a.spine + (b.spine - a.spine) * t,
      });
    }
  });
  const bones = body.skeleton!.bones,
    chest = bones.findIndex((b) => b.name === "chest"),
    spine = bones.findIndex((b) => b.name === "spine");
  const sin = Math.sin(lean),
    cos = Math.cos(lean);
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    joints: number[] = [],
    weights: number[] = [];
  const count = path.length;
  // Outwards from the body at each place, along and behind.
  const out = path.map((_, i) => {
    const a = path[(i + count - 1) % count],
      b = path[(i + 1) % count];
    const l = Math.hypot(b.s - a.s, b.z - a.z) || 1;
    return [(b.z - a.z) / l, -(b.s - a.s) / l] as const;
  });
  const put = (i: number, across: number, lift: number, n: number[]) => {
    const p = path[i],
      s = p.s + out[i][0] * lift,
      z = p.z + out[i][1] * lift;
    positions.push(
      (s * sin + across * cos) * VOX,
      (s * cos - across * sin + THROUGH) * VOX,
      z * VOX,
    );
    // Normal given across, along and behind.
    normals.push(n[1] * sin + n[0] * cos, n[1] * cos - n[0] * sin, n[2]);
    joints.push(chest, spine, 0, 0);
    weights.push(1 - p.spine, p.spine, 0, 0);
  };
  const w = WIDTH / 2,
    top = LOOSE + THICK;
  for (let i = 0; i < count; i++) {
    const face = [0, out[i][0], out[i][1]];
    put(i, -w, top, face);
    put(i, w, top, face);
    put(i, w, top, [1, 0, 0]);
    put(i, w, 0, [1, 0, 0]);
    put(i, -w, 0, [-1, 0, 0]);
    put(i, -w, top, [-1, 0, 0]);
    const n = ((i + 1) % count) * 6;
    for (const k of [0, 2, 4]) {
      const [a, b, c, d] = [i * 6 + k, i * 6 + k + 1, n + k, n + k + 1];
      indices.push(a, b, c, b, d, c);
    }
  }
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.indices = indices;
  data.matricesIndices = joints;
  data.matricesWeights = weights;
  return wear(body, data, new Color3(0.035, 0.036, 0.034), 0, 0.85);
}

/** Clips that hold a weapon to the side of a pack: small dark blocks that move with the chest,
 * given by opposite corners in rest-pose voxels. */
export function createPackClips(
  meshes: readonly AbstractMesh[],
  clips: NonNullable<SlungPose["clips"]>,
) {
  const body = meshes.find(
    (m) => m.isEnabled() && m.skeleton && m.name !== STRAP,
  );
  if (!body) return;
  const chest = body.skeleton!.bones.findIndex((b) => b.name === "chest");
  const data = new VertexData();
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [];
  for (const { from, to } of clips) {
    const low = from.asArray(),
      high = to.asArray();
    for (let axis = 0; axis < 3; axis++)
      for (const end of [0, 1]) {
        const first = positions.length / 3,
          [u, w] = [(axis + 1) % 3, (axis + 2) % 3];
        for (const [i, k] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          const p = [0, 0, 0],
            n = [0, 0, 0];
          p[axis] = end ? high[axis] : low[axis];
          p[u] = i ? high[u] : low[u];
          p[w] = k ? high[w] : low[w];
          n[axis] = end ? 1 : -1;
          positions.push(...p.map((q) => q * VOX));
          normals.push(...n);
        }
        const [b, d] = end ? [1, 3] : [3, 1];
        indices.push(first, first + b, first + 2, first, first + 2, first + d);
      }
  }
  const count = positions.length / 3;
  data.positions = positions;
  data.normals = normals;
  data.indices = indices;
  data.matricesIndices = Array.from({ length: count }, () => [
    chest,
    0,
    0,
    0,
  ]).flat();
  data.matricesWeights = Array.from({ length: count }, () => [
    1, 0, 0, 0,
  ]).flat();
  return wear(body, data, new Color3(0.045, 0.047, 0.05), 0.6, 0.5);
}

/** Put a small mesh on the skeleton the outfit is worn on. */
function wear(
  body: AbstractMesh,
  data: VertexData,
  color: Color3,
  metallic: number,
  roughness: number,
) {
  const scene = body.getScene();
  const strap = new Mesh(STRAP, scene);
  data.applyToMesh(strap);
  strap.parent = body.parent;
  strap.position.copyFrom(body.position);
  strap.scaling.copyFrom(body.scaling);
  strap.rotationQuaternion = body.rotationQuaternion?.clone() ?? null;
  strap.skeleton = body.skeleton;
  strap.isPickable = false;
  // Moved by its bones, not by its own place: as easily lost to culling as the body is.
  strap.alwaysSelectAsActiveMesh = body.alwaysSelectAsActiveMesh;
  strap.receiveShadows = body.receiveShadows;
  const material = new PBRMaterial(STRAP, scene);
  material.albedoColor = color;
  material.metallic = metallic;
  material.roughness = roughness;
  material.backFaceCulling = false;
  setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
  strap.material = material;
  setMeshRole(strap, "crew");
  return {
    mesh: strap,
    dispose() {
      strap.dispose();
      material.dispose();
    },
  };
}
