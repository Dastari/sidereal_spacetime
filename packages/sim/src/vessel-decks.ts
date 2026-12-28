import {
  DEVELOPER_PROFILE,
  type VesselProfile,
  type VesselCommand,
} from "./vessel-edit";
import { G } from "@sidereal/content/construction-grammar";
import { polygonTiles } from "@sidereal/content/prefabs/builders";
import {
  placeMount,
  placeMountTile,
  SHIP_PREFAB_LIMITS,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1 as Doc,
} from "@sidereal/content/ship-prefab";
/** Grammar ids: lower-case, digits, dot, dash, underscore; unique within a collection. */
export function uniqueDeckId(taken: Iterable<string>, base: string): string {
  const used = new Set(taken);
  const stem =
    base
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[^a-z0-9]+/, "")
      .slice(0, 60) || "item";
  if (!used.has(stem)) return stem;
  for (let i = 2; ; i++) if (!used.has(`${stem}-${i}`)) return `${stem}-${i}`;
}

export const topDeck = (draft: Doc) =>
  Math.max(0, ...draft.decks.map((d) => d.index));
type Rect = Doc["rooms"][number]["rect"];

/** Largest useful clear pad on the roof. A running span per column handles
 * courtyards, negative coordinates and disjoint runs without filling holes. */
function deckhousePad(
  draft: Doc,
  catalog: PrefabComponentCatalog,
): Rect | undefined {
  const roof = topDeck(draft);
  const cells = draft.volumes
    .filter(
      (v) =>
        v.deck === roof &&
        v.kind === "hull" &&
        G.heightClasses[v.height].walkable,
    )
    .flatMap((v) => v.tiles.filter((t) => t.shape === "square" && !t.bow))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const flat = new Set(cells.map(({ x, y }) => `${x},${y}`));
  const blockers: Rect[] = [];
  if (!roof) {
    // Placement helpers need volume geometry only to determine the height.
    for (const tile of draft.mountTiles ?? [])
      blockers.push(placeMountTile(tile, []).rect);
    for (const m of draft.mounts) {
      if (m.attach !== "top") continue;
      const spec = catalog.get(m.component);
      if (!spec) return;
      blockers.push(placeMount(m, spec, [], draft).rect);
    }
    for (const {
      at: [x, y],
      size: [w, h],
    } of draft.skylights)
      blockers.push([x, y, x + w, y + h]);
  }
  const clear = cells.filter(
    ({ x, y }) =>
      !blockers.some(
        ([a, b, c, d]) => x < c && x + 1 > a && y < d && y + 1 > b,
      ),
  );
  // Keep a one-cell shoulder wherever possible. A narrow hull with a
  // crowded roof can still take a flush-sided, fully supported deckhouse.
  for (const inset of [true, false]) {
    let best: Rect | undefined;
    let area = 0;
    const columns = new Map<number, { start: number; end: number }>();
    for (const { x, y } of clear) {
      if (
        inset &&
        (!flat.has(`${x - 1},${y}`) ||
          !flat.has(`${x + 1},${y}`) ||
          !flat.has(`${x},${y - 1}`) ||
          !flat.has(`${x},${y + 1}`))
      )
        continue;
      const last = columns.get(x);
      let bottom = last?.end === y ? last.start : y;
      columns.set(x, { start: bottom, end: y + 1 });
      for (let left = x; ; left--) {
        const column = columns.get(left);
        if (column?.end !== y + 1) break;
        bottom = Math.max(bottom, column.start);
        const width = x + 1 - left,
          height = y + 1 - bottom;
        if (height < 2) break;
        // In a two-cell beam both end columns are entirely chamfered.
        // The seat and console require three full cells along the centreline.
        if (
          width >= (height === 2 ? 5 : 3) &&
          width * height >= area &&
          width * height <= SHIP_PREFAB_LIMITS.tilesPerVolume
        ) {
          area = width * height;
          best = [left, bottom, x + 1, y + 1];
        }
      }
    }
    if (best) return best;
  }
}

/** A separately editable, glazed upper bridge. The flat pad always comes
 * from the current roof, even if the user is editing a lower deck. */
export function addDraftDeck(draft: Doc, catalog: PrefabComponentCatalog): Doc {
  const index = topDeck(draft) + 1;
  if (
    draft.authoredGameplay ||
    index >= 8 ||
    draft.rooms.length >= SHIP_PREFAB_LIMITS.rooms ||
    draft.edges.length >= SHIP_PREFAB_LIMITS.edges ||
    draft.volumes.length >= SHIP_PREFAB_LIMITS.volumes
  )
    return draft;
  const rect = deckhousePad(draft, catalog);
  if (!rect) return draft;
  const [x, y, r, t] = rect;
  const tiles = polygonTiles([
    [x + 1, y],
    [r - 1, y],
    [r, y + 1],
    [r, t - 1],
    [r - 1, t],
    [x + 1, t],
    [x, t - 1],
    [x, y + 1],
  ]);
  if (
    draft.volumes.reduce((n, v) => n + v.tiles.length, tiles.length) >
    SHIP_PREFAB_LIMITS.tiles
  )
    return draft;
  const next = {
    ...draft,
    decks: [...draft.decks, { index, name: `Deck ${index + 1} Bridge` }],
  };
  return mergeDeck(next, index, {
    doc: {
      ...draft,
      volumes: [
        {
          id: "deckhouse",
          deck: index,
          kind: "hull",
          height: "deck",
          faceStyle: "windows",
          logo: false,
          spine: false,
          tiles,
        },
      ],
      rooms: [
        { id: "bridge", label: "BRIDGE", type: "bridge", deck: index, rect },
      ],
      edges: [
        {
          id: "windscreen",
          type: "canopy.upright",
          deck: index,
          a: [r - 1, y],
          b: [r - 1, t],
        },
      ],
    },
  }).doc;
}

