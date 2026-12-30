/** Where the people of a station stand that one can talk with, for whoever sees or meets them: behind
 * a counter, or at a post. Who has a round comes and goes, and nobody has business with them. */
import { npcsIn } from "@sidereal/content/npcs";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { stationPostPlace, stationPosts } from "./station-posts";
import { stationWallTest, type WallTest } from "./station-sight";
import {
  stationOpeningAlwaysOpen,
  wingToStation,
  type CompiledStation,
  type CompiledStationDeck,
} from "./station-structure";

export interface NpcPlace {
  /** Of `npcProfile`. */
  id: string;
  /** Undefined for guards and dock staff, who sell nothing. */
  shopId?: string;
  /** The figure in the furniture of the shop, or the post. */
  pieceId: string;
  deck: number;
  /** Rooms the counter serves, or where the post is. */
  rooms: readonly string[];
  x: number;
  y: number;
  blocksTalk: WallTest;
  /** One metre ahead of them. */
  faces: readonly [number, number];
  /** Where customers stand along the counter, which may be longer than a voice carries. For somebody
   * at a post: where they stand themselves, or before their bar. */
  desks: readonly (readonly [number, number])[];
}
// Voices carry across the open counter, even though the furniture blocks feet.
// A room served by a long counter may also share a solid wall with the shop.
const barriers = new WeakMap<CompiledStationDeck, WallTest>();
function talkBarriers(deck: CompiledStationDeck): WallTest {
  let test = barriers.get(deck);
  if (!test) {
    test = stationWallTest([
      ...deck.walls.filter((w) => w.kind === "wall" || w.kind === "hull"),
      ...deck.openings.filter((o) => !stationOpeningAlwaysOpen(o.kind)),
    ]);
    barriers.set(deck, test);
  }
  return test;
}
const places = new WeakMap<CompiledStation, ReadonlyMap<string, NpcPlace>>();
export function npcPlaces(
  station: CompiledStation,
): ReadonlyMap<string, NpcPlace> {
  let found = places.get(station);
  if (!found) {
    const { plan } = station,
      list = new Map<string, NpcPlace>();
    for (const { id, at } of npcsIn(plan)) {
      if (!at.shopId) {
        const post = stationPosts(plan).find((p) => p.id === at.postId),
          place =
            post &&
            post.trade !== "visitor" &&
            !post.cameraDesk &&
            !post.asleep &&
            !post.round &&
            stationPostPlace(station, post);
        if (!place) continue;
        const { x, y, deck, room, facing } = place;
        list.set(id, {
          id,
          pieceId: post.id,
          deck,
          rooms: [room],
          blocksTalk: talkBarriers(station.decks.get(deck)!),
          x,
          y,
          faces: [x - Math.sin(facing), y + Math.cos(facing)],
          desks: [("desk" in post.place && post.place.desk) || [x, y]],
        });
        continue;
      }
      const shop = stationShop(at.shopId, plan.id),
        layout = shop && shopLayout(station, shop),
        piece = layout?.pieces.find(({ kind }) => kind === "keeper"),
        wing = plan.wings.find((w) => w.id === layout?.wing);
      if (!layout || !piece || !wing) continue;
      const turn = (piece.rotationDeg * Math.PI) / 180,
        [x, y] = wingToStation(wing, piece.at);
      list.set(id, {
        id,
        shopId: at.shopId,
        pieceId: piece.id,
        deck: layout.deck,
        rooms: layout.rooms,
        blocksTalk: talkBarriers(station.decks.get(layout.deck)!),
        x,
        y,
        faces: wingToStation(wing, [
          piece.at[0] + Math.sin(turn),
          piece.at[1] - Math.cos(turn),
        ]),
        desks: layout.desks
          .filter((desk) => desk.service === "shop")
          .map((desk) => wingToStation(wing, desk.at)),
      });
    }
    places.set(station, (found = list));
  }
  return found;
}

/** Includes seats across the widest bar. Desk and display reach stay separate. */
export const TALK_START_M = 3.5;
/** How far one may walk from somebody during a talk (metres). */
export const TALK_LEAVE_M = 4;
interface Spot {
  deck: number;
  x: number;
  y: number;
  room?: string;
}
const withinVoice = (npc: NpcPlace, at: Spot, metres: number) =>
  at.deck === npc.deck &&
  npc.rooms.includes(at.room ?? "") &&
  Math.hypot(at.x - npc.x, at.y - npc.y) <= metres &&
  !npc.blocksTalk(at.x, at.y, npc.x, npc.y);

export const canStartTalk = (npc: NpcPlace, at: Spot) =>
  withinVoice(npc, at, TALK_START_M);
/** A small step back does not end it. */
export const canGoOnTalking = (npc: NpcPlace, at: Spot) =>
  withinVoice(npc, at, TALK_LEAVE_M);
