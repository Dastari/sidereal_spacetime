import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { type NpcProfile, npcProfile } from "@sidereal/content/npcs";
import type { StationView } from "../station/station-view";
import type { createShopKeepers } from "../station-shops/keeper";
import type { StationPeople } from "./people";

export interface CaptainSpot {
  npcId: string;
  stationId: string;
  deck: number;
  room: string;
  x: number;
  y: number;
}
/** Unlike permanent posts, visitors can disappear while the room is still
 * drawn. Drop their body and pick target immediately on loss of sight. */
export function attachCaptains(
  view: StationView,
  people: StationPeople,
  bodies: ReturnType<typeof createShopKeepers>,
  staff: {
    id: string;
    npc: string;
    room: string;
    deck: number;
    x: number;
    y: number;
    piece: string;
    kiosk: string | undefined;
  }[],
) {
  const here = new Map<
    string,
    {
      spot: CaptainSpot;
      look: NpcProfile["look"];
      body?: TransformNode;
      off: () => void;
      room: TransformNode;
    }
  >();
  let gone = false;
  function releaseBody(
    body: TransformNode | undefined,
    look: NpcProfile["look"],
  ) {
    if (!body || body.isDisposed()) return;
    if (!gone && bodies.parkStill) bodies.parkStill(body, look);
    else body.dispose();
  }
  function remove(id: string) {
    const old = here.get(id);
    if (!old) return;
    old.off();
    releaseBody(old.body, old.look);
    here.delete(id);
    const index = staff.findIndex((p) => p.id === id);
    if (index !== -1) staff.splice(index, 1);
  }
  return {
    still: (id: string) => here.get(id)?.body,
    update(rows: readonly CaptainSpot[]) {
      for (const [id, { spot, room }] of here) {
        if (
          room.isDisposed() ||
          !rows.some(
            (r) =>
              r.npcId === id &&
              r.room === spot.room &&
              r.x === spot.x &&
              r.y === spot.y,
          )
        )
          remove(id);
      }
      for (const spot of rows) {
        const { npcId: id, x, y, deck } = spot;
        if (here.has(id) || !view.rooms.visible.has(spot.room)) continue;
        const room = view.rooms.node(spot.room),
          npc = npcProfile(id);
        if (!room || !npc) continue;
        const off = people.add({
          npc,
          room: spot.room,
          deck,
          at: [x, y],
          front: [0, 1],
          post: {},
          still: () => here.get(id)?.body,
          wake: (wanted) => bodies.wake(npc.look, wanted),
        });
        here.set(id, { spot, look: npc.look, off, room });
        staff.push({
          id,
          npc: id,
          piece: id,
          kiosk: undefined,
          x,
          y,
          room: spot.room,
          deck,
        });
        void bodies.pose(id, npc.look).then((body) => {
          const one = here.get(id);
          if (!body) return;
          if (!one || one.off !== off || room.isDisposed()) {
            releaseBody(body, npc.look);
            return;
          }
          body.parent = room;
          body.position.set(x, 0, -y);
          body.rotation.y = Math.PI;
          one.body = body;
        });
      }
    },
    dispose() {
      gone = true;
      for (const id of here.keys()) remove(id);
    },
  };
}
