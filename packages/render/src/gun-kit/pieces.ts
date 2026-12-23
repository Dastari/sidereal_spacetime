/** The list of the gun kit: files, muzzles, pivots and lamp states, without anything that draws. */
import list from "./gun-kit.json";

export type GunKitNode = "frame" | "yaw" | "pitch" | "barrel" | "spin";
type Point = readonly [number, number, number];
export interface GunKitPiece {
  /** Near and far version. */
  files: readonly { file: string; bytes: number; sha256: string }[];
  triangles: readonly number[];
  /** Places by name, in the rest pose. */
  sockets: Readonly<Record<string, Point>>;
  /** Where the barrels tilt. */
  pivot?: Point;
}
const pieces = new Map(
  Object.entries(list.pieces as unknown as Record<string, GunKitPiece>),
);
export const gunKitPiece = (id: string) => pieces.get(id);
export const gunKitIds = () => [...pieces.keys()];
export const gunKitUrl = (file: string) =>
  `/assets/gun-kit/${list.revision}/${file}`;

const SIZES = ["sm", "md", "lg", "xl"];
/** A ring carries a gun one size smaller. */
export function turretFor(component: string): string | undefined {
  const size = SIZES.indexOf(component.split(".").at(-1)!),
    mount = `mount.turret.${SIZES[size + 1]}`;
  return size >= 0 && pieces.has(mount) ? mount : undefined;
}
/** Muzzles in the gun's own frame, in the order of the barrels. */
export const gunMuzzles = (component: string): Point[] =>
  Object.entries(pieces.get(component)?.sockets ?? {}).flatMap(([name, at]) =>
    name.startsWith("socket.muzzle") ? [at] : [],
  );

export const GUN_STATES = ["idle", "tracking", "firing", "off"] as const;
export type GunState = (typeof GUN_STATES)[number];
/** Share of a lamp's full light: power lamps and lamps that say it is armed. */
export const GUN_LAMPS: Readonly<
  Record<GunState, readonly [power: number, armed: number]>
> = {
  idle: [0.4, 0],
  tracking: [1, 0.4],
  firing: [1.6, 0.5],
  off: [0, 0],
};

/** Height of the plate that a gun stands on when it is a part of a ship. */
export const SHIP_GUN_FOOT_M =
  pieces.get("mount.fixed.sm")!.sockets["socket.gun"]![1];
