import {
  parseShipPrefabJson,
  readShipPrefab,
  SHIP_PREFAB_LIMITS,
  type ShipPrefabDocumentV1 as Doc,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import {
  readShipDraftFurnishing,
  readShipServicePipe,
  SHIP_DRAFT_OP_LIMITS,
  validateShipDraftFurnishings,
  validateShipServicePipes,
  type ShipDraftExtensions,
  type ShipDraftFurnishing,
} from "@sidereal/sim/ship-draft-ops";

export interface DraftSnapshot {
  doc: Doc;
  extensions?: ShipDraftExtensions;
}
export const DRAFT_SCHEMA = "sidereal.prefab-draft.v1";
export function readExtensions(raw: unknown): ShipDraftExtensions | undefined {
  if (raw === undefined) return;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Invalid draft equipment");
  const { servicePipes, furnishings } = raw as ShipDraftExtensions;
  if (
    servicePipes !== undefined &&
    (!Array.isArray(servicePipes) ||
      servicePipes.length > SHIP_DRAFT_OP_LIMITS.maxServicePipes)
  )
    throw Error("Invalid route list");
  if (
    furnishings !== undefined &&
    (!Array.isArray(furnishings) ||
      furnishings.length > SHIP_DRAFT_OP_LIMITS.maxFurnishings)
  )
    throw Error("Invalid furniture list");
  if (!servicePipes && !furnishings) return;
  return {
    ...(servicePipes && {
      servicePipes: servicePipes.map((p) => readShipServicePipe(p)),
    }),
    ...(furnishings && {
      furnishings: furnishings.map((f) => readShipDraftFurnishing(f)),
    }),
  };
}
export function importDraft(text: string): DraftSnapshot {
  if (text.length > SHIP_PREFAB_LIMITS.bytes * 2)
    throw Error("Draft exceeds size limit");
  const raw = JSON.parse(text);
  if (raw?.schema === DRAFT_SCHEMA)
    return {
      doc: readShipPrefab(raw.doc),
      extensions: readExtensions(raw.extensions),
    };
  // Import only the grammar and placement records. Never trust compiled layout or instance state.
  if (raw?.prefab?.document)
    return {
      doc: readShipPrefab(raw.prefab.document),
      extensions: readExtensions(raw.prefab),
    };
  return { doc: parseShipPrefabJson(text) };
}
export function exportDraft({ doc, extensions }: DraftSnapshot) {
  return (
    JSON.stringify(
      extensions ? { schema: DRAFT_SCHEMA, doc, extensions } : doc,
      null,
      extensions ? undefined : 2,
    ) + "\n"
  );
}

export function updateSnapshot(
  snapshot: DraftSnapshot,
  doc: Doc,
  copyFrom?: number,
): DraftSnapshot {
  if (snapshot.doc === doc) return snapshot;
  const e = snapshot.extensions;
  if (!e) return { doc };
  const decks = new Set(doc.decks.map((d) => d.index));
  if (doc.decks.length === snapshot.doc.decks.length)
    return { ...snapshot, doc };
  const extensions: ShipDraftExtensions = {};
  const destination = doc.decks.find(
    (d) => !snapshot.doc.decks.some((s) => s.index === d.index),
  );
  if (e.furnishings) {
    const items = (extensions.furnishings = e.furnishings.filter((f) =>
      decks.has(f.deckIndex),
    ));
    if (destination)
      for (const f of e.furnishings)
        if (f.deckIndex === copyFrom)
          items.push({
            ...f,
            deckIndex: destination.index,
            placementId: freeKey(
              "prop",
              items.map((i) => i.placementId),
            ),
          });
    if (items.length > SHIP_DRAFT_OP_LIMITS.maxFurnishings)
      throw Error("Copy exceeds the furniture limit");
  }
  if (e.servicePipes) {
    const routes = (extensions.servicePipes = e.servicePipes.filter((p) =>
      decks.has(p.deckIndex),
    ));
    if (destination)
      for (const p of e.servicePipes)
        if (p.deckIndex === copyFrom)
          routes.push({
            ...p,
            deckIndex: destination.index,
            id: freeKey(
              "line",
              routes.map((r) => r.id),
            ),
          });
    if (routes.length > SHIP_DRAFT_OP_LIMITS.maxServicePipes)
      throw Error("Copy exceeds the routing limit");
  }
  return { doc, extensions };
}
export function freeKey(prefix: string, used: readonly string[]) {
  let n = 1;
  while (used.includes(prefix + "-" + n)) n++;
  return prefix + "-" + n;
}

export function putProp(
  draft: DraftSnapshot,
  catalog: PrefabComponentCatalog,
  item: ShipDraftFurnishing,
) {
  const items = draft.extensions?.furnishings ?? [];
  const next = validateShipDraftFurnishings(
    draft.doc,
    [...items.filter((f) => f.placementId !== item.placementId), item],
    catalog,
  );
  return { ...draft.extensions, furnishings: next };
}

export function putRoute(
  draft: DraftSnapshot,
  route: import("@sidereal/sim/ship-draft-ops").ShipServicePipe,
) {
  const routes = draft.extensions?.servicePipes ?? [];
  return {
    ...draft.extensions,
    servicePipes: validateShipServicePipes(draft.doc, [
      ...routes.filter((p) => p.id !== route.id),
      route,
    ]),
  };
}
