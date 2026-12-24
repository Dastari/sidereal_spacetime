/**
 * The machines that ships and stations share (#858): one model for each component, by the component's own name.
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
