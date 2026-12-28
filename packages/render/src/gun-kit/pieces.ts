/** The list of the gun kit: files, muzzles, pivots and lamp states, without anything that draws. */
import { plainPartId } from "@sidereal/content/technology";
import list from "./gun-kit.json";

/** The nodes of the mount standard. */
export type GunNode = "frame" | "yaw" | "pitch" | "barrel" | "spin";
/** With what a torpedo launcher has instead: its load and the doors of its mouths. */
export type GunKitNode = GunNode | "load" | "doorU" | "doorD";
type Point = readonly [number, number, number];
export interface GunKitPiece {
  /** Near and far version. */
  files: readonly { file: string; bytes: number; sha256: string }[];
  triangles: readonly number[];
  /** Places by name, in the rest pose. */
  sockets: Readonly<Record<string, Point>>;
  /** Where the barrels tilt. */
  pivot?: Point;
  /** It stands on the side of a hull and brings its own mount, `frame`. */
  side?: true;
  /** Where a side gun turns: its origin is the middle of the mount on the hull. */
  axis?: Point;
}
const pieces = new Map(
  Object.entries(list.pieces as unknown as Record<string, GunKitPiece>),
);
export const gunKitPiece = (id: string) => pieces.get(plainPartId(id));
export const gunKitIds = () => [...pieces.keys()];
export const gunKitUrl = (file: string) =>
  `/assets/gun-kit/${list.revision}/${file}`;

const SIZES = ["sm", "md", "lg", "xl", "xxl"];
/** A ring carries a gun one size smaller. Side guns stand on no ring. */
export function turretFor(component: string): string | undefined {
  const size = SIZES.indexOf(component.split(".").at(-1)!),
    mount = `mount.turret.${SIZES[size + 1]}`;
  if (gunKitPiece(component)?.side) return undefined;
  return size >= 0 && pieces.has(mount) ? mount : undefined;
}
/** Muzzles in the gun's own frame, in the order of the barrels. */
export const gunMuzzles = (component: string): Point[] =>
  Object.entries(gunKitPiece(component)?.sockets ?? {}).flatMap(([name, at]) =>
    name.startsWith("socket.muzzle") ? [at] : [],
  );

/** Warm white indicators beside the magenta chamber. Linear RGB. */
export const PLASMA_LAMP = [0.9, 0.65, 0.4] as const;
export const plasmaTurret = (id: string) =>
  /^(?:far\.)?(?:module\.)?plasma-turret\./.test(id);
export const plasmaLamp = (piece: string, name: string) =>
  plasmaTurret(piece) && /^emit_[aw]@gun(?:~|$)/.test(name);

/** The chamber beside cyan light: magenta would fight with it. Linear RGB. */
export const PLASMA_WARM = [1, 0.46, 0.1] as const;
/** Magenta by itself: the chamber of a plasma gun, the tail of the nova missile, the tall screen. */
export const plasmaChamber = (piece: string, name: string) =>
  plasmaTurret(piece)
    ? /^emit_c@gun(?:~|$)/.test(name)
    : /(?:missile\.nova\.|wall_screen_tall)/.test(piece) &&
      /^emit_c@mid(?:~|$)/.test(name);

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
