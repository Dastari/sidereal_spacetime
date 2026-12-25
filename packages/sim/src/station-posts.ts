/**
 * Where the people without a shop are on a station (#877). Client and server
 * ask the same questions: nobody walks through them or sits down on them.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  stationPeople,
  type StationPost,
} from "@sidereal/content/station-posts";
import { stationSeat } from "./station-seats";
import type { CompiledStation } from "./station-structure";

export const stationPosts = (plan: Pick<StationPlan, "id" | "people">) =>
  stationPeople(plan).posts;

export interface PostPlace {
  room: string;
  deck: number;
  x: number;
  y: number;
  /** 0 is +Y, counter-clockwise, radians. */
  facing: number;
  /** They sit. */
  seated: boolean;
}
/** Undefined when the plan has no such place any more. */
export function stationPostPlace(
  station: CompiledStation,
  { place }: Pick<StationPost, "place">,
): PostPlace | undefined {
  if ("seat" in place) {
    const seat = stationSeat(station, place.seat);
    return (
      seat && {
        room: seat.room,
        deck: seat.deck,
        x: seat.x,
        y: seat.y,
        facing: seat.facing,
        seated: true,
      }
    );
  }
  const [x, y] = place.at,
    room = station.roomAt(place.deck, x, y);
  return (
    room && {
      room: room.id,
      deck: place.deck,
      x,
      y,
      facing: (place.faceDeg * Math.PI) / 180,
      seated: false,
    }
  );
}
