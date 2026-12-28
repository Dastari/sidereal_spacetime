import { LEVELS } from "@sidereal/content/progression";
/** What conditions may ask about a player (#879). Every answer comes from the code that owns it. */
import type { Identity } from "spacetimedb";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "../index";
import {
  chitsOf,
  CHIT_FACTIONS,
  currencyInfo,
} from "@sidereal/content/currencies";
import type { ChitFaction } from "@sidereal/content/currencies";
import type { Facts } from "@sidereal/scripting/rules";
import { levelProgress } from "@sidereal/sim/progression";
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import { rightsOf } from "../developer-safety";
import { factionDeals } from "../faction-relations";
import { carriedItems, caseAt } from "../law-case";
import { isUnknownPlace } from "../hidden-places";
import { berthClaimOf } from "../station-berths";
import { alarmOn } from "../station-alarm";
import { conductOf } from "../station-sight";
import { stationPlaceOf, stationStructureOf } from "../station-visit";
import { moneyOf } from "../wallet";
import { canLearn, knowsFact } from "./knowledge";
import type { runningQuests } from "./definitions";
import { workVisibility } from "./work-visibility";
import { questStateOf } from "./quests";

export type Context = ReducerCtx<InferSchema<typeof world>>;
export const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
export const noteKey = (personId: string, characterId: string, key: string) =>
  `${personId}|${characterId}|${key}`;

export function factsOf(
  ctx: Context,
  characterId: string,
  stationId: string,
  /** Whose memory `remembers` asks. */
  personId: string,
  quests?: ReturnType<typeof runningQuests>,
  visibility?: ReturnType<typeof workVisibility>,
): Facts {
  const isDeveloper = (owner: Identity) =>
    !!ctx.db.constructionGrant && rightsOf(ctx, owner).length > 0;
  const facts: Facts = {
    weaponRaised: () => !!conductOf(ctx, { id: characterId }, false).armed,
    room: () => stationPlaceOf(ctx, characterId)?.room,
    station: () => stationPlaceOf(ctx, characterId)?.station.plan.id,
    atHelm: () => !!ctx.db.constructionPilotSeat?.characterId.find(characterId),
    berth: (planId) => {
      const shipId = ctx.db.character.id.find(characterId)?.shipId,
        claim = shipId ? berthClaimOf(ctx.db, shipId) : undefined;
      if (
        !claim ||
        stationStructureOf(ctx, claim.stationId)?.plan.id !== planId
      )
        return undefined;
      // Whoever is on the way out has no berth any more, and has not asked for the next one.
      if (claim.phase === "departing") return undefined;
      return berthHoldsShip(claim.phase) ? "held" : "asked";
    },
    wanted: () => !!caseAt(ctx.db, characterId, stationId),
    itemCount: (id) =>
      carriedItems(ctx.db, characterId, (d) => d === id).reduce(
        (sum, i) => sum + (i.quantity ?? 1),
        0,
      ),
    money: (id) => {
      const currency = currencyInfo(id)?.id;
      return currency
        ? Number(moneyOf(ctx.db, characterId, currency).balance)
        : 0;
    },
    level: () =>
      levelProgress(
        Number(
          ctx.db.characterProgress.characterId.find(characterId)?.experience ??
            0n,
        ),
        LEVELS,
      ).level,
    earned: (faction) =>
      Object.hasOwn(CHIT_FACTIONS, faction)
        ? Number(
            moneyOf(ctx.db, characterId, chitsOf(faction as ChitFaction))
              .earned,
          )
        : 0,
    atWar: (faction) => !factionDeals(ctx, characterId, faction),
    quest: (id) =>
      questStateOf(
        ctx,
        characterId,
        stationId,
        id,
        facts,
        quests,
        (visibility ??= workVisibility(
          ctx,
          ctx.db.character.id.find(characterId)!.owner,
        )),
      ),
    note: (key) => {
      const row = ctx.db.personNote.id.find(
        noteKey(personId, characterId, key),
      );
      return row
        ? { value: row.value, ageMs: nowMs(ctx) - row.atMs }
        : undefined;
    },
    alarm: () => !!alarmOn(ctx, stationId),
    unknownPlace: (place) => {
      const owner = ctx.db.character.id.find(characterId)?.owner;
      return !!owner && isUnknownPlace(ctx.db, owner, place);
    },
    knows: (fact) => knowsFact(ctx, characterId, fact),
    canLearn: (fact) => canLearn(ctx, characterId, fact),
    tester: () => {
      const owner = ctx.db.character.id.find(characterId)?.owner;
      if (!owner) return false;
      return !!ctx.db.stationTester?.owner.find(owner) || isDeveloper(owner);
    },
    developer: () => {
      const owner = ctx.db.character.id.find(characterId)?.owner;
      return !!owner && isDeveloper(owner);
    },
  };
  return facts;
}
