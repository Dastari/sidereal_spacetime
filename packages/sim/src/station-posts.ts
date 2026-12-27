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
import { cameraShift } from "@sidereal/content/station-panels";
import { stationPieceRows } from "@sidereal/content/station-things";
import { wingToStation, type CompiledStation } from "./station-structure";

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

/** The same clock drives the empty chair and the server's eyes. */
export function onCameraShift(ms: number) {
  return (
    ms % ((cameraShift.deskSeconds + cameraShift.breakSeconds) * 1000) <
    cameraShift.deskSeconds * 1000
  );
}
const desks = new WeakMap<
  CompiledStation,
  readonly (PostPlace & { id: string })[]
>();
/** A desk designation alone cannot make a standing guard or a chair facing away see a feed. */
export function cameraDesks(station: CompiledStation) {
  let known = desks.get(station);
  if (known) return known;
  known = stationPosts(station.plan).flatMap((post) => {
    if (!post.cameraDesk || post.round) return [];
    const at = stationPostPlace(station, post);
    if (!at?.seated) return [];
    const wing = station.plan.wings.find(
      (w) => w.id === station.rooms.get(at.room)?.wing,
    );
    if (!wing) return [];
    const faces = stationPieceRows(station.furnish, at.room).some(({ row }) => {
      if (!/^(top\.(monitor|terminal)|screen\.wall\.)/.test(row[0]))
        return false;
      const [x, y] = wingToStation(wing, [row[1], row[2]]);
      const dx = x - at.x,
        dy = y - at.y,
        d = Math.hypot(dx, dy);
      return (
        d <= 2 && dy * Math.cos(at.facing) - dx * Math.sin(at.facing) > d * 0.7
      );
    });
    return faces ? [{ ...at, id: post.id }] : [];
  });
  desks.set(station, known);
  return known;
}
