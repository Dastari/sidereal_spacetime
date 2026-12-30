/**
 * Which star systems and jump lanes a character knows (#3145), for the chart that opens when the map is
 * zoomed out.
 *
 * - A lane is known when the character knows a gate at one of its ends: a gate of a system where they have
 *   been and that this account may know (`gateKnownTo`), or a hidden gate that somebody told them about.
 * - A system is known when they have been there, or when a known lane ends there.
 *
 * A chain ends at the first system where they have not been: which gates stand there is news. Whatever is
 * not known is left out, and nothing here says that something was left out.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { gateLook } from "@sidereal/content/jump-gates";
import type { ChartedBody } from "@sidereal/content/star-chart";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import { systemCenter } from "@sidereal/content/system-map";
import { gateJumpSeconds, gateParts } from "@sidereal/sim/jump-gate";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { liveSystemMap, systemMapMark } from "./system-map";
import { gateKnownTo, lookOf } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Gate = NonNullable<
  ReturnType<Context["db"]["transitGateStructure"]["gateId"]["find"]>
>;

// ------------------------------------------------------------------- visits

const visitKey = (characterId: string, systemId: string) =>
  JSON.stringify([characterId, systemId]);
/** World step, once a second: where these people are now, they have been. */
export function noteVisits(
  { db, timestamp }: Pick<Context, "db" | "timestamp">,
  people: Iterable<{ readonly id: string }>,
) {
  const visit = (characterId: string, systemId: string) => {
    const key = visitKey(characterId, systemId);
    if (db.systemVisit.key.find(key)) return;
    db.systemVisit.insert({
      ...{ key, characterId, systemId },
      firstMicros: timestamp.microsSinceUnixEpoch,
    });
  };
  for (const { id } of people) {
    const systemId = db.worldAdmission.characterId.find(id)?.systemId;
    if (!systemId || db.systemVisit.key.find(visitKey(id, systemId))) continue;
    // Somebody from before this was kept: their own map still says where they flew.
    let first = true;
    for (const _ of db.systemVisit.by_character.filter(id)) {
      first = false;
      break;
    }
    if (first)
      for (const chunk of db.explorationChunk.by_character.filter(id))
        visit(id, chunk.systemId);
    visit(id, systemId);
  }
}

// -------------------------------------------------------------------- facts

interface SystemFacts {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly radiusM: number;
  readonly law: string;
  readonly star: string;
  readonly bodiesJson: string;
}
/** What the chart says about a system. A map is long and the world row changes with every step, so it is
 * read once for each mark of the map. */
const factsOf = new Map<
  string,
  { mark: bigint; facts: SystemFacts | undefined }
>();
function readFacts(ctx: ReadContext, id: string): SystemFacts | undefined {
  if (!ctx.db.worldSystem.id.find(id)) return undefined;
  const doc = JSON.parse(
      liveSystemMap(ctx, id).documentJson,
    ) as SystemMapDocument,
    { x, y } = systemCenter(doc),
    star =
      doc.bodies.find((b) => b.id === doc.primaryStarId) ??
      doc.bodies.find((b) => b.kind === "star");
  return {
    ...{ name: doc.name.replace(/\s+system$/i, ""), x, y },
    ...{ radiusM: doc.radius, law: doc.law ?? "wild" },
    star: star?.appearance ?? "",
    bodiesJson: JSON.stringify(
      doc.bodies.map((b): ChartedBody => ({
        ...{ id: b.id, name: b.name, kind: b.kind, x: b.x, y: b.y },
        ...{ height: b.height, radius: b.radius },
        appearance: b.appearance ?? "",
        parentId: b.parentId ?? null,
      })),
    ),
  };
}
function systemFacts(ctx: ReadContext, id: string) {
  const mark = systemMapMark(ctx.db, id);
  if (mark === undefined) return readFacts(ctx, id);
  const kept = factsOf.get(id);
  if (kept?.mark === mark) return kept.facts;
  const facts = readFacts(ctx, id);
  // Only systems that somebody knows are asked for, and a world has at most 32.
  if (factsOf.size >= 64) factsOf.clear();
  factsOf.set(id, { mark, facts });
  return facts;
}

// ---------------------------------------------------------------- the chart

/** Told about, or found: this holds without having been in its system. */
const toldAbout = (db: ReadContext["db"], gate: Gate) => {
  const look = lookOf(gate);
  return (
    !!look &&
    gateParts(gate.gateId, look, gate).some(
      ({ stationId }) =>
        db.stationPlanHost.stationId.find(stationId)?.stage === "found",
    )
  );
};
interface Lane {
  readonly near: Gate;
  readonly far: Gate | undefined;
}
/** The systems and lanes of the caller's character. Without one there is nothing. */
export function knownStars(ctx: ReadContext) {
  const { db, sender } = ctx,
    systems = new Map<string, boolean>(),
    lanes = new Map<string, Lane>(),
    characterId = activeCharacterIdFor(db, sender),
    admission = characterId
      ? db.worldAdmission.characterId.find(characterId)
      : undefined;
  if (!characterId || !admission?.owner.isEqual(sender))
    return { systems, lanes };
  systems.set(admission.systemId, true);
  for (const { systemId } of db.systemVisit.by_character.filter(characterId))
    systems.set(systemId, true);
  const knows = (gate: Gate) => gateKnownTo(db, gate, lookOf(gate), sender);
  // A system that is found on the way comes to the end of the map and is looked at as well.
  for (const [systemId, visited] of systems)
    for (const near of db.transitGateStructure.by_system.filter(systemId)) {
      const { destinationSystemId: to, destinationGateId } = near;
      if (!to || to === systemId || near.lifecycle !== "active") continue;
      if (!knows(near) || !(visited || toldAbout(db, near))) continue;
      const other = destinationGateId
          ? db.transitGateStructure.gateId.find(destinationGateId)
          : undefined,
        far = other && knows(other) ? other : undefined,
        id = far ? [near.gateId, far.gateId].sort().join("|") : near.gateId;
      if (!lanes.has(id)) lanes.set(id, { near, far });
      if (!systems.has(to)) systems.set(to, false);
    }
  return { systems, lanes };
}

export function ownStarSystems(ctx: ReadContext) {
  return [...knownStars(ctx).systems].flatMap(([id, visited]) => {
    const facts = systemFacts(ctx, id);
    return facts
      ? [
          {
            ...{ id, ...facts, visited },
            bodiesJson: visited ? facts.bodiesJson : "[]",
          },
        ]
      : [];
  });
}
export function ownStarLanes(ctx: ReadContext) {
  return [...knownStars(ctx).lanes].map(([id, { near, far }]) => {
    const look = lookOf(near) ?? gateLook("halves")!;
    return {
      id,
      fromSystemId: near.systemId,
      toSystemId: near.destinationSystemId,
      fromGateId: near.gateId,
      toGateId: far?.gateId ?? "",
      look: (JSON.parse(near.specJson) as { look?: string }).look ?? "",
      seconds:
        Math.round(
          gateJumpSeconds(look, near, {
            x: near.destinationX,
            y: near.destinationY,
          }) * 10,
        ) / 10,
      open: near.powered && !near.faultCode,
    };
  });
}
