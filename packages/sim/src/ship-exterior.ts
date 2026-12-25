/**
 * Exterior-only presentation rules for ships the viewer is not aboard (wiki
 * `Architecture/Visibility and Interest Management`, hard rule 6: "Other ships never render
 * interiors"). Pure data: the renderer builds remote hulls from `exteriorOnlyDress`, never from a
 * deck dressing, and the server names a remote hull only by its public prefab exterior id.
 */
import type {
  ShipPrefabDocumentV1,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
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
const HULL_DELTA_TOKEN = /^[+-]-?\d+_-?\d+$/;
const EXTRA_MOUNT_KEY =
  /^@(face|top|edge):(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?):(fore|aft|port|starboard|)$/;
const MAX_EXTERIOR_SWAPS = 256;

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
    if (slot === "hull") {
      const tokens = comp.split(".").filter(Boolean);
      if (!tokens.length || !tokens.every((t) => HULL_DELTA_TOKEN.test(t)))
        return undefined;
    } else if (slot === "theme") {
      if (!(comp in SHIP_THEMES)) return undefined;
    } else if (slot.startsWith("@")) {
      if (
        !EXTRA_MOUNT_KEY.test(slot) ||
        !COMPONENT_ID.test(comp) ||
        comp === "-"
      )
        return undefined;
    } else if (!SLOT_ID.test(slot) || !COMPONENT_ID.test(comp)) {
      return undefined;
    }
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

/** Exterior mount and hull-tile overrides carried by a published exterior id, or undefined when unmodified/invalid. */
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

const extraMountSlot = (
  m: Pick<ShipPrefabDocumentV1["mounts"][number], "attach" | "at" | "normal">,
) => `@${m.attach}:${m.at[0]}:${m.at[1]}:${m.normal ?? ""}`;

/**
 * Canonical published exterior id for a player-modified ship (#1064, #1055, #940).
 * Compares deck-0 hull tiles and non-interior mounts against the base prefab by physical
 * position so internal piece IDs and interior edits never leak and two ships with the same
 * outside share one id and prototype.
 */
export function prefabExteriorAssetIdForDocument(
  base: ShipPrefabDocumentV1,
  actual: ShipPrefabDocumentV1,
): string {
  const baseId = prefabExteriorAssetId(base.id);
  const actualBySlot = new Map<
    string,
    ShipPrefabDocumentV1["mounts"][number]
  >();
  for (const m of actual.mounts) {
    if (m.attach === "interior") continue;
    actualBySlot.set(exteriorSlotKey(m), m);
  }
  const baseSlots = new Set<string>();
  const swaps: [string, string][] = [];
  for (const m of base.mounts) {
    if (m.attach === "interior") continue;
    const sk = exteriorSlotKey(m);
    baseSlots.add(sk);
    if (!SLOT_ID.test(m.id)) continue;
    const now = actualBySlot.get(sk)?.component ?? "-";
    if (now !== m.component && COMPONENT_ID.test(now)) swaps.push([m.id, now]);
  }
  // Newly added or moved exterior mounts (e.g. side guns or engines on new sockets).
  for (const [sk, m] of actualBySlot) {
    if (baseSlots.has(sk)) continue;
    if (m.tile !== undefined) continue;
    const key = extraMountSlot(m);
    if (EXTRA_MOUNT_KEY.test(key) && COMPONENT_ID.test(m.component))
      swaps.push([key, m.component]);
  }
  // Deck-0 hull tile additions and removals (#940).
  const baseHull = base.volumes.find((v) => v.kind === "hull" && v.deck === 0);
  const actualHull = actual.volumes.find(
    (v) => v.kind === "hull" && v.deck === 0,
  );
  if (baseHull && actualHull) {
    const cellKey = (x: number, y: number) => `${x}_${y}`;
    const baseSet = new Set(baseHull.tiles.map((t) => cellKey(t.x, t.y)));
    const actualSet = new Set(actualHull.tiles.map((t) => cellKey(t.x, t.y)));
    const deltas: string[] = [];
    for (const t of actualHull.tiles) {
      const k = cellKey(t.x, t.y);
      if (!baseSet.has(k) && t.shape === "square") deltas.push(`+${k}`);
    }
    for (const t of baseHull.tiles) {
      const k = cellKey(t.x, t.y);
      if (!actualSet.has(k)) deltas.push(`-${k}`);
    }
    if (deltas.length) {
      deltas.sort();
      swaps.push(["hull", deltas.join(".")]);
    }
  }
  // Custom ship paint/theme override so painted ships never revert to default faction colours.
  if (actual.theme !== base.theme && actual.theme in SHIP_THEMES) {
    swaps.push(["theme", actual.theme]);
  }
  if (!swaps.length) return baseId;
  swaps.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${baseId};${swaps.map(([id, comp]) => `${id}=${comp}`).join(",")}`;
}

/** Apply exterior-only hull and mount overrides to a published prefab document without touching interiors. */
export function applyExteriorSwaps(
  base: ShipPrefabDocumentV1,
  swaps: Readonly<Record<string, string>>,
): ShipPrefabDocumentV1 {
  let volumes = base.volumes;
  const hullSpec = swaps.hull;
  if (hullSpec) {
    const hullIdx = base.volumes.findIndex(
      (v) => v.kind === "hull" && v.deck === 0,
    );
    if (hullIdx >= 0) {
      const hull = base.volumes[hullIdx]!;
      const removed = new Set<string>();
      const added: [number, number][] = [];
      for (const tok of hullSpec.split(".")) {
        const sign = tok[0];
        const [x, y] = tok.slice(1).split("_").map(Number) as [number, number];
        if (sign === "-") removed.add(`${x},${y}`);
        else if (sign === "+") added.push([x, y]);
      }
      const nextTiles = [
        ...hull.tiles.filter((t) => !removed.has(`${t.x},${t.y}`)),
        ...added.map(([x, y]) => ({
          shape: "square" as const,
          x,
          y,
          rot: 0 as const,
          reflected: false,
        })),
      ];
      volumes = base.volumes.map((v, i) =>
        i === hullIdx ? { ...v, tiles: nextTiles } : v,
      );
    }
  }
  const mounts = base.mounts.flatMap((m) => {
    if (m.attach === "interior") return [m];
    const next = swaps[m.id];
    if (next === undefined) return [m];
    if (next === "-") return [];
    return [{ ...m, component: next }];
  });
  let extraSeq = 0;
  for (const [key, comp] of Object.entries(swaps)) {
    if (!key.startsWith("@")) continue;
    const match = EXTRA_MOUNT_KEY.exec(key);
    if (!match) continue;
    const attach = match[1] as "face" | "top" | "edge";
    const x = Number(match[2]);
    const y = Number(match[3]);
    const normal = match[4]
      ? (match[4] as "fore" | "aft" | "port" | "starboard")
      : undefined;
    mounts.push({
      id: `ext-${++extraSeq}`,
      component: comp,
      attach,
      at: [x, y],
      ...(normal ? { normal } : {}),
    });
  }
  const theme =
    swaps.theme && swaps.theme in SHIP_THEMES
      ? (swaps.theme as ShipThemeId)
      : base.theme;
  return { ...base, theme, volumes, mounts };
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
