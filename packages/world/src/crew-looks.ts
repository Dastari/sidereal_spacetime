/**
 * How everybody on a station looks and what they last did, ready to be read (#2544).
 *
 * The lists of looks and actions asked eleven tables about each person. Two of them change with every shot
 * and every turn of an aim, so in a fight each shot ran the lists of everybody in the hall, for everybody.
 * These two tables hold the finished rows, and a row is written only when others see something else.
 *
 * The world step brings them along, as it does with positions. Whoever has just done something comes with
 * the next step, everybody else is looked at in turn, five times a second. The tables decide nothing: who
 * may be seen is asked where the lists are made.
 */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { actionFields, hurried, liveAction } from "./combat-told";
import { bodyPresentation, crewPresentationFields } from "./crew-presentation";
import { itemDefinitions } from "./item-definitions";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];

const { deckId: _, ...lookFields } = crewPresentationFields;
export const crewLook = table(
  { name: "crew_look" },
  {
    ...lookFields,
    weaponDrawn: t.bool().default(false),
  },
);
export const crewDeed = table({ name: "crew_deed" }, actionFields);

/** Each person is looked at in every so many steps. */
const TURNS = 4;
let turn = 0;
const differs = <R extends object>(a: R, b: R) =>
  (Object.keys(b) as (keyof R)[]).some((key) => a[key] !== b[key]);

/** World step, after everybody has walked. */
export function stepCrewLooks(ctx: { db: Db }) {
  const { db } = ctx,
    here = new Set<string>();
  turn = (turn + 1) % TURNS;
  let defs: ReturnType<typeof itemDefinitions> | undefined,
    place = 0;
  for (const { characterId, stationId } of db.stationVisit.iter()) {
    here.add(characterId);
    const due = place++ % TURNS === turn;
    if (!hurried.delete(characterId) && !due) continue;
    const body = { id: characterId, shipId: stationId },
      old = db.crewLook.characterId.find(characterId),
      deed = liveAction(ctx, body),
      // Everything they carry is read for what they wear. Whoever only shoots with the same gun waits
      // for their turn with that.
      same =
        !due &&
        old?.shipId === stationId &&
        deed &&
        old.equipmentJson.includes(`"hand":"${deed.definitionId}"`),
      look = bodyPresentation(
        ctx,
        body,
        (defs ??= itemDefinitions(ctx)),
        same ? old : undefined,
      );
    if (!old) db.crewLook.insert(look);
    else if (differs(old, look)) db.crewLook.characterId.update(look);
    const last = db.crewDeed.characterId.find(characterId);
    if (!deed) {
      if (last) db.crewDeed.characterId.delete(characterId);
    } else if (!last) db.crewDeed.insert(deed);
    else if (differs(last, deed)) db.crewDeed.characterId.update(deed);
  }
  hurried.clear();
  // Every look has one of these, also of somebody who has never done anything.
  if (turn) return;
  for (const { characterId } of [...db.crewLook.iter()])
    if (!here.has(characterId)) {
      db.crewLook.characterId.delete(characterId);
      db.crewDeed.characterId.delete(characterId);
    }
}
