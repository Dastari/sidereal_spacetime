/**
 * Crouching and going over obstacles (#714, #715). The client only says what it wants: crouched
 * or not, or "over there". Whether something can be gone over and where the body lands is decided
 * here by `findVault` on the same deck collision that walking uses. The body is put on its landing
 * place at once and the row says how it got there, so nothing is written on the way.
 */
import {
  SenderError,
  t,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { BODY_HEIGHT_M, crouchedWalk } from "@sidereal/sim/body";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { findVault } from "@sidereal/sim/cover";
import { vaultPlace, vaultSeconds, type Vault } from "@sidereal/sim/vault";
import { stairLoadOf, type StairLoad } from "@sidereal/sim/station-ways";
import { fitsStationStairs } from "./station-visit";
import { bracedUntil } from "./ability-state";
import { requireFreeArms, walkLoaded } from "./crew-carry";
import { activeCharacterFor } from "./active-character";
import { visibleBodiesToDraw } from "./construction-passenger-views";
import type { crewStance } from "./crew-stance-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Row = Infer<typeof crewStance.rowType>;
/** Part of the database: some callers and tests describe only the tables they use. */
type StanceDb = Partial<
  Pick<Context["db"], "crewStance" | "abilityCue" | "crewCarry" | "combatAim">
>;

/** What a step asks instead of walking: the landing place, or nothing. */
export type StepOver = (
  frame: DeckCollisionFrame,
  from: readonly [number, number],
) => readonly [number, number] | undefined;

const NO_VAULT = {
  vaultMicros: 0n,
  fromX: 0,
  fromY: 0,
  toX: 0,
  toY: 0,
  nearM: 0,
  farM: 0,
  heightM: 0,
  highNearM: 0,
  highFarM: 0,
  quick: false,
};
/** The server is a little behind the player who pressed the key, metres. */
const BEHIND_M = 0.25;
/** A row that says nothing any more is kept this long after a vault, for who draws it. */
const KEEP_MICROS = 2_000_000n;

const stanceOf = (db: StanceDb, characterId: string) =>
  db.crewStance?.characterId.find(characterId);
/** When the body stands on the other side. */
const landsAt = (row: Row) =>
  row.vaultMicros
    ? row.vaultMicros + BigInt(Math.round(vaultSeconds(row) * 1e6))
    : 0n;
export const isVaulting = (db: StanceDb, characterId: string, now: bigint) => {
  const row = stanceOf(db, characterId);
  return !!row && now < landsAt(row);
};

/**
 * The walk that is left of `micros` up to `now`: none on the way over an obstacle or while braced,
 * slower while crouched or with a load in the arms.
 */
export function walkInStance<
  T extends { dx: number; dy: number; sprint: boolean },
>(
  db: StanceDb,
  characterId: string,
  command: T,
  micros: bigint,
  now: bigint,
): { command: T & { stairLoad?: StairLoad }; micros: bigint } {
  // Carry the clearance with the paid walk. A late input can take many
  // sweeps, none of which needs a second lookup of the same load or stance.
  command = walkLoaded(db, characterId, command);
  const carryingCrate =
    db.crewCarry?.characterId.find(characterId)?.kind === "crate";
  // A braced body stands still.
  if (bracedUntil(db, characterId, now)) return { command, micros: 0n };
  const row = stanceOf(db, characterId);
  const load = stairLoadOf({
    carryingCrate,
    crouched: !!row?.crouched,
    aiming:
      !!row?.crouched && !!db.combatAim?.characterId.find(characterId)?.active,
  });
  let out: T & { stairLoad?: StairLoad } =
    load === "standing" ? command : { ...command, stairLoad: load };
  if (!row) return { command: out, micros };
  const since = now - landsAt(row);
  if (row.crouched) out = crouchedWalk(out);
  return {
    command: out,
    micros: since < 0n ? 0n : since < micros ? since : micros,
  };
}

/** Where a shot meets this body now, and how high it is. */
export function bodyInStance(
  db: StanceDb & Partial<Pick<Context["db"], "combatAim" | "couchSeat">>,
  body: { id: string; localX: number; localY: number },
  now: bigint,
): { x: number; y: number; topM: number; crouched: boolean } {
  const row = stanceOf(db, body.id),
    { localX: x, localY: y } = body;
  if (row && now < landsAt(row)) {
    const at = vaultPlace(row, Number(now - row.vaultMicros) / 1e6);
    return { ...at, topM: BODY_HEIGHT_M.standing, crouched: false };
  }
  // Aiming over the cover stands up for as long as it lasts.
  const crouched =
    !!row?.crouched &&
    !db.combatAim?.characterId.find(body.id)?.active &&
    !db.couchSeat?.characterId.find(body.id);
  return {
    x,
    y,
    topM: BODY_HEIGHT_M[crouched ? "crouched" : "standing"],
    crouched,
  };
}

function write(ctx: Context, row: Row, old: Row | null | undefined) {
  if (old) ctx.db.crewStance.characterId.update(row);
  else ctx.db.crewStance.insert(row);
}
/** Keep a character crouched when standing has no headroom (e.g. respawn or lost stance under stairs). */
export function keepCrouched(ctx: Context, characterId: string) {
  if (!ctx.db.crewStance) return;
  const actor = ctx.db.character.id.find(characterId);
  if (!actor) return;
  const old = stanceOf(ctx.db, characterId);
  if (old?.crouched && old.shipId === actor.shipId) return;
  write(
    ctx,
    {
      ...NO_VAULT,
      ...old,
      characterId,
      shipId: actor.shipId,
      crouched: true,
    },
    old,
  );
}
export function setCrouch(ctx: Context, args: { crouched: boolean }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Enter the lab first");
  const old = stanceOf(ctx.db, actor.id),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if ((old?.crouched ?? false) === args.crouched) return;
  if (!args.crouched && !fitsStationStairs(ctx, actor.id, "standing"))
    throw new SenderError("Move clear of the steps to stand up");
  if (!args.crouched && old && now > landsAt(old) + KEEP_MICROS)
    return void ctx.db.crewStance.characterId.delete(actor.id);
  write(
    ctx,
    {
      ...NO_VAULT,
      ...old,
      characterId: actor.id,
      shipId: actor.shipId,
      crouched: args.crouched,
    },
    old,
  );
}
/** Takes away the row of somebody who stands and walks on, or went to another place. Called
 * with a new command. */
export function tidyStance(
  ctx: Context,
  actor: { id: string; shipId: string },
) {
  const row = stanceOf(ctx.db, actor.id);
  if (
    row &&
    (row.shipId !== actor.shipId ||
      (!row.crouched &&
        ctx.timestamp.microsSinceUnixEpoch > landsAt(row) + KEEP_MICROS))
  )
    ctx.db.crewStance.characterId.delete(actor.id);
}

/**
 * Over what stands before the caller. `step` is one step of the ordinary walk with the landing
 * place in place of the walked one, so that every rule about who may stand where still holds.
 */
export function vault(
  ctx: Context,
  args: { bearing: number; sprint: boolean },
  step: (characterId: string, over: StepOver) => void,
  people: (characterId: string) => { x: number; y: number }[],
) {
  if (!Number.isFinite(args.bearing) || Math.abs(args.bearing) > 7)
    throw new SenderError("Invalid input");
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Enter the lab first");
  const now = ctx.timestamp.microsSinceUnixEpoch,
    old = stanceOf(ctx.db, actor.id);
  if (old && now < landsAt(old)) return;
  if (bracedUntil(ctx.db, actor.id, now))
    throw new SenderError("Not while you are braced");
  requireFreeArms(ctx.db, actor.id, false);
  let made: Vault | undefined;
  step(actor.id, (frame, [x, y]) => {
    made = findVault(
      frame,
      { x, y },
      args.bearing,
      args.sprint,
      people(actor.id),
      BEHIND_M,
    );
    return made && [made.toX, made.toY];
  });
  const after = ctx.db.character.id.find(actor.id);
  if (!made || after?.localX !== made.toX || after.localY !== made.toY)
    throw new SenderError("No way over here");
  write(
    ctx,
    {
      characterId: actor.id,
      shipId: actor.shipId,
      crouched: false,
      vaultMicros: now,
      ...made,
    },
    old,
  );
}

export const crewStanceProjection = t.row("CrewStanceReading", {
  characterId: t.string().primaryKey(),
  crouched: t.bool(),
  vaultMicros: t.u64(),
  fromX: t.f64(),
  fromY: t.f64(),
  toX: t.f64(),
  toY: t.f64(),
  nearM: t.f64(),
  farM: t.f64(),
  heightM: t.f64(),
  highNearM: t.f64(),
  highFarM: t.f64(),
  quick: t.bool(),
});
/** The caller's own row and those of the bodies the caller sees. Reads nobody's position while
 * nobody else there has a row. */
export function visibleCrewStance(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const own = ctx.db.crewStance.characterId.find(actor.id),
    others = [...ctx.db.crewStance.by_ship.filter(actor.shipId)].some(
      (row) => row.characterId !== actor.id,
    );
  const rows = own ? [own] : [];
  if (others)
    for (const { body } of visibleBodiesToDraw(ctx)?.bodies ?? []) {
      const row =
        body.id !== actor.id && ctx.db.crewStance.characterId.find(body.id);
      if (row) rows.push(row);
    }
  return rows.map(({ shipId: _, ...row }) => row);
}
