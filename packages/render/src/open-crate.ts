/** One crate of the deck while it is open: its own meshes in place of the closed one. */
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  LID_MOST_M,
  openCrate,
  turnedCrate,
  type CrateShape,
  type CrateWay,
} from "./crate-lid";
import { pointsOf } from "./compact-geometry";
import { setMeshRole } from "./mesh-roles";
import type { Opening } from "./openings";
import { nearPartOf } from "./screen-detail";

/** Seconds for the way up and down. */
const OPENS_S = 0.34,
  SHUTS_S = 0.4;
const shapes = new WeakMap<Mesh, CrateShape>();
const cut = new WeakMap<Mesh, Map<string, ReturnType<typeof openCrate>>>();

/** The near version of a crate in the frame of its footprint, in the colours it has here. */
function shapeOf(mesh: Mesh, fit: Matrix): CrateShape | undefined {
  let shape = shapes.get(mesh);
  if (shape) return shape;
  const { positions, normals, colors, indices } = pointsOf(mesh);
  if (!positions || !normals || !colors || !indices) return undefined;
  // The far version lies behind the near one in the same buffers.
  const near = nearPartOf(mesh),
    count = near?.vertices ?? positions.length / 3,
    size = colors.length / (positions.length / 3),
    out = new Float32Array(count * 3),
    paint = new Float32Array(count * 4),
    p = new Vector3();
  for (let v = 0; v < count; v++) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      positions[v * 3]!,
      positions[v * 3 + 1]!,
      positions[v * 3 + 2]!,
      fit,
      p,
    );
    p.toArray(out, v * 3);
    for (let k = 0; k < 4; k++)
      paint[v * 4 + k] = k < size ? colors[v * size + k]! : 1;
  }
  shape = {
    positions: out,
    normals: normals.slice(0, count * 3),
    colors: paint,
    indices: indices.slice(0, near?.indices ?? indices.length),
  };
  shapes.set(mesh, shape);
  return shape;
}

export interface CrateToOpen {
  /** The closed one, as all of its kind on this deck share it. */
  mesh: Mesh;
  fit: Matrix;
  /** Width, height and depth before it is turned. */
  size: readonly [w: number, h: number, d: number];
  /** Its place on the deck. */
  pose: Matrix;
  parent: TransformNode;
  /** Something stands on it. */
  covered: boolean;
  /** The body and the eye, in the frame of the crate. */
  from: Vector3;
  eye?: Vector3;
}

/** The side that the body is at: quarters of a turn that bring it to the front. */
const sideOf = (from: Vector3, w: number, d: number) => {
  const x = from.x / w,
    z = from.z / d;
  return Math.abs(x) > Math.abs(z) ? (x > 0 ? 3 : 1) : z > 0 ? 0 : 2;
};
/** What is on the side `q` comes to the front with a turn of `q` quarters. */
const outward = (q: number) =>
  new Vector3([0, -1, 0, 1][q]!, 0, [1, 0, -1, 0][q]!);

/** Up while somebody holds it, and shut again after that. */
export function swinging(
  frame: () => Matrix,
  { way, hollow }: Pick<Opening, "way" | "hollow">,
  leaves: readonly {
    mesh: { rotation: Vector3 };
    axis: "x" | "y";
    opens: number;
  }[],
) {
  let holders = 0,
    part = 0;
  const opening: Opening = {
    frame,
    way,
    hollow,
    part: () => part,
    hold: () => void holders++,
    release: () => void holders--,
  };
  return {
    opening,
    /** False once it is shut again. */
    step(dt: number) {
      part = Math.min(
        1,
        Math.max(0, part + (holders > 0 ? dt / OPENS_S : -dt / SHUTS_S)),
      );
      // Quick off the latch, soft at the end; it drops shut.
      const k = part * part * (3 - 2 * part);
      for (const { mesh, axis, opens } of leaves)
        mesh.rotation[axis] = opens * k;
      return holders > 0 || part > 0;
    },
  };
}
const probe = (...all: unknown[]) => {
  ((globalThis as any).__open ??= []).push(JSON.stringify(all));
}; // DEBUG

export function openedCrate(
  { mesh, fit, size, pose, parent, covered, from, eye }: CrateToOpen,
  shown: (meshes: Mesh[]) => void,
) {
  const [w, h, d] = size,
    mine = sideOf(from, w, d),
    way: CrateWay = covered || h > LID_MOST_M ? "front" : "lid";
  let front = mine;
  if (way === "lid") {
    // The lid stands away from the body, on a long side, and not between the crate and the eye.
    const cost = (q: number) => {
      const back = (q + 2) % 4,
        long = q % 2 ? d >= w : w >= d;
      return (
        (back === mine ? 100 : 0) +
        (long ? 0 : 10) +
        (eye ? Vector3.Dot(outward(back), eye.normalizeToNew()) : 0) +
        (q === mine ? -0.2 : 0)
      );
    };
    front = [0, 1, 2, 3].reduce((a, b) => (cost(b) < cost(a) ? b : a));
    probe([0, 1, 2, 3].map(cost), eye, from, front, mine); // DEBUG
  }
  const turn = Matrix.RotationY((front * Math.PI) / 2),
    at = Vector3.TransformCoordinates(from, turn),
    turned: [number, number, number] = front % 2 ? [d, h, w] : [w, h, d],
    bay = turned[0] > 1.5 ? (at.x < 0 ? -1 : 1) : 0,
    key = [way, front, bay].join();
  let kinds = cut.get(mesh);
  if (!kinds) cut.set(mesh, (kinds = new Map()));
  if (!kinds.has(key)) {
    const shape = shapeOf(mesh, fit);
    kinds.set(
      key,
      shape && openCrate(turnedCrate(shape, front), turned, way, bay),
    );
  }
  const made = kinds.get(key);
  if (!made) return undefined;

  const node = new TransformNode("open-crate", parent.getScene());
  node.parent = parent;
  node.rotationQuaternion = new Quaternion();
  const place = (to: Matrix) => {
    Matrix.Invert(turn)
      .multiply(to)
      .decompose(node.scaling, node.rotationQuaternion!, node.position);
    node.computeWorldMatrix(true);
  };
  place(pose);
  const draw = (
    name: string,
    data: (typeof made)["rest"],
    hinge: readonly [number, number, number] = [0, 0, 0],
  ) => {
    const part = new Mesh(name, parent.getScene());
    data.applyToMesh(part);
    part.bakeTransformIntoVertices(
      Matrix.Translation(-hinge[0], -hinge[1], -hinge[2]),
    );
    part.position.fromArray(hinge);
    part.material = mesh.material;
    part.receiveShadows = true;
    part.isPickable = false;
    part.parent = node;
    setMeshRole(part, "cargo");
    part.metadata = { ...part.metadata, partId: "open-crate" };
    // In the light of the room, as the closed one.
    part.layerMask = mesh.layerMask;
    part._resyncLightSources();
    return part;
  };
  const leaves = made.leaves.map((leaf) => ({
      ...leaf,
      mesh: draw("open-crate-leaf", leaf.data, leaf.hinge),
    })),
    meshes = [draw("open-crate", made.rest), ...leaves.map((l) => l.mesh)];
  shown(meshes);
  const swing = swinging(() => node.computeWorldMatrix(true), made, leaves);
  return {
    opening: swing.opening,
    step: swing.step,
    place,
    dispose() {
      for (const one of meshes) one.dispose(false, false);
      node.dispose();
    },
  };
}
export type OpenedCrateView = NonNullable<ReturnType<typeof openedCrate>>;
