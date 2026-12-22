import { activeCharacterFor } from "./active-character";
/**
 * Server-authoritative interior room/portal visibility scoping (issue #291).
 *
 * Wraps the pure `@sidereal/sim/interior-visibility` engine with a bounded
 * per-`(instanceId, revision, deckId)` graph cache, live `constructionDoor` +
 * `shipLogicState` open-door state resolution, and the additive public view
 * `own_interior_visibility`.
 *
 * Ownership contract:
 * - Ship/instance owners (`instance.owner.isEqual(ctx.sender)`) ALWAYS receive
 *   `mode: "owner_full"`, preserving 100% unchanged whole-ship visibility.
 * - Visiting players (accepted ship passengers & hosted station visitors)
 *   receive `mode: "visitor_scoped"`, strictly withholding hidden rooms behind
 *   closed doors and opaque partitions.
 */
import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
import type { ConstructionDocument } from "@sidereal/content/construction";
import {
  readShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { initialLogicStates, readLogicState } from "@sidereal/sim/ship-logic";
import {
  shipLogicModel,
  type ShipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import {
  AUTO_DOOR_APPROACH_M,
  DOOR_VISIBILITY_OPEN_FRACTION,
  compileDeckVisibilityGraph,
  computeInteriorVisibility,
  type DeckVisibilityGraph,
  type InteriorVisibilityMode,
  type InteriorVisibilityResult,
  type VisibilityPortalSegment,
} from "@sidereal/sim/interior-visibility";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

interface InstanceLike {
  readonly id: string;
  readonly owner: { isEqual(other: unknown): boolean };
  readonly revision: bigint;
  readonly documentJson: string;
  readonly idMapJson?: string;
}

interface DeckLike {
  readonly id: string;
  readonly instanceId?: string;
  readonly sourceDeckId?: string;
}

interface ActorLike {
  readonly id: string;
  readonly localX: number;
  readonly localY: number;
}

interface CompiledDeckVisibilityEntry {
  readonly documentJson: string;
  readonly idMapJson: string;
  readonly deckIndex: number;
  readonly graph: DeckVisibilityGraph | null;
  readonly logic: ShipLogicModel | null;
  readonly roomSourceToInstance: ReadonlyMap<string, string>;
  readonly doorInstanceToAliases: ReadonlyMap<string, readonly string[]>;
  readonly doorSourceToInstance: ReadonlyMap<string, string>;
  readonly knownPortalIds: ReadonlySet<string>;
  /** Prefab interior doors, which slide open for anybody near unless a server row owns them. */
  readonly prefabDoors: readonly {
    readonly id: string;
    readonly x: number;
    readonly y: number;
  }[];
}

const MAX_CACHE_ENTRIES = 128;
const MAX_DOOR_SCAN = 512;
const MAX_BODY_SCAN = 512;
/** Edges you look through. The room behind one is visible, the rooms beyond it are not. */
const GLASS_EDGES: ReadonlySet<string> = new Set([
  "wall.glazed",
  "window",
  "canopy",
  "canopy.upright",
]);

const visibilityGraphCache = new Map<string, CompiledDeckVisibilityEntry>();

/** Clear cached visibility graphs (used in tests reusing instance IDs). */
export function clearInteriorVisibilityCache() {
  visibilityGraphCache.clear();
}

function lruGet(key: string): CompiledDeckVisibilityEntry | undefined {
  const hit = visibilityGraphCache.get(key);
  if (!hit) return undefined;
  visibilityGraphCache.delete(key);
  visibilityGraphCache.set(key, hit);
  return hit;
}

function lruSet(key: string, entry: CompiledDeckVisibilityEntry) {
  if (visibilityGraphCache.has(key)) visibilityGraphCache.delete(key);
  while (visibilityGraphCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = visibilityGraphCache.keys().next().value;
    if (oldest === undefined) break;
    visibilityGraphCache.delete(oldest);
  }
  visibilityGraphCache.set(key, entry);
}

interface ParsedIdMappings {
  readonly openings: readonly { sourceId: string; instanceId: string }[];
  readonly rooms: readonly { sourceId: string; instanceId: string }[];
}

function parseIdMapJson(idMapJson: string): ParsedIdMappings {
  if (!idMapJson || idMapJson.trim() === "" || idMapJson === "{}") {
    return { openings: [], rooms: [] };
  }
  try {
    const parsed = JSON.parse(idMapJson) as {
      openings?: readonly { sourceId?: unknown; instanceId?: unknown }[];
      rooms?: readonly { sourceId?: unknown; instanceId?: unknown }[];
    };
    const openings = Array.isArray(parsed?.openings)
      ? parsed.openings
          .filter(
            (e): e is { sourceId: string; instanceId: string } =>
              typeof e?.sourceId === "string" &&
              typeof e?.instanceId === "string",
          )
          .map((e) => ({ sourceId: e.sourceId, instanceId: e.instanceId }))
      : [];
    const rooms = Array.isArray(parsed?.rooms)
      ? parsed.rooms
          .filter(
            (e): e is { sourceId: string; instanceId: string } =>
              typeof e?.sourceId === "string" &&
              typeof e?.instanceId === "string",
          )
          .map((e) => ({ sourceId: e.sourceId, instanceId: e.instanceId }))
      : [];
    return { openings, rooms };
  } catch {
    return { openings: [], rooms: [] };
  }
}

function compileEntryForDeck(
  instance: Pick<
    InstanceLike,
    "id" | "revision" | "documentJson" | "idMapJson"
  >,
  deck: DeckLike,
): CompiledDeckVisibilityEntry {
  const idMapJson = instance.idMapJson ?? "";
  const cacheKey = `${instance.id}:${instance.revision}:${deck.id}`;
  const cached = lruGet(cacheKey);
  if (
    cached &&
    cached.documentJson === instance.documentJson &&
    cached.idMapJson === idMapJson
  ) {
    return cached;
  }

  const roomSourceToInstance = new Map<string, string>();
  const doorInstanceToAliases = new Map<string, string[]>();
  const doorSourceToInstance = new Map<string, string>();
  const knownPortalIds = new Set<string>();

  const addDoorAlias = (key: string, alias: string) => {
    if (!alias || alias === key) return;
    const list = doorInstanceToAliases.get(key) ?? [];
    if (!list.includes(alias)) list.push(alias);
    doorInstanceToAliases.set(key, list);
  };

  let graph: DeckVisibilityGraph | null = null;
  let logic: ShipLogicModel | null = null;
  let deckIndex = 0;
  let prefabDoors: CompiledDeckVisibilityEntry["prefabDoors"] = [];

  if (instance.documentJson && instance.documentJson.trim() !== "") {
    try {
      const parsed = JSON.parse(
        instance.documentJson,
      ) as ConstructionDocument & {
        prefab?: { document?: unknown; catalog?: unknown };
      };
      const layout = parsed?.layout;
      if (layout && Array.isArray(layout.decks)) {
        const layoutDeck =
          layout.decks.find((d) => d.id === deck.id) ??
          (deck.sourceDeckId
            ? layout.decks.find((d) => d.id === deck.sourceDeckId)
            : undefined);
        const resolvedDeckId = layoutDeck?.id ?? deck.id;
        deckIndex = layoutDeck?.order ?? 0;

        const mappings = parseIdMapJson(idMapJson);
        for (const r of mappings.rooms) {
          roomSourceToInstance.set(r.sourceId, r.instanceId);
          if (r.sourceId.startsWith("room-")) {
            roomSourceToInstance.set(
              r.sourceId.slice("room-".length),
              r.instanceId,
            );
          }
        }
        for (const room of layout.rooms ?? []) {
          if (room.deckId !== resolvedDeckId) continue;
          if (room.id.startsWith("room-")) {
            const bare = room.id.slice("room-".length);
            if (!roomSourceToInstance.has(bare))
              roomSourceToInstance.set(bare, room.id);
          }
        }

        const doorIdMap: Record<string, string> = {};
        for (const o of mappings.openings) {
          doorSourceToInstance.set(o.sourceId, o.instanceId);
          addDoorAlias(o.instanceId, o.sourceId);
          addDoorAlias(o.sourceId, o.instanceId);
          if (o.sourceId.startsWith("opening-")) {
            const bare = o.sourceId.slice("opening-".length);
            doorIdMap[o.instanceId] = bare;
            doorSourceToInstance.set(bare, o.instanceId);
            addDoorAlias(o.instanceId, bare);
            addDoorAlias(bare, o.instanceId);
          } else {
            doorIdMap[o.instanceId] = o.sourceId;
          }
        }

        const transparentPortals: VisibilityPortalSegment[] = [];
        // A force field is light across an open doorway: it never hides the next room.
        const fieldDoors = new Set<string>();
        let prefabBound = false;
        if (
          parsed.prefab &&
          typeof parsed.prefab === "object" &&
          parsed.prefab.document
        ) {
          try {
            const prefabDoc: ShipPrefabDocumentV1 = readShipPrefab(
              parsed.prefab.document,
            );
            if (typeof parsed.prefab.catalog === "string") {
              try {
                logic = shipLogicModel(
                  prefabDoc,
                  prefabComponentCatalogFor(parsed.prefab.catalog),
                );
              } catch {
                logic = null;
              }
            }
            const toShip = prefabToShipMetres(prefabDoc);
            for (const edge of prefabDoc.edges ?? []) {
              const edgeDeck = (edge as { deck?: number }).deck ?? 0;
              if (edgeDeck !== deckIndex) continue;
              if (GLASS_EDGES.has(edge.type)) {
                transparentPortals.push({
                  id: edge.id,
                  a: toShip(edge.a),
                  b: toShip(edge.b),
                  kind: "glazed",
                });
              } else if (edge.type.startsWith("door.")) {
                const openingKey = `opening-${edge.id}`;
                const mappedInstance =
                  doorSourceToInstance.get(openingKey) ?? openingKey;
                if (!doorIdMap[mappedInstance]) {
                  doorIdMap[mappedInstance] = edge.id;
                }
                addDoorAlias(mappedInstance, edge.id);
                addDoorAlias(edge.id, mappedInstance);
                if (edge.type === "door.forcefield") fieldDoors.add(edge.id);
              }
            }
            prefabBound = true;
          } catch {
            // Unreadable prefab binding falls back cleanly to nominal layout partitions/openings.
          }
        }

        graph = compileDeckVisibilityGraph(layout, resolvedDeckId, {
          transparentPortals,
          doorIdMap,
        });
        if (fieldDoors.size)
          graph = {
            ...graph,
            portals: graph.portals.map((portal) =>
              portal.sourceId !== undefined && fieldDoors.has(portal.sourceId)
                ? { ...portal, opaqueWhenClosed: false }
                : portal,
            ),
          };
        if (prefabBound)
          prefabDoors = graph.portals
            .filter((p) => p.kind === "door" && p.opaqueWhenClosed)
            .map((p) => ({
              id: p.id,
              x: (p.a[0] + p.b[0]) / 2,
              y: (p.a[1] + p.b[1]) / 2,
            }));

        for (const portal of graph.portals) {
          knownPortalIds.add(portal.id);
          if (portal.sourceId) {
            knownPortalIds.add(portal.sourceId);
            addDoorAlias(portal.id, portal.sourceId);
            addDoorAlias(portal.sourceId, portal.id);
          }
        }
      }
    } catch {
      graph = null;
    }
  }

  const entry: CompiledDeckVisibilityEntry = {
    documentJson: instance.documentJson,
    idMapJson,
    deckIndex,
    graph,
    logic,
    roomSourceToInstance,
    doorInstanceToAliases,
    doorSourceToInstance,
    knownPortalIds,
    prefabDoors,
  };
  lruSet(cacheKey, entry);
  return entry;
}

/**
 * Cached compiled `DeckVisibilityGraph` for an instance deck, or `null` when
 * the instance lacks a parseable `ConstructionDocument.layout`.
 */
export function deckVisibilityGraphFor(
  instance: Pick<
    InstanceLike,
    "id" | "revision" | "documentJson" | "idMapJson"
  >,
  deck: DeckLike,
): DeckVisibilityGraph | null {
  return compileEntryForDeck(instance, deck).graph;
}

function addIdWithVariants(
  target: Set<string>,
  id: string,
  entry: CompiledDeckVisibilityEntry,
) {
  if (!id) return;
  target.add(id);
  if (id.startsWith("opening-")) {
    target.add(id.slice("opening-".length));
  } else {
    target.add(`opening-${id}`);
  }
  const aliases = entry.doorInstanceToAliases.get(id);
  if (aliases) {
    for (const alias of aliases) target.add(alias);
  }
  const inst = entry.doorSourceToInstance.get(id);
  if (inst) target.add(inst);
}

/**
 * Resolve authoritative interior visibility for `actor` aboard `instance`/`deck`.
 *
 * - Ship/instance owners (`instance.owner.isEqual(ctx.sender)`) ALWAYS receive
 *   `mode: "owner_full"` with unchanged full-ship visibility.
 * - Non-owner visitors ALWAYS receive `mode: "visitor_scoped"` evaluated against
 *   live `constructionDoor` and `shipLogicState` open doors.
 */
export function resolveInteriorVisibility(
  ctx: ReadContext,
  actor: ActorLike,
  instance: InstanceLike,
  deck: DeckLike,
): InteriorVisibilityResult {
  const mode: InteriorVisibilityMode = instance.owner.isEqual(ctx.sender)
    ? "owner_full"
    : "visitor_scoped";

  const entry = compileEntryForDeck(instance, deck);
  if (!entry.graph) {
    return {
      mode,
      observerRoomIds: new Set(),
      visibleRoomIds: new Set(),
      visiblePortalIds: new Set(),
      isPointVisible: () => true,
      isRoomVisible: () => true,
      isPortalVisible: () => true,
    };
  }

  if (mode === "owner_full") {
    return computeInteriorVisibility(entry.graph, {
      observerX: actor.localX,
      observerY: actor.localY,
      mode: "owner_full",
    });
  }

  const openDoorIds = new Set<string>();
  const explicitDoors = new Set<string>();
  const db = ctx.db as Partial<ReadContext["db"]>;

  if (db.constructionDoor?.by_instance) {
    let scanned = 0;
    for (const door of db.constructionDoor.by_instance.filter(instance.id)) {
      if (++scanned > MAX_DOOR_SCAN) break;
      if (door.deckId !== deck.id) continue;
      addIdWithVariants(explicitDoors, door.id, entry);
      if (door.fraction > DOOR_VISIBILITY_OPEN_FRACTION) {
        addIdWithVariants(openDoorIds, door.id, entry);
      }
    }
  }

  // Prefab ship-logic interior doors (e.g. Wren's airlock inner door `d-hold`) feed
  // visibility when not explicitly overridden by a `constructionDoor` row.
  if (entry.deckIndex === 0 && entry.logic && db.shipLogicState?.key) {
    const initial = initialLogicStates(entry.logic.graph);
    for (const door of entry.logic.doors) {
      if (door.exterior) continue;
      const overridden =
        explicitDoors.has(door.doorId) ||
        (door.openingId !== null && explicitDoors.has(door.openingId));
      if (overridden) continue;
      addIdWithVariants(explicitDoors, door.doorId, entry);
      const row = db.shipLogicState.key.find(`${instance.id}/${door.deviceId}`);
      const stored =
        row && row.instanceRevision === instance.revision
          ? readLogicState("door", row.stateJson)
          : undefined;
      const state = stored ?? initial.get(door.deviceId);
      if (state?.kind === "door" && state.open) {
        addIdWithVariants(openDoorIds, door.doorId, entry);
        if (door.openingId)
          addIdWithVariants(openDoorIds, door.openingId, entry);
      }
    }
  }

  // Every other prefab door has no state of its own. Its leaves slide open for whoever stands
  // near, so the same bodies open the view. Rows are read only when such a door exists.
  const automatic = entry.prefabDoors.filter((d) => !explicitDoors.has(d.id));
  if (automatic.length) {
    const near = (x: number, y: number) => {
      for (const door of automatic)
        if (Math.hypot(x - door.x, y - door.y) < AUTO_DOOR_APPROACH_M)
          addIdWithVariants(openDoorIds, door.id, entry);
    };
    near(actor.localX, actor.localY);
    if (db.constructionLocation?.by_instance && db.character?.id) {
      let scanned = 0;
      for (const at of db.constructionLocation.by_instance.filter(
        instance.id,
      )) {
        if (++scanned > MAX_BODY_SCAN) break;
        if (at.deckId !== deck.id || at.characterId === actor.id) continue;
        const body = db.character.id.find(at.characterId);
        if (body?.shipId === instance.id) near(body.localX, body.localY);
      }
    }
  }

  return computeInteriorVisibility(entry.graph, {
    observerX: actor.localX,
    observerY: actor.localY,
    openDoorIds,
    mode: "visitor_scoped",
  });
}

/** Check whether a room/compartment identifier (instance ID, `room-*`, or bare prefab room ID) is visible. */
export function isRoomNameVisible(
  visibility: InteriorVisibilityResult,
  instance: Pick<
    InstanceLike,
    "id" | "revision" | "documentJson" | "idMapJson"
  >,
  deck: DeckLike,
  roomName: string,
): boolean {
  if (visibility.mode === "owner_full") return true;
  if (!roomName) return false;
  if (visibility.isRoomVisible(roomName)) return true;
  if (visibility.isRoomVisible(`room-${roomName}`)) return true;
  const entry = compileEntryForDeck(instance, deck);
  if (!entry.graph || entry.graph.rooms.length === 0) return true;
  const mapped =
    entry.roomSourceToInstance.get(roomName) ??
    entry.roomSourceToInstance.get(`room-${roomName}`);
  if (mapped && visibility.isRoomVisible(mapped)) return true;
  return false;
}

/** Check whether a `constructionDoor` row on `instance`/`deck` is visible to the observer. */
export function isDoorVisible(
  visibility: InteriorVisibilityResult,
  instance: Pick<
    InstanceLike,
    "id" | "revision" | "documentJson" | "idMapJson"
  >,
  deck: DeckLike,
  door: { readonly id: string; readonly x?: number; readonly y?: number },
): boolean {
  if (visibility.mode === "owner_full") return true;
  if (visibility.isPortalVisible(door.id)) return true;
  const entry = compileEntryForDeck(instance, deck);
  if (!entry.graph) return true;
  const candidates = new Set<string>();
  addIdWithVariants(candidates, door.id, entry);
  for (const id of candidates) {
    if (visibility.isPortalVisible(id)) return true;
  }
  // If this door matches a known portal in the deck graph, it is strictly hidden.
  for (const id of candidates) {
    if (entry.knownPortalIds.has(id)) return false;
  }
  // Unmapped fallback door (not corresponding to any layout opening): check point visibility.
  if (
    door.x !== undefined &&
    door.y !== undefined &&
    Number.isFinite(door.x) &&
    Number.isFinite(door.y)
  ) {
    return visibility.isPointVisible(door.x, door.y);
  }
  return false;
}

export const interiorVisibilityProjection = t.row("InteriorVisibilityStatus", {
  characterId: t.string().primaryKey(),
  instanceId: t.string(),
  deckId: t.string(),
  mode: t.string(),
  observerRoomIdsJson: t.string(),
  visibleRoomIdsJson: t.string(),
  visiblePortalIdsJson: t.string(),
});

/**
 * Additive public filtered view (`own_interior_visibility`): reports the caller's
 * current authoritative interior visibility mode (`"owner_full"` vs `"visitor_scoped"`),
 * observer room IDs, visible room IDs, and visible portal IDs while aboard a valid
 * deck interior (never in EVA, never without interior read access).
 */
export function ownInteriorVisibility(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender) || !actor.shipId)
    return [];
  if (ctx.db.evaBody?.characterId?.find(actor.id)) return [];
  const location = ctx.db.constructionLocation?.characterId?.find(actor.id);
  if (!location || location.instanceId !== actor.shipId) return [];
  if (
    !ownedGameShipAccess(ctx, actor.shipId, location.deckId).readInterior &&
    !acceptedPassengerAccess(ctx, actor.id).readInterior &&
    !acceptedStationVisitorAccess(ctx, actor.id).readInterior
  ) {
    return [];
  }
  const instance = ctx.db.constructionInstance?.id?.find(actor.shipId);
  const deck = ctx.db.constructionDeck?.id?.find(location.deckId);
  if (!instance || !deck || deck.instanceId !== instance.id) return [];

  const vis = resolveInteriorVisibility(ctx, actor, instance, deck);
  return [
    {
      characterId: actor.id,
      instanceId: instance.id,
      deckId: deck.id,
      mode: vis.mode,
      observerRoomIdsJson: JSON.stringify([...vis.observerRoomIds].sort()),
      visibleRoomIdsJson: JSON.stringify([...vis.visibleRoomIds].sort()),
      visiblePortalIdsJson: JSON.stringify([...vis.visiblePortalIds].sort()),
    },
  ];
}
