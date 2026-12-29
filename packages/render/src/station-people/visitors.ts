/**
 * The visitors of a station (#879): out of a gate, from seat to seat, and away again, by the clock that
 * all players share. On their feet they are one of the few moving bodies of `people.ts`; somebody who
 * sits is drawn still like everybody else, so a room full of them costs what it did.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { npcId, postNpc } from "@sidereal/content/npcs";
import { stationPosts } from "@sidereal/sim/station-posts";
import { visitorBerth } from "@sidereal/sim/station-shuttles";
import {
  roundTimes,
  VISITOR_WALK_M_S,
  visitorGate,
  visitorNow,
} from "@sidereal/sim/station-visitors";
import type { VoxelCrewUse } from "../crew/crew-use";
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
  /** From the gate through the collar until the hull of the ship hides them, metres. */
  ABOARD_M = 8,
  /** The stop of somebody who waits at the gate to leave. */
  LEAVING = 1000,
  /** Park still bodies out of unseen rooms before the room node lingers out (10 s). */
  STILL_PARK_MS = 5000;

export function attachStationVisitors(
  scene: Scene,
  view: StationView,
  people: Pick<StationPeople, "add"> &
    Partial<Pick<StationPeople, "away" | "aheadPriority">>,
  bodies: Pick<ReturnType<typeof createShopKeepers>, "pose" | "wake"> &
    Partial<Pick<ReturnType<typeof createShopKeepers>, "parkStill">>,
  /** Is a ship fast at this gate? */
  docked: (berthId: string) => boolean = () => false,
) {
  const { station, rooms } = view;
  const list = stationPosts(station.plan).flatMap((post) => {
    const { round } = post;
    if (!round) return [];
    const npc = postNpc(post, station.plan)!;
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
        berthId: visitorBerth(station, round)?.id,
        /** So far beyond the gate, on the way to or from a ship, metres. */
        outM: 0,
        /** In the room where they are now. The still body hangs on it. */
        anchor: undefined as TransformNode | undefined,
        still: undefined as TransformNode | undefined,
        /** On the station, as far as this player can tell. Nobody appears or is gone before their
         * eyes: who is due waits until the room is out of sight, and who leaves waits at the gate. */
        here: undefined as boolean | undefined,
        /** They left the station with everybody. */
        left: false,
        /** The stop that the still body is made for, or is being made for. */
        posed: -1,
        posedSeat: undefined as VoxelCrewUse | undefined,
        unseenSince: undefined as number | undefined,
        parked: false,
      },
    ];
  });
  type One = (typeof list)[number];
  let gone = false,
    lastMs = 0;

  function releaseStill(
    one: One,
    node: TransformNode | undefined,
    seat: VoxelCrewUse | undefined,
  ) {
    if (!node || node.isDisposed()) return;
    if (!gone && bodies.parkStill) {
      bodies.parkStill(node, one.spot.npc.look, seat, false);
    } else {
      node.dispose();
    }
  }

  function undress(one: One) {
    const { still, posedSeat } = one;
    one.posed = -1;
    one.posedSeat = undefined;
    one.unseenSince = undefined;
    one.still = undefined;
    releaseStill(one, still, posedSeat);
    return !!still;
  }
  async function dress(one: One, stop: number, priority = 0) {
    one.posed = stop;
    const { spot } = one,
      seat = spot.post.seat,
      room = one.anchor,
      node = await bodies.pose(
        `station-post:${one.id}`,
        spot.npc.look,
        seat,
        undefined,
        {
          priority,
          wanted: () =>
            !gone && one.posed === stop && !!room && !room.isDisposed(),
        },
      );
    if (!node) {
      if (one.posed === stop) one.posed = -1;
      return;
    }
    // They went on, or their room went, while they dressed.
    if (gone || one.posed !== stop || !one.anchor || one.anchor.isDisposed()) {
      if (one.posed === stop) one.posed = -1;
      releaseStill(one, node, seat);
      return;
    }
    node.parent = one.anchor;
    one.still = node;
    one.posedSeat = seat;
    one.unseenSince = rooms.visible.has(spot.room)
      ? undefined
      : performance.now();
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
    /** Everybody to where the clock has them. True when somebody still came or went. `out`: they
     * all leave the station now, from where they are (leaving.ts). */
    follow(sharedMs: number, out = false) {
      let changed = false;
      const stepM = (Math.max(0, sharedMs - lastMs) / 1000) * VISITOR_WALK_M_S;
      lastMs = sharedMs;
      for (const one of list) {
        if (out || people.away?.(one.spot.npc.id)) {
          one.left = true;
          continue;
        }
        if (one.left) {
          // The next time they come like everybody who was away.
          one.left = false;
          one.here = false;
        }
        const { spot, round, berthId } = one,
          free = spot.free!,
          planned = visitorNow(station, round, sharedMs),
          gate = visitorGate(round);
        const ship =
          (planned.doing === "away" || !one.here) &&
          !!berthId &&
          docked(berthId);
        let comes = false;
        if (planned.doing === "away") {
          const { startMs, periodMs } = roundTimes(round, sharedMs),
            dueM = ((startMs + periodMs - sharedMs) / 1000) * VISITOR_WALK_M_S;
          comes = ship && dueM < ABOARD_M;
          if (comes) {
            one.here = true;
            one.outM = dueM;
          } else {
            // Once on the way aboard they do not turn round.
            if (one.here && (ship || one.outM))
              one.outM += Math.max(stepM, 0.01);
            one.here = !!one.here && inSight(gate) && one.outM < ABOARD_M;
          }
        } else {
          one.outM = 0;
          one.here ||=
            one.here === undefined ||
            !inSight(planned.doing === "stays" ? planned.place : planned) ||
            // Out of the ship, a little late.
            (ship &&
              planned.doing === "walks" &&
              Math.hypot(planned.x - gate.x, planned.y - gate.y) < 2);
        }
        if (!one.here) one.outM = 0;
        const now =
          planned.doing === "away" && one.outM
            ? {
                doing: "walks" as const,
                deck: gate.deck,
                x: gate.x - Math.sin(gate.facing) * one.outM,
                y: gate.y + Math.cos(gate.facing) * one.outM,
                facing: gate.facing + (comes ? Math.PI : 0),
              }
            : planned.doing === "away"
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
          one.parked = false;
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
          spot.room =
            station.roomAt(now.deck, now.x, now.y)?.id ||
            spot.room ||
            (station.roomAt(gate.deck, gate.x, gate.y)?.id ?? "");
          one.parked = false;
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
          one.parked = false;
          undress(one);
        }
        const node = anchor(one);
        const isVisible = rooms.visible.has(place.room);
        if (isVisible) one.parked = false;
        if (one.still && !one.still.isDisposed()) {
          if (isVisible) {
            one.unseenSince = undefined;
          } else if (bodies.parkStill) {
            const nowMs = performance.now();
            if (one.unseenSince === undefined) one.unseenSince = nowMs;
            else if (nowMs - one.unseenSince >= STILL_PARK_MS) {
              undress(one);
              one.parked = true;
            }
          }
        }
        if (node && one.posed < 0 && (isVisible || !one.parked)) {
          const priority =
            people.aheadPriority?.(
              place.deck,
              [place.x, place.y],
              isVisible,
            ) ?? (isVisible ? 1 : 100);
          void dress(one, now.stop, priority);
        }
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
