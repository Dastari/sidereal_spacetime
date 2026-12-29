import { attachCaptains } from "../station-people/captains";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import type { Ray } from "@babylonjs/core/Culling/ray";
import { type Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { stationDip } from "@sidereal/sim/station-failing-power";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationView } from "../station/station-view";
import { shopNpc } from "@sidereal/content/npcs";
import { stationThingId } from "@sidereal/content/station-things";
import {
  createStationPeople,
  type PeopleFrame,
} from "../station-people/people";
import { NOTICE_ROOM_M } from "../station-people/mind";
import { createLeaving } from "../station-people/leaving";
import { attachStationPosts } from "../station-people/posts";
import { attachStationVisitors } from "../station-people/visitors";
import { createShopGoods } from "./goods";
import type { StationInspectModel } from "../station/inspect-model";

/** What is left of a good. */
export interface ShopStock {
  shopId: string;
  definitionId: string;
  left: number;
}

/** What the player bought last, once the server has said yes. */
export interface ShopPurchase {
  shopId: string;
  /** Goes up with every purchase, from 0 before the first. */
  count: number;
}

/**
 * The goods of every shop on the station the player walks in. A shop is filled
 * when its room first comes into view and then hides and shows with the room.
 * When the room is released, far from the player, the goods go with it; a shop
 * that was seen before is filled again as soon as its room is built.
 * Attach before the view's first `update`, so every cut wall is heard of.
 */
