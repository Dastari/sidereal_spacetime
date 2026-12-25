/**
 * The definitions as developer mode reads them (#876). Procedures, so nobody else pays for them;
 * each asks for the grant of the kind. Changes go through the reducers of `content-definitions`.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  DEFINITION_KINDS,
  DEFINITION_LIMITS,
  definitionKey,
  isDefinitionKind,
  type DefinitionKind,
} from "@sidereal/sim/content-definitions";
import type {
  DefinitionDetail,
  DefinitionKindRow,
  DefinitionRow,
} from "@sidereal/sim/developer-definitions";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import {
  heldCapabilities,
  requireDefinitionGrant,
  shippedDefinition,
  shippedDefinitions,
} from "./content-definitions";
import { itemDefinitions } from "./item-definitions";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import { DRAFT_SCENES } from "@sidereal/content/stories/scene-drafts";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Authored rules that run when no published definition overrides them (#879). */
function authoredRules(
  kind: DefinitionKind,
): readonly { readonly definitionId: string; readonly payload: object }[] {
  if (kind === "dialogue")
    return Object.entries(DIALOGUES).map(([definitionId, payload]) => ({
      definitionId,
      payload,
    }));
  if (kind === "quest")
    return Object.entries(QUESTS).map(([definitionId, payload]) => ({
      definitionId,
      payload,
    }));
  if (kind === "behaviour")
    return Object.entries(REACTIONS).map(([definitionId, payload]) => ({
      definitionId,
      payload,
    }));
  return [];
}
function authoredRule(kind: DefinitionKind, id: string): object | undefined {
  if (kind === "dialogue")
    return Object.hasOwn(DIALOGUES, id) ? DIALOGUES[id] : undefined;
  if (kind === "quest")
    return Object.hasOwn(QUESTS, id) ? QUESTS[id] : undefined;
  if (kind === "behaviour")
    return Object.hasOwn(REACTIONS, id) ? REACTIONS[id] : undefined;
  return undefined;
}
/** Unpublished example drafts visible only to authorised editors; never live until published. */
function draftExamples(
  kind: DefinitionKind,
): readonly { readonly definitionId: string; readonly payload: object }[] {
  if (kind === "scene")
    return Object.entries(DRAFT_SCENES).map(([definitionId, payload]) => ({
      definitionId,
      payload,
    }));
  return [];
}

