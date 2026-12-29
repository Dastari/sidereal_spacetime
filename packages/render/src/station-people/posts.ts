/**
 * The people of a station without a shop (#877): guards and dock staff.
 * Like shopkeepers they are drawn still, stand or sit in the node of their room
 * and get a moving body from `people.ts` when the player is near.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { npcId, postNpc } from "@sidereal/content/npcs";
import { npcPlaces } from "@sidereal/sim/npc-places";
import {
  onCameraShift,
  stationPostPlace,
  stationPosts,
} from "@sidereal/sim/station-posts";
import { stationSeatPresentation } from "../crew/seat-presentation";
import type { StationView } from "../station/station-view";
import type { createShopKeepers } from "../station-shops/keeper";
import type { StationPeople } from "./people";

/** How much higher the chest of a sleeper goes, and the pace of it. */
const BREATH = 0.02,
  BREATH_MS = 750,
  /** Park still bodies out of unseen rooms before the room node lingers out (10 s). */
  STILL_PARK_MS = 5000;

export function attachStationPosts(
  scene: Scene,
  view: StationView,
  people: Pick<StationPeople, "add" | "place"> &
    Partial<Pick<StationPeople, "aheadPriority" | "upcoming">>,
  bodies: Pick<ReturnType<typeof createShopKeepers>, "pose" | "wake"> &
    Partial<Pick<ReturnType<typeof createShopKeepers>, "prewarm" | "parkStill">>,
) {
  const { station, rooms } = view;
  const posts = stationPosts(station.plan).flatMap((post) => {
    // Who has a round does not stay where they are (visitors.ts).
    if (post.round) return [];
    const place = stationPostPlace(station, post);
    if (!place) return [];
    const seat = place.seated
      ? stationSeatPresentation(station, place.deck, place.x, place.y)?.use
      : undefined;
    return [
      {
        post,
        place,
        seat,
        npc: postNpc(post, station.plan)!,
        still: undefined as Still,
        unseenSince: undefined as number | undefined,
      },
    ];
  });
  type One = (typeof posts)[number];
  /** Dressing, or in their place. */
  const filled = new Set<One>(),
    seen = new Set<One>(),
    parked = new Set<One>(),
    postNpcIds = new Set(posts.map((p) => p.npc.id)),
    prewarmed = new Set<string>();
  let gone = false;

  function releaseStill(one: One, node: TransformNode) {
    if (!gone && bodies.parkStill) {
      bodies.parkStill(node, one.npc.look, one.seat, one.post.asleep);
    } else if (!node.isDisposed()) {
      node.dispose();
    }
  }

  async function fill(one: One, priority = 0) {
    const room = rooms.node(one.place.room);
    if (!room || filled.has(one)) return;
    filled.add(one);
    if (priority < 45) seen.add(one);
    room.onDisposeObservable.addOnce(() => {
      filled.delete(one);
      parked.delete(one);
      one.still = undefined;
      one.unseenSince = undefined;
    });
    const node = await bodies.pose(
      `station-post:${one.post.id}`,
      one.npc.look,
      one.seat,
      one.post.asleep,
      {
        priority,
        wanted: () => !gone && !room.isDisposed(),
      },
    );
    if (!node) {
      if (!room.isDisposed()) filled.delete(one);
      return;
    }
    // The room went while they dressed; park for reuse or dispose on teardown.
    if (gone || room.isDisposed()) {
      releaseStill(one, node);
      return;
    }
    const { x, y, facing } = one.place;
    node.parent = room;
    node.position.set(x, 0, -y);
    node.rotation.y = facing + Math.PI;
    one.still = node;
    one.unseenSince = rooms.visible.has(one.place.room)
      ? undefined
      : performance.now();
  }

  const stop = [
    rooms.onVisible((visible) => {
      const candidates: { one: One; priority: number }[] = [];
      for (const one of posts) {
        if (!visible.has(one.place.room)) continue;
        one.unseenSince = undefined;
        parked.delete(one);
        if (filled.has(one)) continue;
        candidates.push({
          one,
          priority:
            people.aheadPriority?.(
              one.place.deck,
              [one.place.x, one.place.y],
              true,
            ) ?? 1,
        });
      }
      candidates.sort((a, b) => a.priority - b.priority);
      for (const { one, priority } of candidates) void fill(one, priority);
    }),
    ...posts.map((one) => {
      const { post, place, npc, seat } = one;
      // Keep the operator facing the screen, without ambient turns toward passers-by.
      if (post.cameraDesk || post.asleep) return () => {};
      return people.add({
        npc,
        still: () => (one.still?.isDisposed() ? undefined : one.still),
        wake: (wanted) => bodies.wake(npc.look, wanted),
        room: place.room,
        deck: place.deck,
        at: [place.x, place.y],
        front: [-Math.sin(place.facing), Math.cos(place.facing)],
        post: { seat },
        mate: post.mate && npcId(post.planId, post.mate),
      });
    }),
  ];
  const talks = npcPlaces(station);
  return {
    /** Who can be talked with, as a thing of the station that one can point at. */
    staff: posts
      .filter(({ npc }) => talks.has(npc.id))
      .map(({ post, place, npc }) => ({
        id: post.id,
        npc: npc.id,
        kiosk: undefined,
        piece: post.id,
        room: place.room,
        deck: place.deck,
        get x() {
          return people.place(npc.id)?.[0] ?? place.x;
        },
        get y() {
          return people.place(npc.id)?.[1] ?? place.y;
        },
      })),
    /** `still`: no motion wanted. */
    shift(ms: number, evacuating: boolean, still = false) {
      let changed = false;
      for (const one of filled) {
        // The chest of a sleeper goes up and down, the bed under it does not.
        if (one.post.asleep && one.still && rooms.visible.has(one.place.room)) {
          const breath = still ? 1 : 1 + BREATH * Math.sin(ms / BREATH_MS);
          if (one.still.scaling.y !== breath) {
            one.still.scaling.y = breath;
            changed = true;
          }
        }
        if ((one.post.cameraDesk || one.post.asleep) && one.still) {
          const seated =
            !evacuating && (!!one.post.asleep || onCameraShift(ms));
          if (one.still.isEnabled(false) !== seated) {
            one.still.setEnabled(seated);
            changed = true;
          }
        }
      }
      return changed;
    },
    still: (id: string) => posts.find(({ post }) => post.id === id)?.still,
    /** Dress posts in built ahead rooms (prioritized by walking direction),
     * park still bodies out of long-unseen rooms for reuse, and pre-warm
     * shopkeepers before their door opens. */
    look() {
      const now = performance.now();
      const aheadPosts: { one: One; priority: number }[] = [];
      for (const one of posts) {
        const isVisible = rooms.visible.has(one.place.room);
        if (one.still && !one.still.isDisposed()) {
          if (isVisible) {
            one.unseenSince = undefined;
            parked.delete(one);
          } else if (bodies.parkStill) {
            if (one.unseenSince === undefined) {
              one.unseenSince = now;
            } else if (now - one.unseenSince >= STILL_PARK_MS) {
              const node = one.still;
              one.still = undefined;
              one.unseenSince = undefined;
              filled.delete(one);
              parked.add(one);
              releaseStill(one, node);
            }
          }
        }
        if (filled.has(one)) continue;
        const room = rooms.node(one.place.room);
        if (!room || room.isDisposed()) continue;
        // Skip re-filling rooms that were already seen or parked while unseen.
        if (!isVisible && (seen.has(one) || parked.has(one))) continue;
        const priority =
          people.aheadPriority?.(
            one.place.deck,
            [one.place.x, one.place.y],
            isVisible,
          ) ?? (isVisible ? 1 : 100);
        aheadPosts.push({ one, priority });
      }
      if (aheadPosts.length) {
        aheadPosts.sort((a, b) => a.priority - b.priority);
        for (const { one, priority } of aheadPosts) void fill(one, priority);
      }
      if (bodies.prewarm && people.upcoming) {
        let queued = 0;
        for (const { spot, priority } of people.upcoming(
          (roomId) => {
            const n = rooms.node(roomId);
            return !!n && !n.isDisposed();
          },
          rooms.visible,
        )) {
          if (spot.free) continue;
          if (postNpcIds.has(spot.npc.id)) {
            const post = posts.find((p) => p.npc.id === spot.npc.id);
            if (!post || filled.has(post)) continue;
          }
          if (prewarmed.has(spot.npc.id)) continue;
          prewarmed.add(spot.npc.id);
          void bodies
            .prewarm(
              spot.npc.look,
              spot.post.seat,
              priority,
              () => !gone,
            )
            .catch(() => {
              prewarmed.delete(spot.npc.id);
            });
          if (++queued >= 6) break;
        }
      }
    },
    dispose() {
      gone = true;
      for (const off of stop) off();
    },
  };
}
type Still = TransformNode | undefined;
