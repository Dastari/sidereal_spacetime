/**
 * Exterior-only presentation rules for ships the viewer is not aboard (wiki
 * `Architecture/Visibility and Interest Management`, hard rule 6: "Other ships never render
 * interiors"). Pure data: the renderer builds remote hulls from `exteriorOnlyDress`, never from a
 * deck dressing, and the server names a remote hull only by its public prefab exterior id.
 */
import {
  G,
  type ShapeTilePlacement,
} from "@sidereal/content/construction-grammar";
import {
  COCKPIT_STYLES,
  EMBLEM_IDS,
  type CockpitStyle,
  type EmblemId,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import {
  FIGHTER_MODULES,
  fighterModules,
  withWings,
  type FighterModules,
} from "./fighter-modules";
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
/** A tile that is gone, or a new one: `+7_8` for a square, `+7_8_slope2_1` with the shape, how it is
 * turned and `r` when it is mirrored. */
const HULL_DELTA_TOKEN =
  /^(?:[+-]-?\d+_-?\d+|\+-?\d+_-?\d+_[a-z0-9]+_[0-3]r?)$/;
const EXTRA_MOUNT_KEY =
  /^@(face|top|edge):(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?):(fore|aft|port|starboard|)$/;
/** A roof mount at a place where the plan has another one or none, with the guns on it:
 * `#3:-1:fore=turret.sm.2.autocannon.sm`; `-` when there is nothing any more. */
const ROOF_TILE_KEY =
  /^#(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?):(fore|aft|port|starboard)$/;
const ROOF_TILE = /^(fixed|turret)\.([a-z]+)\.([0-9])\.(.*)$/;
/** No roof window and no name of the plan on it. */
const BARE = "bare";
/** A name of its own is told only to those who may read it, so the outside says how long it is. */
const LETTERS = "letters";
/** Colours, cockpit and what is painted on the hull, where it is not that of the design (#1493). */
const LOOK: Record<string, (value: string) => boolean> = {
  theme: (v) => v in SHIP_THEMES,
  cockpit: (v) => COCKPIT_STYLES.includes(v as CockpitStyle),
  emblem: (v) => EMBLEM_IDS.includes(v as EmblemId),
  [LETTERS]: (v) => /^(?:\d|1[0-6])$/.test(v),
  number: (v) => /^[A-Z0-9_./-]{0,10}$/.test(v),
  [BARE]: (v) => v === "1",
  wings: (v) => Object.hasOwn(FIGHTER_MODULES.wings, v),
};
const MAX_EXTERIOR_SWAPS = 256;

export function prefabExteriorAssetId(prefabId: string): string {
  if (!PREFAB_ID.test(prefabId)) throw Error("Invalid prefab id");
  return PREFAB_EXTERIOR_PREFIX + prefabId;
}

type RoofTile = NonNullable<ShipPrefabDocumentV1["mountTiles"]>[number];
const roofTileKey = ({ at, facing }: RoofTile) =>
  `#${at[0]}:${at[1]}:${facing}`;
function roofTileOf(key: string, value: string) {
  const where = ROOF_TILE_KEY.exec(key),
    what = ROOF_TILE.exec(value),
    size = what?.[2]!.toUpperCase() as RoofTile["size"];
  if (
    !where ||
    !what ||
    !(size in G.mountSizes) ||
    !COMPONENT_ID.test(what[4]!)
  )
    return undefined;
  return {
    tile: {
      kind: what[1] as RoofTile["kind"],
      size,
      at: [Number(where[1]), Number(where[2])] as [number, number],
      facing: where[3] as RoofTile["facing"],
    },
    guns: Number(what[3]),
    component: what[4]!,
  };
}
const sameTile = (a: RoofTile, b: RoofTile) =>
  a.kind === b.kind && a.size === b.size && roofTileKey(a) === roofTileKey(b);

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
    } else if (Object.hasOwn(LOOK, slot)) {
      if (!LOOK[slot]!(comp)) return undefined;
    } else if (slot.startsWith("#")) {
      if (
        !ROOF_TILE_KEY.test(slot) ||
        (comp !== "-" && !roofTileOf(slot, comp))
      )
        return undefined;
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
  const baseTiles = base.mountTiles ?? [],
    tiles = actual.mountTiles ?? [],
    newTiles = tiles.filter((t) => !baseTiles.some((b) => sameTile(t, b))),
    onNewTile = new Set(newTiles.map((t) => t.id)),
    goneTile = new Set(
      baseTiles
        .filter((b) => !tiles.some((t) => sameTile(t, b)))
        .map((b) => b.id),
    );
  const actualBySlot = new Map<
    string,
    ShipPrefabDocumentV1["mounts"][number]
  >();
  for (const m of actual.mounts) {
    if (m.attach === "interior") continue;
    if (m.tile !== undefined && onNewTile.has(m.tile)) continue;
    actualBySlot.set(exteriorSlotKey(m), m);
  }
  const baseSlots = new Set<string>();
  const swaps: [string, string][] = [];
  for (const m of base.mounts) {
    if (m.attach === "interior") continue;
    // It goes together with the mount it stands on.
    if (m.tile !== undefined && goneTile.has(m.tile)) continue;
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
  const roof = new Map<string, string>();
  for (const t of baseTiles)
    if (goneTile.has(t.id)) roof.set(roofTileKey(t), "-");
  for (const t of newTiles) {
    const guns = actual.mounts.filter((m) => m.tile === t.id);
    if (guns.length)
      roof.set(
        roofTileKey(t),
        `${t.kind}.${t.size.toLowerCase()}.${guns.length}.${guns[0]!.component}`,
      );
  }
  swaps.push(...roof);
  const wears = actual.markings,
    bare =
      !actual.skylights.length &&
      (base.skylights.length > 0 || (!!base.markings.name && !wears.name)),
    planned = bare ? { name: "", number: "" } : base.markings;
  if (bare) swaps.push([BARE, "1"]);
  if (wears.own || (planned.name && !wears.name))
    swaps.push([LETTERS, `${wears.name.length}`]);
  if (wears.number !== planned.number)
    swaps.push(["number", wears.number.replaceAll(" ", "_")]);
  if (wears.emblem !== base.markings.emblem)
    swaps.push(["emblem", wears.emblem]);
  if (actual.cockpit && actual.cockpit !== base.cockpit)
    swaps.push(["cockpit", actual.cockpit]);
  const wings = fighterModules(actual)?.wings;
  if (wings && wings !== fighterModules(base)?.wings)
    swaps.push(["wings", wings]);
  // Deck-0 hull tile additions and removals (#940).
  const baseHull = base.volumes.find((v) => v.kind === "hull" && v.deck === 0);
  const actualHull = actual.volumes.find(
    (v) => v.kind === "hull" && v.deck === 0,
  );
  if (baseHull && actualHull) {
    const key = (t: ShapeTilePlacement) =>
      t.shape === "square"
        ? `${t.x}_${t.y}`
        : `${t.x}_${t.y}_${t.shape}_${t.rot}${t.reflected ? "r" : ""}`;
    const was = new Set(baseHull.tiles.map(key));
    const is = new Set(actualHull.tiles.map(key));
    const deltas = [
      ...[...is].filter((k) => !was.has(k)).map((k) => `+${k}`),
      ...baseHull.tiles
        .filter((t) => !is.has(key(t)))
        .map((t) => `-${t.x}_${t.y}`),
    ];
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
      const added: ShapeTilePlacement[] = [];
      for (const tok of hullSpec.split(".")) {
        const [px, py, shape = "square", turned = "0"] = tok
            .slice(1)
            .split("_"),
          [x, y] = [Number(px), Number(py)];
        if (tok[0] === "-") removed.add(`${x},${y}`);
        else if (shape in G.shapeTiles)
          added.push({
            ...{ shape: shape as ShapeTilePlacement["shape"], x, y },
            rot: Number(turned[0]) as ShapeTilePlacement["rot"],
            reflected: turned.endsWith("r"),
          });
      }
      const nextTiles = [
        ...hull.tiles.filter((t) => !removed.has(`${t.x},${t.y}`)),
        ...added,
      ];
      volumes = base.volumes.map((v, i) =>
        i === hullIdx ? { ...v, tiles: nextTiles } : v,
      );
    }
  }
  if (swaps.wings)
    volumes = withWings(
      { ...base, volumes },
      swaps.wings as FighterModules["wings"],
    );
  const goneTiles = new Set(
      (base.mountTiles ?? [])
        .filter((t) => swaps[roofTileKey(t)] !== undefined)
        .map((t) => t.id),
    ),
    mountTiles = (base.mountTiles ?? []).filter((t) => !goneTiles.has(t.id));
  const mounts = base.mounts.flatMap((m) => {
    if (m.attach === "interior") return [m];
    if (m.tile !== undefined && goneTiles.has(m.tile)) return [];
    const next = swaps[m.id];
    if (next === undefined) return [m];
    if (next === "-") return [];
    return [{ ...m, component: next }];
  });
  let extraSeq = 0;
  for (const [key, comp] of Object.entries(swaps)) {
    const roof = key.startsWith("#") ? roofTileOf(key, comp) : undefined;
    if (roof) {
      const id = `ext-${++extraSeq}`;
      mountTiles.push({ id, ...roof.tile });
      for (let i = 0; i < roof.guns; i++)
        mounts.push({
          ...{ id: `${id}-${i}`, component: roof.component, attach: "top" },
          ...{ at: [...roof.tile.at], tile: id },
        });
      continue;
    }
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
  const letters = swaps[LETTERS],
    bare = !!swaps[BARE],
    emblem = (swaps.emblem as EmblemId | undefined) ?? base.markings.emblem,
    number =
      swaps.number?.replaceAll("_", " ") ?? (bare ? "" : base.markings.number),
    name = bare ? "" : base.markings.name;
  return {
    ...{ ...base, theme, volumes, mounts },
    ...(base.mountTiles || mountTiles.length ? { mountTiles } : {}),
    ...(bare ? { skylights: [] } : {}),
    markings: {
      ...{ ...base.markings, name, number, emblem },
      // Boards of the right size, empty until the name is known.
      ...(letters === undefined
        ? {}
        : { name: " ".repeat(Number(letters)), own: true as const }),
    },
    ...(swaps.cockpit ? { cockpit: swaps.cockpit as CockpitStyle } : {}),
  };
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