/** The kinds that the account may read, and what else it may do with them. */
export function developerDefinitionKinds(ctx: Context): string {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  return JSON.stringify(
    DEFINITION_KINDS.flatMap((kind): DefinitionKindRow[] => {
      const held = heldCapabilities(ctx, kind, now);
      if (!held.length) return [];
      const heads = [...ctx.db.contentDefinitionHead.by_kind.filter(kind)],
        headIds = new Set(heads.map((h) => h.definitionId)),
        examples = draftExamples(kind),
        ids = new Set([
          ...heads.map((h) => h.definitionId),
          ...shippedDefinitions(kind).map((d) => d.definitionId),
          ...authoredRules(kind).map((d) => d.definitionId),
          ...examples.map((d) => d.definitionId),
        ]);
      return [
        {
          kind,
          may: [...new Set(["definition.read" as const, ...held])],
          count: ids.size,
          drafts:
            heads.filter((h) => h.draftJson).length +
            examples.filter((d) => !headIds.has(d.definitionId)).length,
        },
      ];
    }),
  );
}
function readable(ctx: Context, kind: string): DefinitionKind {
  if (!isDefinitionKind(kind)) throw new SenderError("Unknown definition kind");
  requireDefinitionGrant(ctx, kind, "definition.read");
  return kind;
}
/** Every definition of a kind: what is published, and the draft. */
export function developerDefinitions(
  ctx: Context,
  args: { kind: string },
): string {
  const kind = readable(ctx, args.kind),
    heads = [...ctx.db.contentDefinitionHead.by_kind.filter(kind)],
    known = new Set(heads.map((h) => h.definitionId));
  const rows = heads.map((h): DefinitionRow => {
    const latest = Number(h.latestRevision),
      row = ctx.db.contentDefinition.definitionRef.find(
        `${h.definitionKey}@${h.currentRevision || h.latestRevision}`,
      );
    const shipped = latest
        ? undefined
        : shippedDefinition(kind, h.definitionId),
      authored =
        !row && !shipped ? authoredRule(kind, h.definitionId) : undefined;
    return {
      id: h.definitionId,
      revision: String(h.revision),
      latest: latest || (shipped ? 1 : 0),
      current: Number(h.currentRevision) || (shipped ? 1 : 0),
      published:
        row?.payloadJson ??
        (shipped && stableStringify(shipped)) ??
        (authored && stableStringify(authored)),
      ...(h.draftJson
        ? {
            draft: h.draftJson,
            draftSha256: h.draftSha256,
            draftFrom: Number(h.draftBaseRevision),
          }
        : {}),
    };
  });
  for (const { definitionId, payload } of shippedDefinitions(kind))
    if (!known.has(definitionId))
      rows.push({
        ...{ id: definitionId, revision: "0", latest: 1, current: 1 },
        published: stableStringify(payload),
      });
  for (const { definitionId, payload } of authoredRules(kind))
    if (!known.has(definitionId))
      rows.push({
        ...{ id: definitionId, revision: "0", latest: 0, current: 0 },
        published: stableStringify(payload),
      });
  for (const { definitionId, payload } of draftExamples(kind))
    if (!known.has(definitionId))
      rows.push({
        id: definitionId,
        revision: "0",
        latest: 0,
        current: 0,
        draft: stableStringify(payload),
      });
  return JSON.stringify(rows.sort((a, b) => (a.id < b.id ? -1 : 1)));
}
/** The earlier revisions of one definition, and how many things in the world follow each. */
export function developerDefinition(
  ctx: Context,
  args: { kind: string; id: string },
): string {
  const kind = readable(ctx, args.kind),
    { db } = ctx;
  const past = [
    ...db.contentDefinition.by_key.filter(definitionKey(kind, args.id)),
  ]
    .sort((a, b) => Number(b.revision - a.revision))
    .map((r) => ({
      revision: Number(r.revision),
      retired: r.status !== "published",
      by: r.source.startsWith("seed:")
        ? "The game"
        : ([...db.character.by_owner.filter(r.publishedBy)][0]?.name ?? ""),
      micros: String(r.publishedMicros),
      payload: r.payloadJson,
    }));
  const shipped = !past.length && shippedDefinition(kind, args.id);
  if (shipped)
    past.push({
      ...{ revision: 1, retired: false, by: "The game", micros: "0" },
      payload: stableStringify(shipped),
    });
  const authored = authoredRule(kind, args.id);
  if (authored)
    past.push({
      ...{ revision: 0, retired: false, by: "The game", micros: "0" },
      payload: stableStringify(authored),
    });
  if (
    !past.length &&
    !db.contentDefinitionHead.definitionKey.find(definitionKey(kind, args.id))
  )
    throw new SenderError("There is no such definition");
  let uses: Record<string, number> | undefined;
  if (kind === "item" || kind === "weapon") {
    const defs = itemDefinitions(ctx);
    let seen = 0;
    uses = {};
    for (const item of db.inventoryItem.iter()) {
      if (++seen > DEFINITION_LIMITS.usageScanRows)
        throw new SenderError("There are too many things to count");
      if (item.definitionId !== args.id) continue;
      const pin = defs.pin(item),
        revision = kind === "item" ? pin.itemRevision : pin.weaponRevision;
      if (revision) uses[String(revision)] = (uses[String(revision)] ?? 0) + 1;
    }
  }
  return JSON.stringify({ past, uses } satisfies DefinitionDetail);
}
