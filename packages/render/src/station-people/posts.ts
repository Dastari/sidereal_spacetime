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
  BREATH_MS = 750;

export function attachStationPosts(
  scene: Scene,
  view: StationView,
  people: Pick<StationPeople, "add" | "place">,
  bodies: Pick<ReturnType<typeof createShopKeepers>, "pose" | "wake">,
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
    seen = new Set<One>();
  let gone = false;

  async function fill(one: One) {
    const room = rooms.node(one.place.room);
    if (!room || filled.has(one)) return;
    filled.add(one);
    seen.add(one);
    room.onDisposeObservable.addOnce(() => {
      filled.delete(one);
      one.still = undefined;
    });
    const node = await bodies.pose(
      `station-post:${one.post.id}`,
      one.npc.look,
      one.seat,
      one.post.asleep,
    );
    if (!node) return;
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
      for (const one of posts) if (visible.has(one.place.room)) void fill(one);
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
    /** Rooms that were let go and built again have their people back. */
    look() {
      for (const one of seen) void fill(one);
    },
    dispose() {
      gone = true;
      for (const off of stop) off();
    },
  };
}
type Still = TransformNode | undefined;
