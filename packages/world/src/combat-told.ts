/** What others are told of somebody's last shot, throw or reload, and how it is brought to them. */
import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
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

/** Straight from the live row. */
export function liveAction({ db }: Reads, body: Body) {
  const row = db.combatAction.characterId.find(body.id);
  if (!row) return;
  const here = row.shipId === body.shipId;
  // Never the UUID of the item that reloads or spins: the view carries catalogue ids only.
  const {
    reloadItemId: _reloadItemId,
    spinItemId: _spinItemId,
    spinShotMicros: _spinShotMicros,
    reloadStartMicros: _reloadStartMicros,
    reloadFromEnergy: _reloadFromEnergy,
    reloadPaid: _reloadPaid,
    ...visibleRow
  } = row;
  return {
    ...visibleRow,
    shipId: body.shipId,
    // Shots taken aboard another ship are not in this deck's frame.
    shotSequence: here ? row.shotSequence : 0n,
    pointsJson: here ? row.pointsJson : "[]",
    detonateMicros: here ? row.detonateMicros : 0n,
    spinStartMicros: here ? row.spinStartMicros : 0n,
  };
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
        bodies: readonly { body: Body }[];
        /** On a station, where everybody has a finished row (crew-looks.ts). */
        ashore?: boolean;
      }
    | undefined,
) {
  if (!visible) return [];
  return visible.bodies.flatMap(({ body }) => {
    // The caller has their own at once in `ownCombatAction`. Asked before anything of theirs is read:
    // their look and their shots would wake this list otherwise.
    if (visible.ashore && body.id === visible.actor?.id) return [];
    const told =
      ctx.db.crewLook?.characterId.find(body.id)?.shipId === body.shipId;
    const row = told
      ? ctx.db.crewDeed.characterId.find(body.id)
      : liveAction(ctx, body);
    return row ? [row] : [];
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
