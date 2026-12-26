/** Release 54. Adding ore and admitting new work are separate operator actions.
 * The catalogue ships first. A deployment alone must not touch a field or open a tier. */
import { SenderError } from "spacetimedb/server";
import { economySettings } from "@sidereal/content/economy-factors";
import { DARK_FIELD, PLASMA_FIELD } from "@sidereal/content/mapped-fields";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { technologyLimit } from "@sidereal/content/technology";
import { readSystemMap } from "@sidereal/sim/system-map";
import { plainSystemMap } from "@sidereal/sim/system-draft";
import type { Context } from "./developer-drafts";
import { liveMap } from "./developer-draft-system";
import { changeEconomy, readEconomy } from "./developer-economy";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { putSystemMap } from "./system-map";
import { setUpShelves, tradingStations } from "./station-economy";

const hazards = [DARK_FIELD, PLASMA_FIELD];
const isTitanium = (m: { materialId: string }) =>
  m.materialId === "titanium-ore";
const fail = (message: string): never => {
  throw new SenderError(message);
};

export function gradeRollout(
  ctx: Context,
  args: {
    operationId: string;
    action: string;
    expectedRevision: bigint;
    expectedTechnology: number;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    { operationId, action } = args;
  const request = archiveJson(args),
    kind = "material-grades";
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  readEconomy(db);
  const { document: map, revision } = liveMap(ctx, HOME_SYSTEM),
    level = technologyLimit();
  if (args.expectedRevision !== revision || args.expectedTechnology !== level)
    fail("Map or technology changed. Plan again");
  let next = revision;
  if (action === "close" || action === "open") {
    if (action === "open") {
      for (const field of hazards) {
        const found = map.fields
          .find((f) => f.id === field.id)
          ?.materials?.find(isTitanium);
        if (
          !found ||
          !found.chancePct ||
          !found.richness.small ||
          !found.richness.medium ||
          !found.richness.large
        )
          fail(
            "Verify titanium in both hazard fields before opening technology",
          );
      }
    }
    const target = action === "open" ? 5 : 1;
    if (level === target) return;
    const cap = economySettings.get("setting:workshop:technology")!;
    changeEconomy(
      { ctx, operationId, trial: false, lines: [], warnings: [], basis: [] },
      [{ of: { good: cap.id }, field: "price", to: cap.factor(target) }],
    );
    if (technologyLimit() !== target) fail("Technology did not change");
    if (action === "open")
      for (const { stationId, planId } of tradingStations(ctx))
        setUpShelves(ctx, stationId, planId);
  } else {
    if (action !== "apply" && action !== "undo") fail("Unknown rollout action");
    if (level !== 1) fail("Close technology before changing the fields");
    let count = 0;
    const fields = map.fields.map((field) => {
      const source = hazards.find((f) => f.id === field.id);
      if (!source) return field;
      if (!field.procedural || !field.materials?.length)
        return fail("Place both hazard fields first");
      count++;
      const ore =
        source.materials?.find(isTitanium) ??
        fail("Titanium is not in this catalogue");
      const materials = field.materials;
      if (action === "apply") {
        if (materials.some(isTitanium))
          return fail("Titanium already present. Verify both fields");
        return { ...field, materials: [...materials, ore] };
      }
      if (!materials.some(isTitanium))
        return fail("Titanium is already absent");
      return { ...field, materials: materials.filter((m) => !isTitanium(m)) };
    });
    if (count !== hazards.length) fail("Place both hazard fields first");
    if (
      action === "undo" &&
      ![...db.systemMapEdit.by_system.filter(HOME_SYSTEM)].some(
        (e) => e.revision === revision && e.id.startsWith("grade-apply:"),
      )
    )
      fail(
        "Map has changed since titanium was added. Inspect its history before undo",
      );
    const after = plainSystemMap(
      readSystemMap(JSON.stringify({ ...map, fields })),
    );
    // The normal map checks refuse an occupied rock. Never deplete it to make room.
    next = putSystemMap(ctx, after, "grade-" + action + ":" + operationId);
  }
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      action,
      fromRevision: String(revision),
      revision: String(next),
      before: level,
      technology: technologyLimit(),
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
