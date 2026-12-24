/**
 * Exterior-only presentation rules for ships the viewer is not aboard (wiki
 * `Architecture/Visibility and Interest Management`, hard rule 6: "Other ships never render
 * interiors"). Pure data: the renderer builds remote hulls from `exteriorOnlyDress`, never from a
 * deck dressing, and the server names a remote hull only by its public prefab exterior id.
 */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { DressedShip } from "./ship-dresser";

/** Published exterior id of a trusted developer prefab hull: `prefab:<prefabId>` (or with sorted
 * exterior mount overrides: `prefab:<prefabId>;<mountId>=<componentId>,...`). The prefab
 * document revision travels separately (`appearanceRevision`), so the pair names one exterior
 * appearance without any per-instance or interior data (#1064). */
export const PREFAB_EXTERIOR_PREFIX = "prefab:";
/** A perceived ship with no published exterior (not a trusted prefab): drawn as a marker only. */
export const UNPUBLISHED_EXTERIOR_ID = "unpublished";
const PREFAB_ID = /^[a-z0-9][a-z0-9.-]{2,63}$/;
const SLOT_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const COMPONENT_ID = /^(?:-|[a-z0-9][a-z0-9._-]{1,63})$/;
const MAX_EXTERIOR_SWAPS = 128;

export function prefabExteriorAssetId(prefabId: string): string {
  if (!PREFAB_ID.test(prefabId)) throw Error("Invalid prefab id");
  return PREFAB_EXTERIOR_PREFIX + prefabId;
}

function parseExteriorSwaps(raw: string): Record<string, string> | undefined {
  if (!raw) return undefined;
  const parts = raw.split(",");
  if (parts.length > MAX_EXTERIOR_SWAPS) return undefined;
  const swaps: Record<string, string> = {};
  let prev = "";
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) return undefined;
    const slot = part.slice(0, eq);
    const comp = part.slice(eq + 1);
    if (!SLOT_ID.test(slot) || !COMPONENT_ID.test(comp)) return undefined;
    if (prev && slot <= prev) return undefined;
    swaps[slot] = comp;
    prev = slot;
  }
  return swaps;
}

/** The prefab id named by a published exterior id, or undefined for any other id. */
export function prefabIdOfExterior(assetId: string): string | undefined {
  if (!assetId.startsWith(PREFAB_EXTERIOR_PREFIX)) return undefined;
  const body = assetId.slice(PREFAB_EXTERIOR_PREFIX.length);
  const sep = body.indexOf(";");
  if (sep < 0) return PREFAB_ID.test(body) ? body : undefined;
  const id = body.slice(0, sep);
  if (!PREFAB_ID.test(id)) return undefined;
  return parseExteriorSwaps(body.slice(sep + 1)) ? id : undefined;
}

/** Exterior mount overrides carried by a published exterior id, or undefined when unmodified/invalid. */
export function exteriorSwapsOf(
  assetId: string,
): Readonly<Record<string, string>> | undefined {
  if (!assetId.startsWith(PREFAB_EXTERIOR_PREFIX)) return undefined;
  const body = assetId.slice(PREFAB_EXTERIOR_PREFIX.length);
  const sep = body.indexOf(";");
  if (sep < 0) return undefined;
  const id = body.slice(0, sep);
  if (!PREFAB_ID.test(id)) return undefined;
  return parseExteriorSwaps(body.slice(sep + 1));
}

const exteriorSlotKey = (
  m: Pick<ShipPrefabDocumentV1["mounts"][number], "attach" | "at" | "normal">,
) => `${m.attach}:${m.at[0]},${m.at[1]}:${m.normal ?? ""}`;

/**
 * Canonical published exterior id for a player-modified ship (#1064).
 * Compares only non-interior mounts against the base prefab by physical slot so internal piece IDs
 * and interior edits never leak and two ships with the same outside share one id and prototype.
 */
export function prefabExteriorAssetIdForDocument(
  base: ShipPrefabDocumentV1,
  actual: ShipPrefabDocumentV1,
): string {
  const baseId = prefabExteriorAssetId(base.id);
  const actualBySlot = new Map<string, string>();
  for (const m of actual.mounts) {
    if (m.attach === "interior") continue;
    actualBySlot.set(exteriorSlotKey(m), m.component);
  }
  const swaps: [string, string][] = [];
  for (const m of base.mounts) {
    if (m.attach === "interior") continue;
    if (!SLOT_ID.test(m.id)) continue;
    const now = actualBySlot.get(exteriorSlotKey(m)) ?? "-";
    if (now !== m.component && COMPONENT_ID.test(now)) swaps.push([m.id, now]);
  }
  if (!swaps.length) return baseId;
  swaps.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${baseId};${swaps.map(([id, comp]) => `${id}=${comp}`).join(",")}`;
}

/** Apply exterior-only mount overrides to a published prefab document without touching interiors. */
export function applyExteriorSwaps(
  base: ShipPrefabDocumentV1,
  swaps: Readonly<Record<string, string>>,
): ShipPrefabDocumentV1 {
  const mounts = base.mounts.flatMap((m) => {
    if (m.attach === "interior") return [m];
    const next = swaps[m.id];
    if (next === undefined) return [m];
    if (next === "-") return [];
    return [{ ...m, component: next }];
  });
  return { ...base, mounts };
}

/**
 * The flight-view exterior of a dressed prefab and nothing else: hull, roof, exterior
 * components (face, rear, top and edge mounts) and hull markings. Interior-attached modules
 * (including consoles visible through a canopy), deck furniture, room lights, room labels and
 * wall contact strips are dropped, as is every deck-only placement.
 */
export function exteriorOnlyDress(dressed: DressedShip): DressedShip {
  const outside = <T extends { view: string }>(rows: readonly T[]) =>
    rows.filter((r) => r.view !== "deck");
  return {
    ...dressed,
    kit: outside(dressed.kit),
    generated: outside(dressed.generated),
    decals: outside(dressed.decals),
    components: outside(dressed.components).filter(
      (c) => c.placement.mount.attach !== "interior",
    ),
    objects: [],
    lights: [],
    labels: [],
    contacts: [],
  };
}
