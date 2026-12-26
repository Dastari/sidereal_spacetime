/**
 * Maps of star systems in developer mode (#876): drafts of them, and how one becomes the live map.
 * What a map may be is decided by `system-draft.ts` and `system-map.ts` in the rules, for everybody.
 */
import { SenderError } from "spacetimedb/server";
import { type SystemMapDocument } from "@sidereal/content/system-map";
import { readSystemMap } from "@sidereal/sim/system-map";
import {
  editSystemMap,
  plainSystemMap,
  readSystemCommands,
  systemDifference,
  systemStepWords,
} from "@sidereal/sim/system-draft";
import type { DraftDesign } from "@sidereal/sim/developer-draft";
import type { Context, DraftBook } from "./developer-drafts";
import { archivedRows, type SchemaTables } from "./developer-rows";
import { archiveRow } from "./ship-operator";
import {
  liveSystemMap,
  othersIn,
  putSystemMap,
  type MapBodyArchiveHooks,
} from "./system-map";

const fail = (why: string): never => {
  throw new SenderError(why);
};
const counted = (n: number, one: string, more = one + "s") =>
  n === 1 ? `1 ${one}` : `${n} ${more}`;
/** The live map of a system without the marks of older editors, and its revision. */
export function liveMap(ctx: Context, id: string) {
  if (!ctx.db.worldSystem.id.find(id))
    fail("This star system is not in the world");
  const { documentJson, revision } = liveSystemMap(ctx, id);
  return {
    document: plainSystemMap(JSON.parse(documentJson) as SystemMapDocument),
    revision,
  };
}
const sourceOf = (id: string, revision: bigint) => `${id}@${revision}`;

export const SYSTEM_DRAFTS: DraftBook<SystemMapDocument> = {
  // The rules ran before it was kept.
  parse: (json) => JSON.parse(json) as SystemMapDocument,
  write: (document) => JSON.stringify(document),
  start(ctx, from) {
    if ("design" in from) {
      const { document, revision } = liveMap(ctx, from.design);
      return { document, source: sourceOf(document.id, revision) };
    }
    const document = plainSystemMap(
      readSystemMap(JSON.stringify(from.document) ?? "null"),
    );
    return { document, source: "" };
  },
  edit(_ctx, before, given, again) {
    const commands = readSystemCommands(given),
      { document, undo } = editSystemMap(before, commands, again);
    return {
      ...{ document, commands, undo },
      words: systemStepWords(before, document),
    };
  },
  designs: (ctx) =>
    [...ctx.db.worldSystem.iter()].map(({ id }): DraftDesign => {
      const { document: d } = liveMap(ctx, id);
      return {
        ...{ id, name: d.name, plan: false },
        detail: [
          counted(d.bodies.filter((b) => b.kind !== "star").length, "world"),
          counted(d.fields.length, "asteroid field"),
          counted(d.zones?.length ?? 0, "zone"),
        ].join(" · "),
        gates: (d.gates ?? []).map((g) => ({ id: g.id, name: g.name })),
      };
    }),
  problems: () => [],
};

