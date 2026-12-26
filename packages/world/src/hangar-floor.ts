/**
 * What lies on the floor of a ship's own hangar (landing pads). It belongs to that hangar and to nobody
 * else's: its deck has the ship in its name. When the ship leaves, it is kept under the name of the
 * ship's owner, where nobody can go, and it lies there again when a ship of theirs comes down next.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  readGroundPlacement,
  writeGroundPlacement,
} from "@sidereal/sim/ground-placement";
import {
  stationDeckElevation,
  stationDeckId,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import type { BerthClaim } from "./station-berths";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Claim = Pick<
  BerthClaim,
  "shipId" | "stationId" | "berthId" | "characterId"
>;
/** Nothing comes to lie nearer to the wall than this (m). */
const WALL_M = 1.5;

const hangars = (plan: StationPlan) =>
  plan.berths.flatMap(({ id, hangar }) => {
    const room = plan.rooms.find((r) => r.id === hangar);
    return room ? [{ ...room, berthId: id }] : [];
  });
const ownerOf = ({ db }: Context, claim: Claim) =>
  db.gameShipAccess?.shipId.find(claim.shipId)?.characterId ||
  claim.characterId;

function carry(
  ctx: Context,
  plan: StationPlan,
  stationId: string,
  /** Whose hangar it is in, and whose it will be in. */
  from: string,
  to: string,
  /** Under this pad. Where it is, when left out. */
  berthId?: string,
) {
  const { db } = ctx,
    rooms = hangars(plan),
    goal = rooms.find((r) => r.berthId === berthId),
    place = (deckId: string, x: number, y: number) => {
      const room = rooms.find(
        (r) =>
          deckId === stationDeckId(stationId, r.deck, from) &&
          x >= r.rect[0] &&
          x <= r.rect[2] &&
          y >= r.rect[1] &&
          y <= r.rect[3],
      );
      if (!room) return;
      const next = goal ?? room,
        // As far from the middle as before, and inside the walls.
        along = (i: 0 | 1, v: number) => {
          const middle = (r: typeof room) => (r.rect[i] + r.rect[i + 2]!) / 2;
          return Math.max(
            next.rect[i] + WALL_M,
            Math.min(
              next.rect[i + 2]! - WALL_M,
              v - middle(room) + middle(next),
            ),
          );
        };
      return {
        deck: next.deck,
        deckId: stationDeckId(stationId, next.deck, to),
        ...(next === room ? { x, y } : { x: along(0, x), y: along(1, y) }),
      };
    };
  if (!from || !to || from === to || !rooms.length) return;
  for (const container of [
    ...(db.inventoryContainer?.by_ship.filter(stationId) ?? []),
  ]) {
    const binding = db.storageBinding.containerId.find(container.id),
      old = binding && readGroundPlacement(binding.placementId),
      at =
        old?.version === 2
          ? place(old.deckId, container.localX, container.localY)
          : undefined;
    if (!binding || old?.version !== 2 || !at) continue;
    db.storageBinding.id.update({
      ...binding,
      placementId: writeGroundPlacement({
        ...old,
        deckId: at.deckId,
        elevationM: stationDeckElevation(plan, at.deck),
      }),
    });
    db.inventoryContainer.id.update({
      ...container,
      localX: at.x,
      localY: at.y,
    });
  }
  for (const pile of [
    ...(db.salvageContainer?.by_ship.filter(stationId) ?? []),
  ]) {
    const at = place(pile.deckId, pile.x, pile.y);
    if (at)
      db.salvageContainer.id.update({
        ...pile,
        ...{ deckId: at.deckId, x: at.x, y: at.y },
        revision: pile.revision + 1n,
      });
  }
}
/** The ship is gone from its hangar, or will be in a moment. */
export const keepHangarFloor = (
  ctx: Context,
  plan: StationPlan,
  claim: Claim,
) => carry(ctx, plan, claim.stationId, claim.shipId, ownerOf(ctx, claim));
/** A ship is down: what its owner left the last time lies there again. */
export const layHangarFloor = (ctx: Context, plan: StationPlan, claim: Claim) =>
  carry(
    ctx,
    plan,
    claim.stationId,
    ownerOf(ctx, claim),
    claim.shipId,
    claim.berthId,
  );
