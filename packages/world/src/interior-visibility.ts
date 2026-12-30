import { openGaps } from "./surface-damage-tables";
import { headMarkOf, headMatches } from "./construction-instance-head";
import { deckGeometryCache } from "./deck-geometry-cache";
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
  sharedShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  initialLogicStates,
  readLogicState,
  type LogicDeviceState,
} from "@sidereal/sim/ship-logic";
import {
  shipLogicModel,
  type ShipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import {
  AUTO_DOOR_APPROACH_M,
  DOOR_VISIBILITY_OPEN_FRACTION,
  compileDeckVisibilityGraph,
  computeInteriorVisibility,
  roomIdsAtPoint,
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
  readonly blueprintId?: string;
  readonly blueprintSha256?: string;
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
  readonly blueprintId?: string;
  readonly blueprintSha256?: string;
  partsMark?: bigint;
  readonly broken: readonly string[];
  readonly deckIndex: number;
  readonly graph: DeckVisibilityGraph | null;
  readonly logic: ShipLogicModel | null;
  readonly initialLogic: ReadonlyMap<string, LogicDeviceState> | null;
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
  readonly prefabDoorIds: ReadonlySet<string>;
  readonly ownerFullRooms: ReadonlySet<string>;
  readonly ownerFullPortals: ReadonlySet<string>;
}

const MAX_DOOR_SCAN = 512;
const MAX_BODY_SCAN = 512;
/** Edges you look through. The room behind one is visible, the rooms beyond it are not. */
const GLASS_EDGES: ReadonlySet<string> = new Set([
  "wall.glazed",
  "window",
  "canopy",
  "canopy.upright",
]);

const visibilityGraphCache = deckGeometryCache<CompiledDeckVisibilityEntry>(
  (row) => row.documentJson.length + row.idMapJson.length,
);

/** Clear cached visibility graphs (used in tests reusing instance IDs). */
export function clearInteriorVisibilityCache() {
  visibilityGraphCache.clear();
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
    | "id"
    | "revision"
    | "documentJson"
    | "idMapJson"
    | "blueprintId"
    | "blueprintSha256"
  >,
  deck: DeckLike,
  broken: readonly string[] = [],
): CompiledDeckVisibilityEntry {
  const cacheKey =
    `${instance.id}:${instance.revision}:${deck.id}` +
    (broken.length ? JSON.stringify(broken) : "");
  const cached = visibilityGraphCache.get(cacheKey);
  if (cached && headMatches(cached, instance)) {
    return cached;
  }
  const idMapJson = instance.idMapJson ?? "";
  if (
    cached &&
    cached.documentJson === instance.documentJson &&
    cached.idMapJson === idMapJson
  ) {
    cached.partsMark = headMarkOf(instance);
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
            const prefabDoc: ShipPrefabDocumentV1 = sharedShipPrefab(
              parsed.prefab.document,
              String(parsed.prefab.catalog),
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
                // Preserve the original segment, room associations and sight lines until it breaks.
                if (!broken.some((id) => id.startsWith(edge.id + "@"))) {
                  transparentPortals.push({
                    id: edge.id,
                    a: toShip(edge.a),
                    b: toShip(edge.b),
                    kind: "glazed",
                  });
                  continue;
                }
                // A broken metre can carry sight beyond the next room. Its neighbours stay glass.
                const [x, y] = edge.a,
                  dx = edge.b[0] - x,
                  dy = edge.b[1] - y;
                const count =
                  edge.type === "wall.glazed" || edge.type === "window"
                    ? Math.max(1, Math.ceil(Math.hypot(dx, dy)))
                    : 1;
                const point = (i: number) =>
                  toShip([x + (i * dx) / count, y + (i * dy) / count]);
                for (let i = 0; i < count; i++)
                  transparentPortals.push({
                    id: count === 1 ? edge.id : edge.id + "@" + i,
                    a: point(i),
                    b: point(i + 1),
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
    blueprintId: instance.blueprintId,
    blueprintSha256: instance.blueprintSha256,
    partsMark: headMarkOf(instance),
    deckIndex,
    broken,
    graph,
    logic,
    initialLogic: logic ? initialLogicStates(logic.graph) : null,
    roomSourceToInstance,
    doorInstanceToAliases,
    doorSourceToInstance,
    knownPortalIds,
    prefabDoors,
    prefabDoorIds: new Set(prefabDoors.map((d) => d.id)),
    ownerFullRooms: new Set(graph?.rooms.map((r) => r.roomId) ?? []),
    ownerFullPortals: new Set(graph?.portals.map((p) => p.id) ?? []),
  };
  visibilityGraphCache.set(cacheKey, entry);
  return entry;
}

/**
 * Cached compiled `DeckVisibilityGraph` for an instance deck, or `null` when
 * the instance lacks a parseable `ConstructionDocument.layout`.
 */
export function deckVisibilityGraphFor(
  instance: Pick<
    InstanceLike,
    | "id"
    | "revision"
    | "documentJson"
    | "idMapJson"
    | "blueprintId"
    | "blueprintSha256"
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

/** Every id, with its variants, of a door on this deck that is open far enough to see through. */
function openDoorsOf(
  db: Partial<ReadContext["db"]>,
  entry: CompiledDeckVisibilityEntry,
  instance: InstanceLike,
  deck: DeckLike,
  /** The automatic doors this body holds open. */
  bodyId: string,
  own: () => Iterable<string>,
): Set<string> {
  const openDoorIds = new Set<string>();
  for (const id of entry.broken) openDoorIds.add("pane:" + id);
  const explicitDoors = new Set<string>();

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
    const initial = entry.initialLogic!;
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
  const hasAutomatic =
    entry.prefabDoors.length > 0 &&
    (explicitDoors.size === 0 ||
      entry.prefabDoors.some((d) => !explicitDoors.has(d.id)));
  if (hasAutomatic) {
    const hold = (ids: Iterable<string>) => {
      for (const id of ids)
        if (entry.prefabDoorIds.has(id) && !explicitDoors.has(id))
          addIdWithVariants(openDoorIds, id, entry);
    };
    const shared = deckAutoDoorsRow(db, instance, deck);
    if (shared) {
      hold(readIds(shared.openDoorsJson));
    } else {
      hold(own());
      if (db.constructionLocation?.by_instance && db.character?.id) {
        let scanned = 0;
        for (const at of db.constructionLocation.by_instance.filter(
          instance.id,
        )) {
          if (++scanned > MAX_BODY_SCAN) break;
          if (at.deckId !== deck.id || at.characterId === bodyId) continue;
          const row = sightRow(db, at.characterId, instance, deck);
          if (row && row.nearDoorsJson !== "") {
            hold(readIds(row.nearDoorsJson));
            continue;
          }
          const body = db.character.id.find(at.characterId);
          if (body?.shipId === instance.id)
            hold(nearDoors(entry, body.localX, body.localY));
        }
      }
    }
  }
  return openDoorIds;
}

/** Prefab interior doors close enough to slide open for somebody standing here. */
function nearDoors(
  entry: CompiledDeckVisibilityEntry,
  x: number,
  y: number,
): string[] {
  return entry.prefabDoors
    .filter((d) => Math.hypot(x - d.x, y - d.y) < AUTO_DOOR_APPROACH_M)
    .map((d) => d.id);
}

type SightRow = NonNullable<
  ReturnType<ReadContext["db"]["characterSight"]["id"]["find"]>
>;
type DeckAutoDoorsRow = NonNullable<
  ReturnType<ReadContext["db"]["deckAutoDoors"]["id"]["find"]>
>;
const planOf = (instance: InstanceLike) =>
  `${instance.revision}/${instance.blueprintSha256 ?? ""}`;
const OWNER_KEY = "owner";
const openDoorsKey = (ids: ReadonlySet<string>) => [...ids].sort().join("|");
const jsonIds = (ids: Iterable<string>) => JSON.stringify([...ids].sort());
const EMPTY_IDS: ReadonlySet<string> = new Set();
const readIds = (json: string): ReadonlySet<string> =>
  json === "[]" ? EMPTY_IDS : new Set<string>(JSON.parse(json) as string[]);

function deckMembersKey(
  db: Partial<ReadContext["db"]>,
  instanceId: string,
  deckId: string,
): string {
  if (!db.constructionLocation?.by_instance) return "";
  const ids: string[] = [];
  let scanned = 0;
  for (const at of db.constructionLocation.by_instance.filter(instanceId)) {
    if (++scanned > MAX_BODY_SCAN) break;
    if (at.deckId === deckId) ids.push(at.characterId);
  }
  ids.sort();
  return ids.join("|");
}

/** Remembered automatic open doors for one deck, if worked out for this exact instance, plan and deck membership. */
function deckAutoDoorsRow(
  db: Partial<ReadContext["db"]>,
  instance: InstanceLike,
  deck: DeckLike,
): DeckAutoDoorsRow | undefined {
  const row = db.deckAutoDoors?.id.find(deck.id);
  return row?.instanceId === instance.id &&
    row.plan === planOf(instance) &&
    row.membersJson === deckMembersKey(db, instance.id, deck.id)
    ? row
    : undefined;
}

/** What `deck_auto_doors` should say for one deck. Undefined when the deck has no automatic doors. */
export function deckAutoDoorsOf(
  db: Partial<ReadContext["db"]>,
  instance: InstanceLike,
  deck: DeckLike,
): DeckAutoDoorsRow | undefined {
  const entry = compileEntryForDeck(
    instance,
    deck,
    openGaps(db, instance.id, deck.id).map((g) => g.edgeId),
  );
  if (!entry.graph?.rooms.length || !entry.prefabDoors.length) return undefined;
  const members: string[] = [];
  const held = new Set<string>();
  if (db.constructionLocation?.by_instance && db.character?.id) {
    let scanned = 0;
    for (const at of db.constructionLocation.by_instance.filter(instance.id)) {
      if (++scanned > MAX_BODY_SCAN) break;
      if (at.deckId !== deck.id) continue;
      members.push(at.characterId);
      const body = db.character.id.find(at.characterId);
      if (
        body?.shipId === instance.id &&
        Number.isFinite(body.localX) &&
        Number.isFinite(body.localY)
      ) {
        for (const id of nearDoors(entry, body.localX, body.localY))
          held.add(id);
      }
    }
  }
  members.sort();
  return {
    id: deck.id,
    instanceId: instance.id,
    plan: planOf(instance),
    membersJson: members.join("|"),
    openDoorsJson: jsonIds(held),
  };
}

/** What `character_sight` should say about a body. Undefined where rooms mean nothing. */
export function sightOf(
  db: Partial<ReadContext["db"]>,
  body: ActorLike & { readonly owner: unknown },
  instance: InstanceLike,
  deck: DeckLike,
): SightRow | undefined {
  const entry = compileEntryForDeck(
    instance,
    deck,
    openGaps(db, instance.id, deck.id).map((g) => g.edgeId),
  );
  if (!entry.graph?.rooms.length) return undefined;
  const mode: InteriorVisibilityMode = instance.owner.isEqual(body.owner)
    ? "owner_full"
    : "visitor_scoped";
  const sharedAuto = Boolean(
    db.deckAutoDoors &&
    (!entry.prefabDoors.length || deckAutoDoorsRow(db, instance, deck)),
  );
  const near = sharedAuto
    ? undefined
    : nearDoors(entry, body.localX, body.localY);
  const openDoorIds =
    mode === "owner_full"
      ? new Set<string>()
      : openDoorsOf(db, entry, instance, deck, body.id, () => near ?? []);
  const seen = computeInteriorVisibility(entry.graph, {
    observerX: body.localX,
    observerY: body.localY,
    openDoorIds,
    mode,
  });
  // The owner sees everything; that needs no list. Their key matches no set of doors, so the row
  // cannot answer for a visitor when the ship or the character changes hands.
  const listed = mode === "visitor_scoped";
  return {
    id: body.id,
    instanceId: instance.id,
    deckId: deck.id,
    plan: planOf(instance),
    roomsJson: jsonIds(roomIdsAtPoint(entry.graph, body.localX, body.localY)),
    observerJson: jsonIds(seen.observerRoomIds),
    openDoors: listed ? openDoorsKey(openDoorIds) : OWNER_KEY,
    visibleRoomsJson: listed ? jsonIds(seen.visibleRoomIds) : "[]",
    visiblePortalsJson: listed ? jsonIds(seen.visiblePortalIds) : "[]",
    nearDoorsJson: sharedAuto ? "" : jsonIds(near!),
  };
}
/** The remembered row of a body, if it was worked out for this very plan and deck. */
function sightRow(
  db: Partial<ReadContext["db"]>,
  characterId: string,
  instance: InstanceLike,
  deck: DeckLike,
): SightRow | undefined {
  const row = db.characterSight?.id.find(characterId);
  return row?.instanceId === instance.id &&
    row.deckId === deck.id &&
    row.plan === planOf(instance)
    ? row
    : undefined;
}

/** The same answers as `computeInteriorVisibility`, from the row. `exact` reads the position and is
 * asked only about a point that lies in no room. */
function rememberedVisibility(
  graph: DeckVisibilityGraph,
  row: SightRow,
  exact: () => InteriorVisibilityResult,
): InteriorVisibilityResult {
  const visibleRoomIds = readIds(row.visibleRoomsJson),
    visiblePortalIds = readIds(row.visiblePortalsJson);
  let aliases: Set<string> | undefined;
  const portalAliases = () => {
    if (!aliases) {
      aliases = new Set<string>();
      for (const p of graph.portals) {
        if (p.sourceId !== undefined && visiblePortalIds.has(p.id))
          aliases.add(p.sourceId);
      }
    }
    return aliases;
  };
  return {
    mode: "visitor_scoped",
    observerRoomIds: readIds(row.observerJson),
    visibleRoomIds,
    visiblePortalIds,
    isRoomVisible: (roomId) => visibleRoomIds.has(roomId),
    isPortalVisible: (portalId) =>
      visiblePortalIds.has(portalId) || portalAliases().has(portalId),
    isPointVisible(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      const rooms = roomIdsAtPoint(graph, x, y);
      return rooms.length
        ? rooms.some((roomId) => visibleRoomIds.has(roomId))
        : exact().isPointVisible(x, y);
    },
  };
}

/**
 * Resolve authoritative interior visibility for `actor` aboard `instance`/`deck`.
 *
 * - Ship/instance owners (`instance.owner.isEqual(ctx.sender)`) ALWAYS receive
 *   `mode: "owner_full"` with unchanged full-ship visibility.
 * - Non-owner visitors ALWAYS receive `mode: "visitor_scoped"` evaluated against
 *   live `constructionDoor` and `shipLogicState` open doors.
 *
 * The exact position is read only when `character_sight` has no answer for the ship as it is now.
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

  const entry = compileEntryForDeck(
    instance,
    deck,
    openGaps(ctx.db, instance.id, deck.id).map((g) => g.edgeId),
  );
  const { graph } = entry;
  if (!graph) {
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

  const row = sightRow(ctx.db, actor.id, instance, deck);
  if (mode === "owner_full") {
    if (row)
      return {
        mode,
        observerRoomIds: readIds(row.observerJson),
        visibleRoomIds: entry.ownerFullRooms,
        visiblePortalIds: entry.ownerFullPortals,
        isPointVisible: () => true,
        isRoomVisible: () => true,
        isPortalVisible: () => true,
      };
    return computeInteriorVisibility(graph, {
      observerX: actor.localX,
      observerY: actor.localY,
      mode,
    });
  }

  const openDoorIds = openDoorsOf(
    ctx.db,
    entry,
    instance,
    deck,
    actor.id,
    () =>
      row && row.nearDoorsJson !== ""
        ? readIds(row.nearDoorsJson)
        : nearDoors(entry, actor.localX, actor.localY),
  );
  const exact = () =>
    computeInteriorVisibility(graph, {
      observerX: actor.localX,
      observerY: actor.localY,
      openDoorIds,
      mode,
    });
  return row?.openDoors === openDoorsKey(openDoorIds)
    ? rememberedVisibility(graph, row, exact)
    : exact();
}

/** `visibility.isPointVisible` for a body on the same deck. Its position is read only while it
 * stands in no room, or before its row was written. */
export function isBodyVisible(
  ctx: ReadContext,
  visibility: InteriorVisibilityResult,
  body: ActorLike,
  instance: InstanceLike,
  deck: DeckLike,
): boolean {
  if (visibility.mode === "owner_full") return true;
  const row = sightRow(ctx.db, body.id, instance, deck);
  if (row) {
    const rooms = readIds(row.roomsJson);
    if (rooms.size > 0) {
      for (const roomId of rooms)
        if (visibility.isRoomVisible(roomId)) return true;
      return false;
    }
  }
  return visibility.isPointVisible(body.localX, body.localY);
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
  const visit = visitedDeck(ctx);
  if (!visit) return [];
  const vis = visit.visibility();
  return [
    {
      characterId: visit.actor.id,
      instanceId: visit.instance.id,
      deckId: visit.deck.id,
      mode: vis.mode,
      observerRoomIdsJson: JSON.stringify([...vis.observerRoomIds].sort()),
      visibleRoomIdsJson: JSON.stringify([...vis.visibleRoomIds].sort()),
      visiblePortalIdsJson: JSON.stringify([...vis.visiblePortalIds].sort()),
    },
  ];
}
/** The deck the caller stands on and may look at (never in EVA, never without interior read access). */
export function visitedDeck(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender) || !actor.shipId)
    return undefined;
  if (ctx.db.evaBody?.characterId?.find(actor.id)) return undefined;
  const location = ctx.db.constructionLocation?.characterId?.find(actor.id);
  if (!location || location.instanceId !== actor.shipId) return undefined;
  if (
    !ownedGameShipAccess(ctx, actor.shipId, location.deckId).readInterior &&
    !acceptedPassengerAccess(ctx, actor.id).readInterior &&
    !acceptedStationVisitorAccess(ctx, actor.id).readInterior
  ) {
    return undefined;
  }
  const instance = ctx.db.constructionInstance?.id?.find(actor.shipId);
  const deck = ctx.db.constructionDeck?.id?.find(location.deckId);
  if (!instance || !deck || deck.instanceId !== instance.id) return undefined;
  return {
    actor,
    instance,
    deck,
    visibility: () => resolveInteriorVisibility(ctx, actor, instance, deck),
  };
}