interface Work {
  readonly ctx: Context;
  readonly schema: SchemaTables;
  readonly operationId: string;
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
}
const LINES_MOST = 40;
function put(
  w: Work,
  next: SystemMapDocument,
  live = liveMap(w.ctx, next.id),
  back: Pick<
    MapBodyArchiveHooks,
    "restoreBody" | "restoreGate" | "restoreGatePart" | "gateLinks" | "stoodAt"
  > = {},
) {
  const lines = systemDifference(live.document, next);
  if (!lines.length) fail("The live map is like this already");
  w.basis.push(next.id, String(live.revision), JSON.stringify(live.document));
  w.lines.push(...lines.slice(0, LINES_MOST));
  if (lines.length > LINES_MOST)
    w.lines.push(`And ${lines.length - LINES_MOST} more changes`);
  const here = othersIn(w.ctx, next.id);
  w.basis.push(here);
  if (here.length)
    w.warnings.push(
      `${counted(here.length, "player is", "players are")} in this system now and will see it at once: ${here.slice(0, 5).join(", ")}${here.length > 5 ? ` and ${here.length - 5} more` : ""}`,
    );
  const archived = { next: 0 },
    keep = (table: string, row: object, action: "deleted" | "updated") =>
      archiveRow(w.ctx.db, w.operationId, archived, table, action, row);
  return putSystemMap(w.ctx, next, `developer:${w.operationId}`, {
    onDeleteBody(body, motion) {
      keep("systemBody", body, "deleted");
      keep("bodyWorldMotion", motion, "deleted");
    },
    onGate: (row, gone) =>
      keep("transitGateStructure", row, gone ? "deleted" : "updated"),
    onGatePart: (row) => keep("stationPlanHost", row, "deleted"),
    say: (line) => w.lines.push(line),
    ...back,
  });
}
/** A draft becomes the live map. */
export function goLive(w: Work, draftId: string, revision: number) {
  const { db } = w.ctx,
    draft = db.developerDraft.id.find(draftId);
  if (!draft || draft.kind !== "system" || draft.droppedMicros)
    return fail("That draft is not there any more");
  if (draft.revision !== BigInt(revision))
    fail("Somebody else has changed this draft. Look at it again");
  const next = SYSTEM_DRAFTS.parse(draft.documentJson) as SystemMapDocument,
    live = liveMap(w.ctx, next.id);
  if (draft.source !== sourceOf(next.id, live.revision))
    w.warnings.push(
      "The live map was changed after this draft began. What is in the draft wins, so those changes are lost",
    );
  const now = put(w, next, live);
  // The draft goes on from here.
  db.developerDraft.id.update({
    ...draft,
    source: sourceOf(next.id, now),
  });
  return next.id;
}
/** The map as it was before a change of this tool. */
export function mapBefore(w: Work, operationId: string) {
  const edit =
      w.ctx.db.systemMapEdit.id.find(`developer:${operationId}`) ??
      fail("The map from before is not kept any more"),
    before = plainSystemMap(JSON.parse(edit.beforeJson) as SystemMapDocument),
    live = liveMap(w.ctx, before.id);
  if (live.revision !== edit.revision)
    w.warnings.push(
      "The live map was changed again after that edit. Undoing it puts the whole map back to how it was before",
    );
  const kept = archivedRows(w.ctx, w.schema, operationId),
    bodies = new Map(
      kept
        .filter(({ table }) => table === "systemBody")
        .map(({ row }) => [String(row.id), row]),
    ),
    motions = new Map(
      kept
        .filter(({ table }) => table === "bodyWorldMotion")
        .map(({ row }) => [String(row.bodyId), row]),
    );
  const restoreBody: MapBodyArchiveHooks["restoreBody"] = (id) => {
    const body = bodies.get(id),
      motion = motions.get(id);
    if (!body || !motion) return undefined;
    return {
      body: {
        authoredKey: String(body.authoredKey),
        name: String(body.name ?? ""),
        massKg: Number(body.massKg),
        charted: Boolean(body.charted),
      },
      motion: {
        vx: Number(motion.vx),
        vy: Number(motion.vy),
        heading: Number(motion.heading),
        omega: Number(motion.omega),
        serverTick: BigInt(motion.serverTick as bigint),
      },
    };
  };
  const rowOf = <T>(table: string, key: string, id: string) =>
      kept.find((k) => k.table === table && k.row[key] === id)?.row as
        T | undefined,
    changed = archivedRows(w.ctx, w.schema, operationId, "updated");
  put(w, before, live, {
    restoreBody,
    restoreGate: (id) => rowOf("transitGateStructure", "gateId", id),
    restoreGatePart: (id) => rowOf("stationPlanHost", "stationId", id),
    stoodAt: new Map(
      [...kept, ...changed]
        .filter(({ table }) => table === "transitGateStructure")
        .map(({ row }) => [
          String(row.gateId),
          { x: Number(row.x), y: Number(row.y) },
        ]),
    ),
    // Gates of other systems that were let go have their partner back.
    gateLinks: new Map(
      [...kept, ...changed]
        .filter(({ table }) => table === "transitGateStructure")
        .map(({ row }) => [String(row.gateId), String(row.destinationGateId)]),
    ),
  });
  return edit.systemId;
}
