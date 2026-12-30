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
import { TALENTS } from "@sidereal/content/progression";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { NPC_MANNER_TEXT, npcProfile } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import { parseText, type TextPart } from "@sidereal/scripting/rules";
import {
  hostedStation,
  PINNED_STATION_PLANS,
} from "@sidereal/sim/station-structure";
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

/**
 * Formats a place display name for inline prose: preserves a leading "The" at the start of a
 * sentence ("The Atrium is busy"), lowercases it mid-sentence ("Start at the Atrium"), and strips
 * a duplicate leading article when the surrounding text already ends with one ("Start at the Atrium").
 */
export function placeLabel(name: string, prevText = ""): string {
  const hasLeadingThe = /^the\s+/i.test(name);
  if (!hasLeadingThe) return name;
  const bare = name.slice(4);
  if (/\b(?:the|a|an)\s+$/i.test(prevText)) return bare;
  if (!prevText.trim() || /[.!?]["”']?\s*$/.test(prevText)) return name;
  return `the ${bare}`;
}

/** A link with what its card says. A link whose thing is gone stays as plain words. */
function linkPart(
  { kind, id, label, amount = 0 }: Extract<TextPart, { type: "link" }>,
  host: LinkHost,
  prevText = "",
): TalkPart {
  switch (kind) {
    case "skill": {
      const node = TALENTS.find((n) => n.id === id && !n.masters);
      return node
        ? { label: label ?? node.name, link: { kind, node } }
        : (label ?? id);
    }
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
        planId = cut >= 0 ? id.slice(0, cut) : "",
        room = cut >= 0 ? id.slice(cut + 1) : id,
        spot = host.spot(),
        live = spot && hostedStation(spot.station),
        plan =
          live?.plan.id === planId
            ? live.plan
            : PINNED_STATION_PLANS.find((p) => p.plan.id === planId)?.plan,
        here =
          live?.plan.id === planId
            ? live.rooms.get(room)
            : plan?.rooms.find((r) => r.id === room),
        way =
          live?.plan.id === planId && here && spot
            ? stationWayTo(spot, room)
            : undefined;
      return here
        ? {
            label: label ?? placeLabel(here.name, prevText),
            link: {
              kind,
              id,
              card: {
                title: here.name,
                subtitle: `Place on ${plan!.name}`,
                rows: way
                  ? [{ label: "Way", value: `${Math.round(way.distance)} m` }]
                  : [],
                note: way ? "Press to light the way on the floor." : undefined,
              },
              ...(way && {
                pin: () => {
                  // A place link may now outlive the visit in chat.
                  if (
                    host.spot()?.station.stationId === spot?.station.stationId
                  )
                    host.guide(room);
                },
              }),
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
    let prevText = "";
    return parseText(source).map((part) => {
      if (part.type === "text") {
        prevText += part.text;
        return part.text;
      }
      if (part.type === "name") return "";
      const out = linkPart(part, host, prevText);
      prevText += typeof out === "string" ? out : out.label;
      return out;
    });
  } catch {
    return [source];
  }
}
/** The same words without links. */
export const talkWords = (source: string, host: LinkHost) =>
  plainText(talkParts(source, host));
