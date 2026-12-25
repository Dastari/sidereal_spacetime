/**
 * Pure frame-and-socket item-backed ship mount authority rules (issue #188).
 *
 * - Mount frames declare a structural frame class (`MountFrameKind`) with socket type,
 *   size capacity (turret frames carry one size class smaller), and allowed component families.
 * - Physical inventory items can be socketed into compatible empty frames while preserving
 *   their exact item UUID; unsocketing restores that same UUID to a reachable container.
 * - Deterministic key/ID helpers and capacity caps keep reducer storage bounded.
 */
import {
  SHIP_SIZE_CLASSES,
  shipSizeRank,
  type ShipComponentCatalog,
  type ShipComponentDefinition,
  type ShipComponentFamily,
  type ShipMountSocket,
  type ShipSizeClass,
} from "@sidereal/content/ship-components";

export const SHIP_MOUNT_LIMITS = Object.freeze({
  maxSlotsPerShip: 128,
  maxReceiptsPerActor: 4096,
  maxIdLength: 80,
  reachM: 4.0,
});

export const MOUNT_FRAME_KINDS = [
  "interior.sm",
  "interior.md",
  "interior.lg",
  "interior.xl",
  "interior.xxl",
  "roof.fixed.sm",
  "roof.fixed.md",
  "roof.fixed.lg",
  "roof.fixed.xl",
  "roof.fixed.xxl",
  "roof.turret.md",
  "roof.turret.lg",
  "roof.turret.xl",
  "roof.turret.xxl",
  "hull.face.sm",
  "hull.face.md",
  "hull.face.lg",
  "hull.face.xl",
  "hull.gun.sm",
  "hull.gun.md",
  "hull.gun.lg",
  "hull.rear.sm",
  "hull.rear.md",
  "hull.rear.lg",
  "hull.rear.xl",
  "hull.edge.sm",
  "hull.edge.md",
  "hull.edge.lg",
  "hull.edge.xl",
  "hull.bottom.sm",
  "hull.bottom.md",
  "hull.bottom.lg",
  "hull.bottom.xl",
  "utility.sm",
  "utility.md",
  "utility.lg",
] as const;

export type MountFrameKind = (typeof MOUNT_FRAME_KINDS)[number];

export interface MountFrameSpec {
  kind: MountFrameKind;
  socket: ShipMountSocket;
  /** Physical frame size class. */
  frameSizeClass: ShipSizeClass;
  /** Maximum socketable component size class (one rank down for rotating turrets). */
  maxComponentSizeClass: ShipSizeClass;
  turret: boolean;
  allowedFamilies: readonly ShipComponentFamily[];
}

const INTERIOR_FAMILIES: readonly ShipComponentFamily[] = [
  "power",
  "thermal",
  "ammunition",
  "defense",
  "interior",
  "propulsion",
  "structure",
];
const ROOF_FAMILIES: readonly ShipComponentFamily[] = [
  "weapon",
  "sensor",
  "defense",
  "utility",
  "power",
  "thermal",
  "structure",
];
/** Hull side drive slots take drives only (#1056); side guns need their own `hull.gun.*` slot. */
const FACE_FAMILIES: readonly ShipComponentFamily[] = ["propulsion"];
const SIDE_GUN_FAMILIES: readonly ShipComponentFamily[] = ["weapon"];
const REAR_FAMILIES: readonly ShipComponentFamily[] = [
  "propulsion",
  "defense",
  "thermal",
  "utility",
];
const EDGE_FAMILIES: readonly ShipComponentFamily[] = ["structure", "utility"];
const BOTTOM_FAMILIES: readonly ShipComponentFamily[] = [
  "propulsion",
  "defense",
  "utility",
  "structure",
];
const UTILITY_FAMILIES: readonly ShipComponentFamily[] = [
  "power",
  "thermal",
  "defense",
  "sensor",
  "utility",
  "interior",
];

function sizeDown(size: ShipSizeClass): ShipSizeClass {
  const rank = shipSizeRank(size);
  return SHIP_SIZE_CLASSES[Math.max(0, rank - 1)];
}

function makeFrame(
  kind: MountFrameKind,
  socket: ShipMountSocket,
  frameSizeClass: ShipSizeClass,
  allowedFamilies: readonly ShipComponentFamily[],
  turret = false,
): MountFrameSpec {
  return {
    kind,
    socket,
    frameSizeClass,
    maxComponentSizeClass: turret ? sizeDown(frameSizeClass) : frameSizeClass,
    turret,
    allowedFamilies,
  };
}

export const MOUNT_FRAME_SPECS: Readonly<
  Record<MountFrameKind, MountFrameSpec>
