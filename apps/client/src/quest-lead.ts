/**
 * Where the marker of the followed quest stands (#879): a point in space while the player flies, and a
 * thing or a person on the deck while they walk. Only for the eye; the server judges the step.
 */
import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { QuestTarget } from "./quests";
import type { StationSpot } from "./station-arena";

export interface LeadInput {
  target: QuestTarget | undefined;
  /** On a station: where. */
  spot?: StationSpot;
  /** On foot on the own ship. */
  aboard?: {
    helm?: { x: number; y: number };
    /** The way out while the ship is docked, and at which station. */
    exit?: { planId: string; x: number; y: number };
  };
  stations: readonly { planId: string; name: string; x: number; y: number }[];
}
export interface QuestLead {
  /** In the world, in metres. */
  space?: { x: number; y: number; lines: readonly string[] };
  /** On the deck the player stands on, in the frame of the ship or station. */
  deck?: { x: number; y: number; deck?: number; label: string };
}

const middle = (points: readonly (readonly [number, number])[]) => {
  const of = (i: 0 | 1) => {
    const all = points.map((p) => p[i]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  return { x: of(0), y: of(1) };
};

export function questLead(input: LeadInput): QuestLead {
  const { target, spot, aboard, stations } = input;
  if (!target) return {};
  if (spot) {
    const station = hostedStation(spot.station);
    if (target.kind === "helm" || target.planId !== station?.plan.id) return {};
    const person = target.person && npcPlaces(station).get(target.person);
    if (person)
      return {
        deck: { x: person.x, y: person.y, deck: person.deck, label: "Talk" },
      };
    const room = target.room ? station.rooms.get(target.room) : undefined;
    // In the room itself nothing is left to point at.
    return room && station.roomAt(spot.deck, spot.x, spot.y)?.id !== room.id
      ? {
          deck: { ...middle(room.polygon), deck: room.deck, label: "Go here" },
        }
      : {};
  }
  if (aboard) {
    const { helm, exit } = aboard;
    if (target.kind === "station" && exit?.planId === target.planId)
      return { deck: { x: exit.x, y: exit.y, label: "Way out" } };
    return helm ? { deck: { ...helm, label: "Helm" } } : {};
  }
  if (target.kind !== "station") return {};
  const row = stations.find(({ planId }) => planId === target.planId);
  return row ? { space: { x: row.x, y: row.y, lines: [row.name] } } : {};
}
