/**
 * The visitors of a station (#879): out of a gate, from seat to seat, and away again, by the clock that
 * all players share. On their feet they are one of the few moving bodies of `people.ts`; somebody who
 * sits is drawn still like everybody else, so a room full of them costs what it did.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { npcId, postNpc } from "@sidereal/content/npcs";
import { stationPosts } from "@sidereal/sim/station-posts";
import {
  visitorGate,
  visitorNow,
  visitorRound,
} from "@sidereal/sim/station-visitors";
import { stationSeatPresentation } from "../crew/seat-presentation";
import type { createShopKeepers } from "../station-shops/keeper";
import type { StationView } from "../station/station-view";
import type { PersonSpot, StationPeople } from "./people";

/** Visitors mind their own business, metres. */
const NOTICE_M = 3.2,
  /** So far one sees somebody walk. */
  WALKER_M = 30,
  /** They need this long to wake up before they rise. */
  AHEAD_MS = 6_000,
  /** The stop of somebody who waits at the gate to leave. */
  LEAVING = 1000;

export function attachStationVisitors(
  scene: Scene,
  view: StationView,
  people: Pick<StationPeople, "add">,
  bodies: Pick<ReturnType<typeof createShopKeepers>, "pose" | "wake">,
) {
  const { station, rooms } = view;
  const list = stationPosts(station.plan.id).flatMap((post) => {
    const round = visitorRound(post.planId, post.id);
    if (!round) return [];
    const npc = postNpc(post)!;
    const spot: PersonSpot = {
      npc,
      still: () => undefined,
      wake: (wanted) => bodies.wake(npc.look, wanted),
      room: "",
      noticeM: NOTICE_M,
      deck: NaN,
      at: [0, 0],
      front: [0, 1],
      post: {},
      mate: post.mate && npcId(post.planId, post.mate),
      free: { facing: 0, stop: -1, walks: false },
    };
    return [
      {
        id: post.id,
        round,
        spot,
        /** In the room where they are now. The still body hangs on it. */
        anchor: undefined as TransformNode | undefined,
        still: undefined as TransformNode | undefined,
        /** On the station, as far as this player can tell. Nobody appears or is gone before their
         * eyes: who is due waits until the room is out of sight, and who leaves waits at the gate. */
        here: undefined as boolean | undefined,
        /** The stop that the still body is made for, or is being made for. */
        posed: -1,
      },
    ];
  });
  type One = (typeof list)[number];
  let gone = false;

  function undress(one: One) {
    const { still } = one;
    one.posed = -1;
    one.still = undefined;
    still?.dispose();
    return !!still;
  }
  async function dress(one: One, stop: number) {
    one.posed = stop;
    const { spot } = one,
      node = await bodies.pose(
        `station-post:${one.id}`,
        spot.npc.look,
        spot.post.seat,
      );
    if (!node) return;
    // They went on, or their room went, while they dressed.
    if (gone || one.posed !== stop || !one.anchor || one.anchor.isDisposed()) {
      if (one.posed === stop) one.posed = -1;
      return node.dispose();
    }
    node.parent = one.anchor;
    one.still = node;
  }
  /** Moves the anchor along. Undefined while the room is not built. */
  function anchor(one: One) {
    const { spot } = one,
      room = rooms.node(spot.room);
    if (!room || room.isDisposed()) {
      one.anchor?.dispose();
      one.anchor = undefined;
      undress(one);
      return undefined;
    }
    if (!one.anchor || one.anchor.isDisposed()) {
      undress(one);
      one.anchor = new TransformNode(`station-visitor:${one.id}`, scene);
      const mine = one.anchor;
      spot.still = () => (mine.isDisposed() ? undefined : mine);
    }
    const node = one.anchor;
    if (node.parent !== room) node.parent = room;
    node.position.set(spot.at[0], 0, -spot.at[1]);
    node.rotation.y = spot.free!.facing + Math.PI;
    return node;
  }

  const inSight = (at: { deck: number; x: number; y: number }) =>
    rooms.visible.has(station.roomAt(at.deck, at.x, at.y)?.id ?? "");
  const stop = list.map(({ spot }) => people.add(spot));
  return {
    /** Everybody to where the clock has them. True when somebody still came or went. */
    follow(sharedMs: number) {
      let changed = false;
      for (const one of list) {
        const { spot, round } = one,
          free = spot.free!,
          planned = visitorNow(station, round, sharedMs),
          gate = visitorGate(round);
        if (planned.doing === "away") one.here = !!one.here && inSight(gate);
        else
          one.here ||=
            one.here === undefined ||
            !inSight(planned.doing === "stays" ? planned.place : planned);
        const now =
          planned.doing === "away"
            ? {
                doing: "stays" as const,
                stop: LEAVING,
                place: {
                  ...gate,
                  room: station.roomAt(gate.deck, gate.x, gate.y)?.id ?? "",
                  seated: false,
                },
              }
            : planned;
        if (!one.here) {
          spot.deck = NaN;
          spot.room = "";
          free.walks = false;
          free.stop = -1;
          changed = undress(one) || changed;
          one.anchor?.dispose();
          one.anchor = undefined;
          continue;
        }
        if (now.doing === "walks") {
          if (!free.walks) spot.post = {};
          free.walks = true;
          free.facing = now.facing;
          spot.deck = now.deck;
          spot.at = [now.x, now.y];
          spot.wakeM = WALKER_M;
          // In a doorway they still belong to the room they come from.
          spot.room = station.roomAt(now.deck, now.x, now.y)?.id ?? spot.room;
          changed = undress(one) || changed;
          anchor(one);
          continue;
        }
        const { place } = now;
        if (free.walks || free.stop !== now.stop) {
          free.walks = false;
          free.stop = now.stop;
          free.facing = place.facing;
          spot.deck = place.deck;
          spot.room = place.room;
          spot.at = [place.x, place.y];
          spot.front = [-Math.sin(place.facing), Math.cos(place.facing)];
          spot.post = {
            seat: place.seated
              ? stationSeatPresentation(station, place.deck, place.x, place.y)
                  ?.use
              : undefined,
          };
          undress(one);
        }
        const node = anchor(one);
        if (node && one.posed < 0 && rooms.visible.has(place.room))
          void dress(one, now.stop);
        spot.wakeM =
          !one.still ||
          visitorNow(station, round, sharedMs + AHEAD_MS).doing === "walks"
            ? WALKER_M
            : undefined;
      }
      return changed;
    },
    dispose() {
      gone = true;
      for (const off of stop) off();
      for (const one of list) one.anchor?.dispose();
    },
  };
}