export function attachStationShops(
  scene: Scene,
  view: StationView,
  docked?: (berthId: string) => boolean,
) {
  const { plan } = view.station;
  const goods = createShopGoods(scene, (shop) => shopNpc(shop, plan)!.look);
  const shops = STATION_SHOPS.flatMap((shop) => {
    const layout =
      shop.planId === plan.id ? shopLayout(view.station, shop) : undefined;
    const wing = plan.wings.find((w) => w.id === layout?.wing);
    // A kiosk without a shell is a closed box: nothing to put in it.
    return layout && wing && ("room" in shop.place || layout.displays.length)
      ? [{ shop, layout, wing, room: layout.rooms[0]! }]
      : [];
  });
  /** By shop: a hall can have a kiosk besides its own counter. */
  const shown = new Map<string, ReturnType<typeof goods.show>>();
  const low = new Map<
    string,
    { normal: readonly [number, number]; low: boolean }[]
  >();
  let stock: readonly ShopStock[] = [];
  let own: string | undefined;
  const leftIn = (shopId: string) =>
    new Map(
      stock
        .filter((row) => row.shopId === shopId)
        .map((row) => [row.definitionId, row.left]),
    );

  const seen = new Set<string>();
  function fill({ shop, layout, wing, room: id }: (typeof shops)[number]) {
    const room = view.rooms.node(id);
    if (!room || shown.has(shop.id)) return;
    seen.add(shop.id);
    const frame = new TransformNode(`shop-wing:${shop.id}`, scene);
    frame.parent = room;
    frame.position.set(wing.origin[0], 0, -wing.origin[1]);
    frame.rotation.y = (wing.angleDeg * Math.PI) / 180;
    // Plain furniture only where the station has none of its own.
    const made = goods.show(layout, frame, { pieces: true, keeper: shop });
    made.stock(leftIn(shop.id));
    for (const wall of low.get(id) ?? [])
      made.setWallLow(wall.normal, wall.low);
    shown.set(shop.id, made);
    frame.onDisposeObservable.addOnce(() => {
      made.dispose();
      shown.delete(shop.id);
    });
  }

  const stop = [
    view.rooms.onVisible((rooms) => {
      for (const shop of shops) if (rooms.has(shop.room)) fill(shop);
    }),
    view.rooms.onCut((id, normal, isLow) => {
      const here = shops.filter((s) => s.room === id);
      if (!here.length) return;
      const [x, y] = stationToWing(
        { ...here[0]!.wing, origin: [0, 0] },
        normal,
      );
      const walls = low.get(id) ?? [];
      low.set(id, [
        ...walls.filter((w) => w.normal[0] * x + w.normal[1] * y < 0.99),
        { normal: [x, y], low: isLow },
      ]);
      for (const { shop } of here)
        shown.get(shop.id)?.setWallLow([x, y], isLow);
    }),
  ];
  const people = createStationPeople(
    (room) => view.rooms.node(room),
    createLeaving(view.station),
  );
  // Let station NPCs skip pose updates and frustum-cull cleanly when no camera
  // or world screen can see them. Pad local mesh bounds so raised arms/gestures
  // stay inside the box without forcing alwaysSelectAsActiveMesh.
  const paddedMeshes = new WeakSet<Mesh>();
  const enableLivingBodyCulling = <
    T extends { crew: { setCullable(v: boolean): void; modelScale: number }; meshes: readonly Mesh[] },
  >(
    body: T | undefined,
  ): T | undefined => {
    if (!body) return body;
    body.crew.setCullable(true);
    const invScale = 1 / (body.crew.modelScale || 1);
    const padXZ = 1.0 * invScale;
    const padDown = 0.25 * invScale;
    const padUp = 0.65 * invScale;
    for (const mesh of body.meshes) {
      if (!mesh.alwaysSelectAsActiveMesh || paddedMeshes.has(mesh)) continue;
      paddedMeshes.add(mesh);
      const box = mesh.getBoundingInfo().boundingBox;
      mesh.setBoundingInfo(
        new BoundingInfo(
          new Vector3(
            box.minimum.x - padXZ,
            box.minimum.y - padDown,
            box.minimum.z - padXZ,
          ),
          new Vector3(
            box.maximum.x + padXZ,
            box.maximum.y + padUp,
            box.maximum.z + padXZ,
          ),
        ),
      );
      mesh.alwaysSelectAsActiveMesh = false;
    }
    return body;
  };
  const keepers: typeof goods.keepers = {
    ...goods.keepers,
    wake: (look, wanted) =>
      goods.keepers.wake(look, wanted).then(enableLivingBodyCulling),
  };
  /** Those without a counter. */
  const posts = attachStationPosts(scene, view, people, keepers);
  const visitors = attachStationVisitors(
    scene,
    view,
    people,
    keepers,
    docked,
  );
  /** Who sold something to the player since the last frame. */
  const sold = new Set<string>();
  let purchases: number | undefined;
  /** Behind the counter of each shop, where people see them. */
  const staff = shops.flatMap(({ shop, layout, wing, room }) =>
    layout.pieces
      .filter((piece) => piece.kind === "keeper")
      .slice(0, 1)
      .map((piece) => {
        const at = wingToStation(wing, piece.at),
          turn = (piece.rotationDeg * Math.PI) / 180,
          front = wingToStation({ ...wing, origin: [0, 0] }, [
            Math.sin(turn),
            -Math.cos(turn),
          ]),
          npc = shopNpc(shop, plan)!,
          counter = layout.pieces.find(({ kind }) => kind === "counter");
        stop.push(
          people.add({
            npc,
            still: () => shown.get(shop.id)?.keeper(),
            wake: (wanted) => keepers.wake(npc.look, wanted),
            room,
            noticeM: "room" in shop.place ? NOTICE_ROOM_M : undefined,
            deck: layout.deck,
            at,
            front,
            post: counter
              ? {
                  counter: {
                    topM: counter.size[2],
                    gapM:
                      // Only the way ahead counts: they stand aside of stools.
                      Math.abs(
                        (counter.at[0] - piece.at[0]) * Math.sin(turn) -
                          (counter.at[1] - piece.at[1]) * Math.cos(turn),
                      ) -
                      counter.size[1] / 2,
                  },
                }
              : {},
          }),
        );
        return {
          id: shop.id,
          npc: npc.id,
          /** The kiosk around them, as a thing of the station. */
          kiosk:
            "fixture" in shop.place
              ? stationThingId("fixture", shop.place.fixture)
              : undefined,
          piece: piece.id,
          room,
          deck: layout.deck,
          get x() {
            return people.place(npc.id)?.[0] ?? at[0];
          },
          get y() {
            return people.place(npc.id)?.[1] ?? at[1];
          },
        };
      }),
  );
  staff.push(...posts.staff);
  const captains = attachCaptains(view, people, keepers, staff);
  // A camera needs just the still figure, never the goods, stock or moving body.
  // The remote room is disposed before it can become a walking room.
  const dressed = new WeakSet<TransformNode>();
  return {
    staff,
    captains: captains.update,
    forCamera(id: string) {
      const room = view.rooms.node(id);
      if (!room || view.rooms.visible.has(id) || dressed.has(room)) return;
      dressed.add(room);
      for (const { shop, layout, wing, room: place } of shops) {
        if (place !== id || shown.has(shop.id)) continue;
        const piece = layout.pieces.find((p) => p.kind === "keeper");
        if (!piece) continue;
        void goods.keepers
          .pose(`shop-keeper:${shop.id}`, shopNpc(shop, plan)!.look)
          .then((body) => {
            if (!body) return;
            if (room.isDisposed()) return body.dispose();
            const [x, y] = wingToStation(wing, piece.at);
            body.parent = room;
            body.position.set(x, 0, -y);
            body.rotation.y =
              ((wing.angleDeg + piece.rotationDeg) * Math.PI) / 180;
          });
      }
    },
    /** Somebody behind a counter or at a post as drawn now, or undefined; `front` looks the
     * way of its -Z. */
    person(shopId: string) {
      const npc = staff.find(({ id }) => id === shopId)?.npc,
        alive = npc ? people.body(npc) : undefined,
        still =
          shown.get(shopId)?.keeper() ??
          posts.still(shopId) ??
          captains.still(shopId);
      if (alive)
        return { meshes: alive.meshes, front: alive.crew.root, turned: false };
      return (
        still && {
          meshes: still
            .getChildMeshes(false)
            .filter((mesh): mesh is Mesh => mesh instanceof Mesh),
          front: still,
          turned: true,
        }
      );
    },
    /** After `look`: the people behind the counters go on with their day. */
    live(frame: Omit<PeopleFrame, "visible" | "sold" | "dip">) {
      const dip = stationDip(plan, frame.sharedMs);
      const shift = posts.shift(
        frame.sharedMs,
        !!frame.escape,
        frame.reducedMotion,
      );
      const moved = visitors.follow(frame.sharedMs, !!frame.escape);
      const changed = people.update({
        ...frame,
        visible: view.rooms.visible,
        sold,
        ...(dip && dip.at > 0.8 && dip.at < 4 && { dip: dip.n }),
      });
      sold.clear();
      return changed || moved || shift;
    },
    speech: people.speech,
    heads: people.heads,
    faces: people.faces,
    hold: people.hold,
    tell: people.tell,
    /** After the view's own `update`: where the player stands now. */
    look(deck: number, player: StationPoint) {
      // In a doorway somebody still belongs to the room they come from.
      own = view.station.roomAt(deck, ...player)?.id ?? own;
      posts.look();
      for (const entry of shops) {
        const { shop, wing, room } = entry;
        if (seen.has(shop.id)) fill(entry);
        if (view.rooms.visible.has(room))
          shown.get(shop.id)?.look(stationToWing(wing, player), own === room);
      }
    },
    /** The last thing the player bought. Shelves cannot tell that: they show
     * what anybody bought, and all of it at once when one walks in. */
    bought(last: ShopPurchase) {
      const before = purchases;
      purchases = last.count;
      // The first one read is from before this station was drawn.
      if (before === undefined || before === last.count) return;
      const npc = staff.find(({ id }) => id === last.shopId)?.npc;
      if (npc) sold.add(npc);
    },
    /** What is on the shelves, from the server's rows. */
    stock(rows: readonly ShopStock[]) {
      if (rows === stock) return;
      stock = rows;
      for (const [id, made] of shown) made.stock(leftIn(id));
    },
    ready: () => Promise.all([...shown.values()].map((s) => s.ready())),
    /** Closest visible shop display good along `ray` (`shop:<shopId>|<displayId>`). */
    pickGood(ray: Ray, maxAt: number): { id: string; at: number } | undefined {
      let best: { id: string; at: number } | undefined;
      let limit = maxAt;
      for (const { shop, room } of shops) {
        if (!view.rooms.visible.has(room)) continue;
        const hit = shown.get(shop.id)?.pick(ray, limit);
        if (hit) {
          limit = hit.at;
          best = { id: `shop:${shop.id}|${hit.displayId}`, at: hit.at };
        }
      }
      return best;
    },
    /** Outline & portrait geometry of a visible shop display good. */
    goodModel(id: string, into: Matrix): StationInspectModel | undefined {
      if (!id.startsWith("shop:")) return undefined;
      const cut = id.indexOf("|", 5);
      if (cut < 0) return undefined;
      const shopId = id.slice(5, cut),
        displayId = id.slice(cut + 1);
      const entry = shops.find((s) => s.shop.id === shopId);
      if (!entry || !view.rooms.visible.has(entry.room)) return undefined;
      return shown.get(shopId)?.displayModel(displayId, into);
    },
    dispose() {
      for (const off of stop) off();
      captains.dispose();
      posts.dispose();
      visitors.dispose();
      people.dispose();
      for (const made of [...shown.values()]) made.dispose();
      goods.dispose();
    },
  };
}
