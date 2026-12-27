/**
 * Hidden contacts and open desks that trade contraband (#718). The world
 * step shows offers only within reach. The trade checks reach again.
 */
import { shutReason } from "./station-shops";
import { barred } from "./port-house";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { stationShop } from "@sidereal/content/station-shops";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { wingToStation } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { isDead } from "./combat-damage";
import {
  CONTACT_REACH_M,
  HIDDEN_CONTACTS,
  type ContactOffer,
  PORT_CONTACTS,
  type Contact,
} from "./contraband-places";
import { caseAt } from "./law-case";
import {
  stationPeople,
  stationPlace,
  stationReach,
  type StationPlace,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
interface OfferView {
  definitionId: string;
  price: number;
  left: number;
}
const DAY_MICROS = 86_400_000_000n;

const contactsOf = (station: CompiledStation) =>
  Object.hasOwn(HIDDEN_CONTACTS, station.plan.id)
    ? HIDDEN_CONTACTS[station.plan.id]!
    : [];
export function contactAt(
  ctx: Context,
  place: StationPlace | undefined,
): Contact | undefined {
  if (!place) return undefined;
  if (place.station.plan.id === "nelcynda") {
    const { station, stationId, visit } = place;
    if (place.hangarId || barred(ctx.db, visit.characterId, stationId)) return;
    return PORT_CONTACTS.find((c) => {
      const counter = npcPlaces(station).get(station.plan.id + "." + c.shop),
        shop = stationShop(c.shop, station.plan.id);
      return (
        counter &&
        shop &&
        counter.deck === place.deck &&
        counter.rooms.includes(place.room ?? "") &&
        counter.desks.some(
          ([x, y]) =>
            Math.hypot(x - place.x, y - place.y) <= CONTACT_REACH_M &&
            stationReach(
              ctx,
              place,
              { x, y, deck: counter.deck },
              CONTACT_REACH_M,
            ),
        ) &&
        !shutReason(
          ctx,
          { stationId, plan: station.plan, furnish: station.furnish },
          shop,
        )
      );
    });
  }
  return contactsOf(place.station).find((c) => {
    const room = place.station.rooms.get(c.room),
      wing = place.station.plan.wings.find(({ id }) => id === room?.wing);
    if (!room || !wing || room.deck !== place.deck) return false;
    const [x, y] = wingToStation(wing, [...c.stand]);
    return (
      Math.hypot(x - place.x, y - place.y) <= CONTACT_REACH_M &&
      stationReach(ctx, place, { deck: room.deck, x, y }, CONTACT_REACH_M)
    );
  });
}

// ------------------------------------------------------------- how much a day

const demandId = (characterId: string, contact: Contact, id: string) =>
  [characterId, contact.id, id].join("|");
const today = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch / DAY_MICROS);
export function leftToday(
  ctx: Context,
  characterId: string,
  contact: Contact,
  offer: ContactOffer,
) {
  const row = ctx.db.contrabandDemand.id.find(
    demandId(characterId, contact, offer.definitionId),
  );
  return Math.max(0, offer.perDay - (row?.day === today(ctx) ? row.traded : 0));
}
export function countTrade(
  ctx: Context,
  characterId: string,
  contact: Contact,
  offer: ContactOffer,
) {
  const id = demandId(characterId, contact, offer.definitionId),
    old = ctx.db.contrabandDemand.id.find(id),
    day = today(ctx),
    row = { id, day, traded: (old?.day === day ? old.traded : 0) + 1 };
  if (old) ctx.db.contrabandDemand.id.update(row);
  else ctx.db.contrabandDemand.insert(row);
}

// --------------------------------------------------------------- who is beside

export function noteReach(
  ctx: Context,
  character: { id: string; owner: Context["sender"] },
  contact: Contact | undefined,
) {
  const old = ctx.db.contrabandReach.characterId.find(character.id);
  if (!contact) {
    if (old) ctx.db.contrabandReach.characterId.delete(character.id);
    return;
  }
  const offers: OfferView[] = contact.offers.map((o) => ({
    definitionId: o.definitionId,
    price: o.price,
    left: leftToday(ctx, character.id, contact, o),
  }));
  const row = {
    characterId: character.id,
    owner: character.owner,
    contactId: contact.id,
    offersJson: JSON.stringify(offers),
  };
  if (!old) ctx.db.contrabandReach.insert(row);
  else if (
    old.contactId !== row.contactId ||
    old.offersJson !== row.offersJson ||
    !old.owner.isEqual(row.owner)
  )
    ctx.db.contrabandReach.characterId.update(row);
}
/** Several times a second for a station with people on it. */
export function lookForContacts(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
) {
  if (station.plan.id !== "nelcynda" && !contactsOf(station).length) return;
  for (const { body } of stationPeople(ctx, stationId))
    noteReach(
      ctx,
      body,
      body.connected && !isDead(ctx, body.id)
        ? contactAt(ctx, stationPlace(ctx, body))
        : undefined,
    );
}
export function forgetReach(ctx: Context, characterId: string) {
  ctx.db.contrabandReach?.characterId.delete(characterId);
}

// ----------------------------------------------------------------------- view

/** What the hidden place right beside the caller offers. Empty anywhere else. */
export function ownContrabandOffers(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    row = actor && ctx.db.contrabandReach.characterId.find(actor.id);
  if (!actor?.connected || !row) return [];
  const contact =
    PORT_CONTACTS.find((c) => c.id === row.contactId) ??
    Object.values(HIDDEN_CONTACTS)
      .flat()
      .find((c) => c.id === row.contactId);
  if (!contact || caseAt(ctx.db, actor.id, actor.shipId)) return [];
  return (JSON.parse(row.offersJson) as OfferView[]).map((o) => ({
    ...o,
    place: contact.place,
    sells: contact.sells,
  }));
}
