/** What others are told of somebody's last shot, throw or reload, and how it is brought to them. */
import {
  t,
  type Infer,
  type InferSchema,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { visitDeckId } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";

type Reads = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
type Body = { id: string; shipId: string };

export const actionFields = {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
  deckId: t.string(),
  definitionId: t.string(),
  mode: t.string(),
  shotSequence: t.u64(),
  shotMicros: t.u64(),
  originX: t.f64(),
  originY: t.f64(),
  pointsJson: t.string(),
  landX: t.f64(),
  landY: t.f64(),
  detonateMicros: t.u64(),
  detonated: t.bool(),
  blastRadiusM: t.f64(),
  reloadSequence: t.u64(),
  reloadUntilMicros: t.u64(),
  stunnedUntilMicros: t.u64(),
  stunSequence: t.u64(),
  spinStartMicros: t.u64(),
};
export const combatActionProjection = t.row("CombatActionStatus", actionFields);

/** Who has just done something. Only a hint for `stepCrewLooks`: a lost one costs a fifth of a second. */
export const hurried = new Set<string>();
/** Others on a station are to see it with the next step. */
export const showSoon = (characterId: string) => void hurried.add(characterId);

/** A reload or stun can outlast a change of deck. No part of the previous shot travels with it. */
function onDeck(
  row: Infer<typeof combatActionProjection>,
  body: Body,
  deckId = row.deckId,
) {
  const aboard = row.shipId === body.shipId;
  const here = aboard && row.deckId === deckId;
  // Name the public fields. Item UUIDs and what the reload cost stay private.
  return {
    characterId: body.id,
    shipId: body.shipId,
    deckId: here ? row.deckId : "",
    definitionId:
      here || (aboard && (row.reloadUntilMicros || row.spinStartMicros))
        ? row.definitionId
        : "",
    mode: here ? row.mode : "",
    shotSequence: here ? row.shotSequence : 0n,
    shotMicros: here ? row.shotMicros : 0n,
    originX: here ? row.originX : 0,
    originY: here ? row.originY : 0,
    pointsJson: here ? row.pointsJson : "[]",
    landX: here ? row.landX : 0,
    landY: here ? row.landY : 0,
    detonateMicros: here ? row.detonateMicros : 0n,
    detonated: here && row.detonated,
    blastRadiusM: here ? row.blastRadiusM : 0,
    reloadSequence: row.reloadSequence,
    reloadUntilMicros: row.reloadUntilMicros,
    stunnedUntilMicros: row.stunnedUntilMicros,
    stunSequence: row.stunSequence,
    spinStartMicros: aboard ? row.spinStartMicros : 0n,
  };
}

/** Straight from the live row. */
export function liveAction({ db }: Reads, body: Body) {
  const row = db.combatAction.characterId.find(body.id);
  if (row) return onDeck(row, body);
}

function forViewer(
  row: Infer<typeof combatActionProjection>,
  cached: boolean,
  body: Body,
  deckId: string,
) {
  // A finished station row can still be from before a lift ride.
  return cached && row.shipId === body.shipId && row.deckId === deckId
    ? row
    : onDeck(row, body, deckId);
}

/** Called only for people in sight of a verified shared room pass. Most
 * have no action at all. Probe sparse action keys before loading outfits
 * and locations. A matching look publishes only the finished action, even
 * in the interval between someone's first shot and the next world step. */
export function roomActionOf({ db }: Reads, body: Body) {
  const cached = db.crewDeed.characterId.find(body.id);
  const live = cached ? undefined : db.combatAction.characterId.find(body.id);
  if (!cached && !live) return;
  const told = db.crewLook.characterId.find(body.id)?.shipId === body.shipId;
  const row = told
    ? cached
    : (live ?? db.combatAction.characterId.find(body.id));
  if (!row) return;
  const visit = db.stationVisit.characterId.find(body.id);
  if (visit?.stationId !== body.shipId) return;
  return forViewer(row, told, body, visitDeckId(visit));
}

/**
 * Latest combat action of every body on the viewer's own current deck, the viewer included (the
 * same relation as `current_interior_crew`): weapon catalogue id and mode, ray end points, a thrown
 * charge's landing and detonation, reload and stun timing. It carries no item UUIDs, energy, damage
 * or target identities, and only actions taken aboard the viewer's ship.
 */
export function visibleCombatActions(
  ctx: Reads,
  visible:
    | {
        actor?: { id: string };
        bodies: readonly { body: Body; location: { deckId: string } }[];
        /** On a station, where everybody has a finished row (crew-looks.ts). */
        ashore?: boolean;
      }
    | undefined,
) {
  if (!visible) return [];
  return visible.bodies.flatMap(({ body, location }) => {
    // The caller has their own at once in `ownCombatAction`. Asked before anything of theirs is read:
    // their look and their shots would wake this list otherwise.
    if (visible.ashore && body.id === visible.actor?.id) return [];
    const told =
      ctx.db.crewLook?.characterId.find(body.id)?.shipId === body.shipId;
    const row = told
      ? ctx.db.crewDeed.characterId.find(body.id)
      : ctx.db.combatAction.characterId.find(body.id);
    if (!row) return [];
    return [forViewer(row, told, body, location.deckId)];
  });
}

/** The same row of the caller alone, with every shot of theirs. */
export function ownCombatAction(
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">,
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    row = actor?.connected && liveAction(ctx, actor);
  return row ? [row] : [];
}
