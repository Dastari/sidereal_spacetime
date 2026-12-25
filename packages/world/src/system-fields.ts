/**
 * Operator step of a release: the asteroid fields that belong to a star system (#1180) go onto its
 * live map. Everything else on that map stays as it is, and so do rocks that are cut already.
 *
 * It says first what would be different (`dryRun`) and changes nothing then. A map that has these
 * fields stays as it is, so the step can be repeated. The map from before is in `systemMapEdit`.
 * A new rock that would stand on a ship or on somebody outside is not there for the first days.
 *
 * `removeSystemField` is the way back: it takes one of these fields off the map again.
 */
import { SenderError } from "spacetimedb/server";
import { MAPPED_FIELDS } from "@sidereal/content/mapped-fields";
import type { AsteroidField } from "@sidereal/content/system-map";
import { estimateFieldStats } from "@sidereal/sim/asteroid-fields";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import { plainSystemMap, systemDifference } from "@sidereal/sim/system-draft";
import { readSystemMap } from "@sidereal/sim/system-map";
import { liveMap } from "./developer-draft-system";
import type { Context } from "./developer-drafts";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { othersIn, putSystemMap } from "./system-map";

const KIND = "apply-system-fields",
  UNDO = "remove-system-field";
const fail = (why: string): never => {
  throw new SenderError(why);
};

interface Step {
  operationId: string;
  /** `key` of `MAPPED_FIELDS`. */
  system: string;
  dryRun: boolean;
  /** Of the map, as the dry run said it. */
  expectedRevision: bigint;
}
export const applySystemFields = (ctx: Context, args: Step) =>
  fieldStep(ctx, args);
export const removeSystemField = (
  ctx: Context,
  args: Step & { fieldId: string },
) => fieldStep(ctx, args, args.fieldId);

function fieldStep(ctx: Context, args: Step, gone?: string) {
  requireShipOperator(ctx);
  const { db } = ctx,
    step = gone === undefined ? KIND : UNDO,
    kind = args.dryRun ? `${step}-dry-run` : step,
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const mapped =
    MAPPED_FIELDS.find(({ key }) => key === args.system) ??
    fail(
      `Unknown system. There is ${MAPPED_FIELDS.map(({ key }) => key).join(", ")}`,
    );
  if (gone !== undefined && !mapped.fields.some(({ id }) => id === gone))
    fail(
      `Unknown field. There is ${mapped.fields.map(({ id }) => id).join(", ")}`,
    );
  const { document: before, revision } = liveMap(ctx, mapped.systemId);
  if (!args.dryRun && revision !== args.expectedRevision)
    fail("The live map was changed since the dry run: do a new dry run");

  let middle = { x: 0, y: 0 };
  if (mapped.station) {
    const host = db.stationPlanHost.stationId.find(mapped.station);
    if (!host || host.systemId !== mapped.systemId)
      return fail(`The station ${mapped.station} is not in this system`);
    middle = { x: Math.round(host.x), y: Math.round(host.y) };
  }
  const fields = mapped.fields.map((f): AsteroidField =>
      mapped.station ? { ...f, x: middle.x + f.x, y: middle.y + f.y } : f,
    ),
    own = new Map(fields.map((f) => [f.id, f]));
  // In their old places on the list, new ones at the end.
  const next =
    gone === undefined
      ? [
          ...before.fields.map((f) => own.get(f.id) ?? f),
          ...fields.filter(({ id }) => !before.fields.some((f) => f.id === id)),
        ]
      : before.fields.filter(({ id }) => id !== gone);
  const after = plainSystemMap(
      readSystemMap(JSON.stringify({ ...before, fields: next })),
    ),
    fingerprint = (list: readonly AsteroidField[]) =>
      list.map((f) => constructionHash(archiveJson(f))).join(),
    changed = fingerprint(before.fields) !== fingerprint(after.fields);
  const now = changed
    ? putSystemMap(
        ctx,
        after,
        `fields:${args.operationId}`,
        undefined,
        args.dryRun,
        true,
      )
    : revision;
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      system: after.name,
      changed,
      fromRevision: String(revision),
      revision: String(now),
      differences: changed ? systemDifference(before, after) : [],
      fields: after.fields
        .filter(({ id }) => own.has(id))
        .map((f) => ({
          ...{ id: f.id, name: f.name, x: f.x, y: f.y },
          rocks: estimateFieldStats(f, after.bodies).estimatedRocks,
        })),
      // Fields of others that still are of the old kind, without anything to mine.
      old: after.fields.filter((f) => !f.procedural).map(({ name }) => name),
      playersThere: othersIn(ctx, after.id).length,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
