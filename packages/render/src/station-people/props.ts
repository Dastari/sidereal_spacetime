/**
 * What station people have in their hands at a job (#877): bulky little things in strong colours.
 * In the frame of a grip: -z along the fingers, y up between thumb and little finger, and the palm is
 * at -x of the right hand and at +x of the left one.
 */
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Scene } from "@babylonjs/core/scene";
import type { Job, Side } from "./hands";

type Point = readonly [number, number, number];
type Part =
  | { size: Point; at: Point; paint: Point; tilt?: number }
  | {
      /** A round thing that stands on y: its radius below and above, and its height. */
      round: Point;
      at: Point;
      paint: Point;
      /** It lies along z. */
      lies?: boolean;
    };

const STEEL: Point = [0.5, 0.55, 0.62],
  DARK: Point = [0.05, 0.06, 0.08],
  PAPER: Point = [0.86, 0.82, 0.68],
  TEAL: Point = [0.06, 0.42, 0.48],
  RED: Point = [0.72, 0.09, 0.07],
  YELLOW: Point = [0.92, 0.56, 0.05];

const CLOTH: Part[] = [
  { size: [0.016, 0.17, 0.2], at: [-0.04, 0, -0.03], paint: TEAL },
];
export const PROPS: Partial<Record<Job, Partial<Record<Side, Part[]>>>> = {
  wipe: { R: CLOTH },
  tablet: {
    L: [
      { size: [0.016, 0.2, 0.27], at: [0.045, 0.02, -0.06], paint: DARK },
      {
        size: [0.004, 0.17, 0.235],
        at: [0.055, 0.02, -0.06],
        paint: [0.1, 0.42, 0.5],
      },
    ],
  },
  drink: {
    R: [
      { round: [0.045, 0.056, 0.15], at: [-0.075, 0.03, -0.055], paint: RED },
      { round: [0.06, 0.06, 0.022], at: [-0.075, 0.105, -0.055], paint: PAPER },
      {
        round: [0.046, 0.046, 0.006],
        at: [-0.075, 0.117, -0.055],
        paint: DARK,
      },
      { round: [0.055, 0.056, 0.04], at: [-0.075, 0.03, -0.055], paint: PAPER },
    ],
  },
  snack: {
    R: [
      { size: [0.045, 0.06, 0.1], at: [-0.05, 0.02, -0.1], paint: YELLOW },
      { size: [0.05, 0.065, 0.02], at: [-0.05, 0.02, -0.145], paint: RED },
      {
        size: [0.036, 0.05, 0.065],
        at: [-0.05, 0.02, -0.185],
        paint: [0.3, 0.12, 0.04],
      },
    ],
  },
  polish: {
    L: [
      { round: [0.042, 0.066, 0.17], at: [0.075, 0.05, -0.05], paint: YELLOW },
      { round: [0.069, 0.069, 0.018], at: [0.075, 0.138, -0.05], paint: STEEL },
      { round: [0.05, 0.046, 0.022], at: [0.075, -0.044, -0.05], paint: STEEL },
    ],
    R: [{ size: [0.03, 0.13, 0.14], at: [-0.035, 0, -0.05], paint: TEAL }],
  },
  write: {
    L: [
      { size: [0.018, 0.21, 0.3], at: [0.045, 0.02, -0.07], paint: RED },
      { size: [0.006, 0.18, 0.24], at: [0.057, 0.02, -0.055], paint: PAPER },
      { size: [0.02, 0.09, 0.032], at: [0.06, 0.02, -0.2], paint: STEEL },
    ],
    R: [
      { size: [0.016, 0.016, 0.13], at: [-0.03, 0.02, -0.08], paint: YELLOW },
      { size: [0.01, 0.01, 0.02], at: [-0.03, 0.02, -0.155], paint: DARK },
    ],
  },
  repair: {
    L: [
      { size: [0.1, 0.13, 0.15], at: [0.095, 0.01, -0.06], paint: YELLOW },
      { size: [0.02, 0.09, 0.11], at: [0.15, 0.01, -0.06], paint: DARK },
      {
        size: [0.012, 0.022, 0.07],
        at: [0.162, 0.03, -0.06],
        paint: [0.1, 0.6, 0.35],
      },
      { size: [0.108, 0.025, 0.158], at: [0.095, 0.062, -0.06], paint: STEEL },
    ],
    R: [
      {
        round: [0.02, 0.02, 0.09],
        at: [-0.03, 0.01, -0.035],
        paint: RED,
        lies: true,
      },
      {
        round: [0.008, 0.008, 0.1],
        at: [-0.03, 0.01, -0.12],
        paint: STEEL,
        lies: true,
      },
    ],
  },
  book: {
    L: [
      {
        size: [0.014, 0.115, 0.2],
        at: [0.05, -0.045, -0.06],
        paint: TEAL,
        tilt: 0.18,
      },
      {
        size: [0.014, 0.115, 0.2],
        at: [0.05, 0.07, -0.06],
        paint: TEAL,
        tilt: -0.18,
      },
      {
        size: [0.016, 0.1, 0.18],
        at: [0.06, -0.042, -0.06],
        paint: PAPER,
        tilt: 0.18,
      },
      {
        size: [0.016, 0.1, 0.18],
        at: [0.06, 0.067, -0.06],
        paint: PAPER,
        tilt: -0.18,
      },
    ],
  },
};

export function makeProp(name: string, parts: readonly Part[], scene: Scene) {
  const meshes = parts.map((part) => {
    const paint = new Color4(...part.paint, 1);
    let mesh: Mesh;
    if ("size" in part) {
      mesh = MeshBuilder.CreateBox(
        name,
        {
          width: part.size[0],
          height: part.size[1],
          depth: part.size[2],
          faceColors: Array.from({ length: 6 }, () => paint),
        },
        scene,
      );
      mesh.rotation.z = part.tilt ?? 0;
    } else {
      const [below, above, height] = part.round;
      mesh = MeshBuilder.CreateCylinder(
        name,
        {
          diameterBottom: below * 2,
          diameterTop: above * 2,
          height,
          tessellation: 10,
          faceColors: [paint, paint, paint],
        },
        scene,
      );
      if (part.lies) mesh.rotation.x = Math.PI / 2;
    }
    mesh.position.set(...part.at);
    mesh.bakeCurrentTransformIntoVertices();
    return mesh;
  });
  const mesh = meshes.length > 1 ? Mesh.MergeMeshes(meshes, true)! : meshes[0]!;
  mesh.name = name;
  return mesh;
}
