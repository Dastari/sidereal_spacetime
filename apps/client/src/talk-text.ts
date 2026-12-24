/** The words of a talk or a quest, with links that know their thing (#879). */
import { nameText } from "@sidereal/canvas-ui/kit";
import { plainText, type TalkPart } from "@sidereal/canvas-ui/talk";
import {
  CHIT_FACTIONS,
  currencyInfo,
  moneyText,
  type ChitFaction,
} from "@sidereal/content/currencies";
import {
  FACTION_EMBLEMS,
  publicFactionName,
} from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { NPC_MANNER_TEXT, npcProfile } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import { parseText, type TextPart } from "@sidereal/scripting/rules";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";
import { stationWayTo } from "./station-map-service";

export interface LinkHost {
  /** Undefined away from a station. */
  spot(): StationSpot | undefined;
  /** Lights the way to a room on the floor. */
  guide(room: string): void;
}
export const isFaction = (id: string): id is keyof typeof FACTION_EMBLEMS =>
  Object.hasOwn(FACTION_EMBLEMS, id);
export const factionName = (id: string) =>
  Object.hasOwn(CHIT_FACTIONS, id)
    ? CHIT_FACTIONS[id as ChitFaction].name
    : isFaction(id)
      ? publicFactionName(id)
      : id[0]!.toUpperCase() + id.slice(1);

/** A link with what its card says. A link whose thing is gone stays as plain words. */
function linkPart(
  { kind, id, label, amount = 0 }: Extract<TextPart, { type: "link" }>,
  host: LinkHost,
): TalkPart {
  switch (kind) {
    case "item": {
      const definition = INVENTORY_DEFINITIONS.find((d) => d.id === id);
      return definition
        ? { label: label ?? definition.name, link: { kind, definition } }
        : (label ?? id);
    }
    case "money": {
      const currency = currencyInfo(id);
      return currency
        ? {
            label: label ?? moneyText(currency.id, amount),
            link: { kind, currency: currency.id, amount },
          }
        : (label ?? `${amount}`);
    }
    case "faction":
      return {
        label: label ?? factionName(id),
        link: {
          kind,
          id,
          card: { title: factionName(id), subtitle: "Faction" },
        },
      };
    case "person": {
      const npc = npcProfile(id),
        shop =
          npc?.at.shopId && stationShop(npc.at.shopId, npc.at.planId)?.name;
      return npc
        ? {
            label: label ?? npc.name,
            link: {
              kind,
              id,
              card: {
                title: npc.name,
                subtitle: npc.role,
                text: NPC_MANNER_TEXT[npc.manner],
                // Guards, dock staff and visitors belong to no shop.
                rows: shop
                  ? [{ label: "Works at", value: nameText(shop) }]
                  : [],
              },
            },
          }
        : (label ?? id);
    }
    case "place": {
      const cut = id.indexOf("."),
        room = id.slice(cut + 1),
        spot = host.spot(),
        station = spot && hostedStation(spot.station),
        here =
          station?.plan.id === id.slice(0, cut)
            ? station.rooms.get(room)
            : undefined,
        way = here && spot && stationWayTo(spot, room);
      return here
        ? {
            label: label ?? here.name,
            link: {
              kind,
              id,
              card: {
                title: here.name,
                subtitle: `Place on ${station!.plan.name}`,
                rows: way
                  ? [{ label: "Way", value: `${Math.round(way.distance)} m` }]
                  : [],
                note: way ? "Press to light the way on the floor." : undefined,
              },
              ...(way && { pin: () => host.guide(room) }),
            },
          }
        : (label ?? room);
    }
    // The author gives it a name: quests themselves stay on the server.
    case "quest":
      return {
        label: label ?? id,
        link: { kind, id, card: { title: label ?? id, subtitle: "Quest" } },
      };
  }
}
export function talkParts(source: string, host: LinkHost): TalkPart[] {
  try {
    return parseText(source).map((part) =>
      part.type === "text"
        ? part.text
        : part.type === "name"
          ? ""
          : linkPart(part, host),
    );
  } catch {
    return [source];
  }
}
/** The same words without links. */
export const talkWords = (source: string, host: LinkHost) =>
  plainText(talkParts(source, host));