> = Object.freeze({
  "interior.sm": makeFrame("interior.sm", "interior", "SM", INTERIOR_FAMILIES),
  "interior.md": makeFrame("interior.md", "interior", "MD", INTERIOR_FAMILIES),
  "interior.lg": makeFrame("interior.lg", "interior", "LG", INTERIOR_FAMILIES),
  "interior.xl": makeFrame("interior.xl", "interior", "XL", INTERIOR_FAMILIES),
  "interior.xxl": makeFrame(
    "interior.xxl",
    "interior",
    "XXL",
    INTERIOR_FAMILIES,
  ),
  "roof.fixed.sm": makeFrame("roof.fixed.sm", "top", "SM", ROOF_FAMILIES),
  "roof.fixed.md": makeFrame("roof.fixed.md", "top", "MD", ROOF_FAMILIES),
  "roof.fixed.lg": makeFrame("roof.fixed.lg", "top", "LG", ROOF_FAMILIES),
  "roof.fixed.xl": makeFrame("roof.fixed.xl", "top", "XL", ROOF_FAMILIES),
  "roof.fixed.xxl": makeFrame("roof.fixed.xxl", "top", "XXL", ROOF_FAMILIES),
  "roof.turret.md": makeFrame(
    "roof.turret.md",
    "top",
    "MD",
    ROOF_FAMILIES,
    true,
  ),
  "roof.turret.lg": makeFrame(
    "roof.turret.lg",
    "top",
    "LG",
    ROOF_FAMILIES,
    true,
  ),
  "roof.turret.xl": makeFrame(
    "roof.turret.xl",
    "top",
    "XL",
    ROOF_FAMILIES,
    true,
  ),
  "roof.turret.xxl": makeFrame(
    "roof.turret.xxl",
    "top",
    "XXL",
    ROOF_FAMILIES,
    true,
  ),
  "hull.face.sm": makeFrame("hull.face.sm", "face", "SM", FACE_FAMILIES),
  "hull.face.md": makeFrame("hull.face.md", "face", "MD", FACE_FAMILIES),
  "hull.face.lg": makeFrame("hull.face.lg", "face", "LG", FACE_FAMILIES),
  "hull.face.xl": makeFrame("hull.face.xl", "face", "XL", FACE_FAMILIES),
  "hull.gun.sm": makeFrame("hull.gun.sm", "face", "SM", SIDE_GUN_FAMILIES),
  "hull.gun.md": makeFrame("hull.gun.md", "face", "MD", SIDE_GUN_FAMILIES),
  "hull.gun.lg": makeFrame("hull.gun.lg", "face", "LG", SIDE_GUN_FAMILIES),
  "hull.rear.sm": makeFrame("hull.rear.sm", "rear", "SM", REAR_FAMILIES),
  "hull.rear.md": makeFrame("hull.rear.md", "rear", "MD", REAR_FAMILIES),
  "hull.rear.lg": makeFrame("hull.rear.lg", "rear", "LG", REAR_FAMILIES),
  "hull.rear.xl": makeFrame("hull.rear.xl", "rear", "XL", REAR_FAMILIES),
  "hull.edge.sm": makeFrame("hull.edge.sm", "edge", "SM", EDGE_FAMILIES),
  "hull.edge.md": makeFrame("hull.edge.md", "edge", "MD", EDGE_FAMILIES),
  "hull.edge.lg": makeFrame("hull.edge.lg", "edge", "LG", EDGE_FAMILIES),
  "hull.edge.xl": makeFrame("hull.edge.xl", "edge", "XL", EDGE_FAMILIES),
  "hull.bottom.sm": makeFrame(
    "hull.bottom.sm",
    "bottom",
    "SM",
    BOTTOM_FAMILIES,
  ),
  "hull.bottom.md": makeFrame(
    "hull.bottom.md",
    "bottom",
    "MD",
    BOTTOM_FAMILIES,
  ),
  "hull.bottom.lg": makeFrame(
    "hull.bottom.lg",
    "bottom",
    "LG",
    BOTTOM_FAMILIES,
  ),
  "hull.bottom.xl": makeFrame(
    "hull.bottom.xl",
    "bottom",
    "XL",
    BOTTOM_FAMILIES,
  ),
  "utility.sm": makeFrame("utility.sm", "interior", "SM", UTILITY_FAMILIES),
  "utility.md": makeFrame("utility.md", "interior", "MD", UTILITY_FAMILIES),
  "utility.lg": makeFrame("utility.lg", "interior", "LG", UTILITY_FAMILIES),
});

/**
 * Built-in physical inventory items that map to modular ship-component catalog definitions
 * when socketed into a compatible mount frame. Items not listed here must directly match a
 * ship component catalog ID (optionally prefixed with `component:` or `ship-component:`).
 */
export const ITEM_TO_SHIP_COMPONENT_ID: Readonly<Record<string, string>> =
  Object.freeze({
    "power-cell": "battery.sm",
    "shield-emitter": "shield-emitter.sm",
    scanner: "scanner-mast.sm",
    "sample-scanner": "scanner-mast.sm",
  });

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const OP_ID_RE = /^[a-zA-Z0-9:_./-]{1,80}$/;

export function isValidMountFrameKind(value: string): value is MountFrameKind {
  return Object.hasOwn(MOUNT_FRAME_SPECS, value);
}

export function assertValidMountFrameKind(value: string): MountFrameKind {
  if (typeof value !== "string" || !isValidMountFrameKind(value))
    throw Error(`Unsupported mount frame kind: ${String(value)}`);
  return value;
}