/** Room stamps generate walkable floors. Copy the interior layout along with the
 * hull, leaving equipment, external hatches and services on the main deck. */
export function copyDraftDeck(draft: Doc, from: number): Doc {
  const index = topDeck(draft) + 1;
  if (
    draft.authoredGameplay ||
    index >= 8 ||
    !draft.decks.some((d) => d.index === from)
  )
    return draft;
  const outlines = draft.volumes.filter(
    (v) =>
      v.deck === from &&
      v.kind === "hull" &&
      G.heightClasses[v.height].walkable,
  );
  if (!outlines.length)
    outlines.push({
      id: "hull",
      deck: from,
      kind: "hull",
      height: "deck",
      tiles: [],
    });
  const count = (rows: Doc["volumes"]) =>
    rows.reduce((n, v) => n + v.tiles.length, 0);
  // Hand-placed chairs stay with the main deck. A copied bridge needs
  // the standard control socket so its isolated plan can be previewed.
  const rooms = draft.rooms
    .filter((r) => r.deck === from)
    .map((r) => {
      if (!G.roomTypes[r.type].control || !r.placedOnly) return r;
      const { placedOnly: _, ...room } = r;
      return room;
    });
  const edges = draft.edges.filter(
    (e) => e.deck === from && !G.edgeTypes[e.type].exterior,
  );
  if (
    draft.rooms.length + rooms.length > SHIP_PREFAB_LIMITS.rooms ||
    draft.edges.length + edges.length > SHIP_PREFAB_LIMITS.edges ||
    draft.volumes.length + outlines.length > SHIP_PREFAB_LIMITS.volumes ||
    count(draft.volumes) + count(outlines) > SHIP_PREFAB_LIMITS.tiles
  )
    return draft;
  const next = {
    ...draft,
    decks: [...draft.decks, { index, name: `Deck ${index + 1}` }],
  };
  return mergeDeck(next, index, {
    doc: {
      ...draft,
      rooms,
      edges,
      volumes: outlines.map((v) => ({ ...v, spine: false, logo: false })),
    },
  }).doc;
}

export function removeTopDeck(draft: Doc): Doc {
  const index = topDeck(draft);
  if (!index || draft.authoredGameplay) return draft;
  const keep = (v: { deck: number }) => v.deck !== index;
  return {
    ...draft,
    decks: draft.decks.filter((d) => d.index !== index),
    volumes: draft.volumes.filter(keep),
    rooms: draft.rooms.filter(keep),
    edges: draft.edges.filter(keep),
  };
}

/** The plan, snap tests and renderer consume one local deck. Never persist this projection. */
export function projectDeck(draft: Doc, index: number): Doc {
  if (draft.decks.length === 1 && index === 0) return draft;
  const local = <T extends { deck: number }>(rows: T[]) =>
    rows
      .filter((r) => r.deck === index)
      .map((r) => (index ? { ...r, deck: 0 } : r));
  const slice = {
    ...draft,
    decks: [
      {
        index: 0,
        name: draft.decks.find((d) => d.index === index)?.name ?? "Main deck",
      },
    ],
    volumes: local(draft.volumes),
    rooms: local(draft.rooms),
    edges: local(draft.edges),
  };
  if (index) {
    slice.mounts = [];
    slice.skylights = [];
    delete slice.mountTiles;
    delete slice.logic;
    delete slice.fixtures;
    delete slice.serviceLines;
    delete slice.wakeBeside;
  }
  return slice;
}

/** Write a local command back to its deck. IDs are unique across the whole collection,
 * even when two decks have generated the same default name or mirrored pair. */
export function mergeDeck<
  T extends { doc: Doc; select?: { kind: string; id?: string } },
>(draft: Doc, index: number, result: T): T {
  if (draft.decks.length === 1 && index === 0) return result;
  let select = result.select;
  function rejoin<T extends { id: string; deck: number }>(
    all: T[],
    rows: T[],
    kind: "volume" | "room" | "edge",
  ) {
    const otherIds = new Set(
      all.filter((row) => row.deck !== index).map((row) => row.id),
    );
    const taken = new Set([...otherIds, ...rows.map((row) => row.id)]);
    const updated = rows.map((row) => {
      let id = row.id;
      if (otherIds.has(id)) {
        id = uniqueDeckId(taken, `${row.id}-d${index + 1}`);
        taken.add(id);
        if (select?.kind === kind && select.id === row.id)
          select = { ...select, id };
      }
      return row.deck === index && row.id === id
        ? row
        : { ...row, deck: index, id };
    });
    let i = 0;
    // Preserve interleaving when importing a draft whose rows aren't sorted by deck.
    const joined = all.flatMap((row) =>
      row.deck !== index ? [row] : i < updated.length ? [updated[i++]] : [],
    );
    return [...joined, ...updated.slice(i)];
  }
  const next = result.doc;
  const doc = {
    ...(index === 0 ? next : draft),
    decks: draft.decks,
    volumes: rejoin(draft.volumes, next.volumes, "volume"),
    rooms: rejoin(draft.rooms, next.rooms, "room"),
    edges: rejoin(draft.edges, next.edges, "edge"),
  };
  return { ...result, doc, select };
}

/** Only the server can restore a removed deck, from its own step history. */
export type VesselDeckCommand =
  | { do: "deck-add" }
  | { do: "deck-copy"; from: number }
  | { do: "deck-remove"; index: number }
  | { do: "deck-edit"; index: number; commands: readonly VesselCommand[] };

export const UPPER_DECK_PROFILE: VesselProfile = {
  ...DEVELOPER_PROFILE,
  unbuilt: true,
  kinds: [],
};
