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
import { canPreparePeopleAhead } from "./people-budget";

/** How much higher the chest of a sleeper goes, and the pace of it. */
const BREATH = 0.02,
  BREATH_MS = 750;

export function attachStationPosts(
  scene: Scene,
  view: StationView,
  people: Pick<StationPeople, "add" | "place"> &
    Partial<Pick<StationPeople, "aheadPriority" | "upcoming">>,
  bodies: Pick<ReturnType<typeof createShopKeepers>, "pose" | "wake"> &
    Partial<Pick<ReturnType<typeof createShopKeepers>, "prewarm" | "isBusy">>,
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
      },
    ];
  });
  type One = (typeof posts)[number];
  /** Dressing, or in their place. */
  const filled = new Set<One>(),
    postNpcIds = new Set(posts.map((p) => p.npc.id)),
    prewarmed = new Set<string>();
  let gone = false;

  async function fill(one: One, priority = 0) {
    const room = rooms.node(one.place.room);
    if (!room || filled.has(one)) return;
    filled.add(one);
    room.onDisposeObservable.addOnce(() => {
      filled.delete(one);
      one.still = undefined;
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
    // The room went while they dressed; a new one asks again.
    if (gone || room.isDisposed()) return node.dispose();
    const { x, y, facing } = one.place;
    node.parent = room;
    node.position.set(x, 0, -y);
    node.rotation.y = facing + Math.PI;
    one.still = node;
  }

  const stop = [
    rooms.onVisible((visible) => {
      const candidates: { one: One; priority: number }[] = [];
      for (const one of posts) {
        if (!visible.has(one.place.room) || filled.has(one)) continue;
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
    /**
     * Dress visible posts immediately, and when budgets allow (never under
     * loading cover, never within 5 s of a view change, never on Low quality /
     * phones), prepare at most ONE person from ONE room ahead of the walking
     * direction while the queue is idle.
     */
    look() {
      // Visible rooms always proceed immediately.
      for (const one of posts) {
        if (filled.has(one) || !rooms.visible.has(one.place.room)) continue;
        const room = rooms.node(one.place.room);
        if (!room || room.isDisposed()) continue;
        const priority =
          people.aheadPriority?.(
            one.place.deck,
            [one.place.x, one.place.y],
            true,
          ) ?? 1;
        void fill(one, priority);
      }
      // Background ahead-of-walking preparation: strictly gated by existing
      // budgets (`shaderBudget` / `viewCalm` / `build-budget`), at most ONE
      // person in work and ONE room ahead.
      if (!canPreparePeopleAhead(scene) || bodies.isBusy?.()) return;

      if (!bodies.prewarm) return;
      const roomBuilt = (roomId: string) => {
        const n = rooms.node(roomId);
        return !!n && !n.isDisposed();
      };
      // Pick the single highest-priority unopened person (which selects the
      // single closest room ahead in the walking direction) and prewarm only
      // their outfit/still cache entry so visible rooms always take priority.
      let best:
        | {
            npcId: string;
            look: One["npc"]["look"];
            seat: One["seat"];
            asleep: boolean;
            priority: number;
          }
        | undefined;
      for (const one of posts) {
        if (
          filled.has(one) ||
          prewarmed.has(one.npc.id) ||
          rooms.visible.has(one.place.room)
        )
          continue;
        if (!roomBuilt(one.place.room)) continue;
        const priority =
          people.aheadPriority?.(
            one.place.deck,
            [one.place.x, one.place.y],
            false,
          ) ?? 100;
        if (!best || priority < best.priority) {
          best = {
            npcId: one.npc.id,
            look: one.npc.look,
            seat: one.seat,
            asleep: !!one.post.asleep,
            priority,
          };
        }
      }
      if (people.upcoming) {
        for (const { spot, priority } of people.upcoming(
          roomBuilt,
          rooms.visible,
        )) {
          if (spot.free || prewarmed.has(spot.npc.id)) continue;
          if (postNpcIds.has(spot.npc.id)) {
            const post = posts.find((p) => p.npc.id === spot.npc.id);
            if (!post || filled.has(post)) continue;
          }
          if (!best || priority < best.priority) {
            best = {
              npcId: spot.npc.id,
              look: spot.npc.look,
              seat: spot.post.seat,
              asleep: false,
              priority,
            };
          }
          // `upcoming` is sorted by priority; first eligible is the best room ahead.
          break;
        }
      }
      if (!best) return;
      const npcIdKey = best.npcId;
      prewarmed.add(npcIdKey);
      void bodies
        .prewarm(best.look, best.seat, best.priority, () => !gone, best.asleep)
        .catch(() => {
          prewarmed.delete(npcIdKey);
        });
    },
    dispose() {
      gone = true;
      for (const off of stop) off();
    },
  };
}
type Still = TransformNode | undefined;