export function assertValidMountId(mountId: string): string {
  if (typeof mountId !== "string" || !ID_RE.test(mountId))
    throw Error("Invalid mount ID");
  return mountId;
}

export function assertValidMountDeckId(deckId: string): string {
  if (typeof deckId !== "string" || !ID_RE.test(deckId))
    throw Error("Invalid deck ID");
  return deckId;
}

export function assertValidMountOperationId(operationId: string): string {
  if (typeof operationId !== "string" || !OP_ID_RE.test(operationId))
    throw Error("Invalid mount operation ID");
  return operationId;
}

/** Deterministic primary key `${shipId}/${mountId}` for `ship_mount_slot`. */
export function mountSlotKey(shipId: string, mountId: string): string {
  if (typeof shipId !== "string" || !shipId.trim())
    throw Error("Ship ID is required");
  return `${shipId}/${assertValidMountId(mountId)}`;
}

/** Deterministic primary key `${actorId}:${operationId}` for `ship_mount_receipt`. */
export function mountReceiptKey(actorId: string, operationId: string): string {
  if (typeof actorId !== "string" || !actorId.trim())
    throw Error("Actor ID is required");
  return `${actorId}:${assertValidMountOperationId(operationId)}`;
}

/** Strip optional `component:` or `ship-component:` prefix or resolve built-in item alias. */
export function resolveShipComponentIdForItem(
  itemDefinitionId: string,
): string {
  if (typeof itemDefinitionId !== "string" || !itemDefinitionId.trim())
    return "";
  const trimmed = itemDefinitionId.trim();
  if (Object.hasOwn(ITEM_TO_SHIP_COMPONENT_ID, trimmed))
    return ITEM_TO_SHIP_COMPONENT_ID[trimmed];
  if (trimmed.startsWith("ship-component:"))
    return trimmed.slice("ship-component:".length);
  if (trimmed.startsWith("component:"))
    return trimmed.slice("component:".length);
  return trimmed;
}

export interface MountCompatibilityResult {
  ok: boolean;
  reason: string | null;
  frame?: MountFrameSpec;
  component?: ShipComponentDefinition;
  componentDefinitionId?: string;
}

/**
 * Validate whether a physical inventory item (`itemDefinitionId`) can be socketed into
 * a mount frame (`frameKind`) against the ship's pinned component catalog.
 */
export function validateComponentForMountFrame(
  frameKind: string,
  itemDefinitionId: string,
  catalog: ShipComponentCatalog,
): MountCompatibilityResult {
  if (!isValidMountFrameKind(frameKind))
    return { ok: false, reason: `Unsupported mount frame kind: ${frameKind}` };
  const frame = MOUNT_FRAME_SPECS[frameKind];
  const componentId = resolveShipComponentIdForItem(itemDefinitionId);
  if (!componentId)
    return {
      ok: false,
      reason: "Item cannot be socketed into a ship mount frame",
    };
  const component = catalog.components.find((c) => c.id === componentId);
  if (!component)
    return {
      ok: false,
      reason: `Item '${itemDefinitionId}' is not a mountable ship component`,
    };
  if (component.status === "future")
    return {
      ok: false,
      reason: `Component '${component.id}' is not available for installation`,
    };
  if (!frame.allowedFamilies.includes(component.family))
    return {
      ok: false,
      reason: frameKind.startsWith("hull.face.")
        ? "This slot is for a drive"
        : `Component family '${component.family}' is incompatible with frame '${frameKind}'`,
    };
  // Utility frames accept interior-socketed components as well as small top/face sensors/shields.
  const socketCompatible =
    component.mount.sockets.includes(frame.socket) ||
    (frameKind.startsWith("utility.") &&
      component.mount.sockets.some(
        (s) => s === "interior" || s === "top" || s === "face",
      ));
  if (!socketCompatible)
    return {
      ok: false,
      reason: `Component '${component.id}' requires socket ${component.mount.sockets.join("/")} (frame provides '${frame.socket}')`,
    };
  if (component.mount.rearOnly && frame.socket !== "rear")
    return {
      ok: false,
      reason: `Component '${component.id}' may only mount on a rear hull frame`,
    };
  if (
    shipSizeRank(component.sizeClass) >
    shipSizeRank(frame.maxComponentSizeClass)
  )
    return {
      ok: false,
      reason: `Component size ${component.sizeClass} exceeds frame '${frameKind}' capacity (${frame.maxComponentSizeClass})`,
    };
  return {
    ok: true,
    reason: null,
    frame,
    component,
    componentDefinitionId: component.id,
  };
}

/** Deterministic grid footprint fallback when unsocketing a catalog ship-component item. */
export function componentGridFootprint(component: ShipComponentDefinition): {
  width: number;
  height: number;
  massKg: number;
} {
  const width = Math.max(1, Math.min(4, Math.round(component.mount.cells[0])));
  const height = Math.max(1, Math.min(4, Math.round(component.mount.cells[1])));
  return { width, height, massKg: Math.max(0.1, component.massKg) };
}
