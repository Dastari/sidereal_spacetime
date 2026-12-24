/**
 * The round version of the working machines (#858), by the name of the component. Stations use it; ships keep their
 * own animated machines, which stay the main design (owner, 2026-12-24).
 * Files are written by scripts/art_library/machine_kit/export.py, in the format of the station kit.
 */
import list from "./machine-kit.json";

export interface MachineKitPiece {
  /** The near and the far version are in one file. */
  file: { file: string; bytes: number; sha256: string };
  triangles: readonly [near: number, far: number];
  /** Width, depth and height in metres. */
  size: readonly [number, number, number];
  /** Where the lines of the component come up through the floor, seen from above. */
  ports: readonly { kind: string; at: readonly [number, number] }[];
}
const pieces = new Map(
  Object.entries(list.pieces as unknown as Record<string, MachineKitPiece>),
);
export const machineKitPiece = (component: string) => pieces.get(component);
export const machineKitIds = () => [...pieces.keys()];
export const machineKitUrl = (component: string) =>
  `/assets/machine-kit/${list.revision}/${pieces.get(component)!.file.file}`;
