import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationView } from "../station/station-view";
import { createShopGoods } from "./goods";

/** What is left of a good that is not at a full shelf. */
export interface ShopStock {
  shopId: string;
  definitionId: string;
  left: number;
}

/**
 * The goods of every shop on the station the player walks in. A shop is filled
 * when its room first comes into view and then hides and shows with the room.
 * When the room is released, far from the player, the goods go with it; a shop
 * that was seen before is filled again as soon as its room is built.
 * Attach before the view's first `update`, so every cut wall is heard of.
 */
export function attachStationShops(scene: Scene, view: StationView) {
  const { plan } = view.station;
  const goods = createShopGoods(scene);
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
  /** Behind the counter of each shop, where people see them. */
  const staff = shops.flatMap(({ shop, layout, wing, room }) =>
    layout.pieces
      .filter((piece) => piece.kind === "keeper")
      .slice(0, 1)
      .map((piece) => {
        const [x, y] = wingToStation(wing, piece.at);
        return { id: shop.id, piece: piece.id, room, deck: layout.deck, x, y };
      }),
  );
  return {
    staff,
    /** Somebody behind a counter as drawn now, or undefined. */
    person(shopId: string) {
      const piece = staff.find(({ id }) => id === shopId)?.piece,
        group = shown
          .get(shopId)
          ?.root.getChildTransformNodes(true)
          .find(({ name }) => name === `shop-group:${piece}`);
      return group
        ?.getChildMeshes(false)
        .filter((mesh): mesh is Mesh => mesh instanceof Mesh);
    },
    /** After the view's own `update`: where the player stands now. */
    look(deck: number, player: StationPoint) {
      // In a doorway somebody still belongs to the room they come from.
      own = view.station.roomAt(deck, ...player)?.id ?? own;
      for (const entry of shops) {
        const { shop, wing, room } = entry;
        if (seen.has(shop.id)) fill(entry);
        if (view.rooms.visible.has(room))
          shown.get(shop.id)?.look(stationToWing(wing, player), own === room);
      }
    },
    /** Shelves that are not full, from the server's rows. */
    stock(rows: readonly ShopStock[]) {
      if (rows === stock) return;
      stock = rows;
      for (const [id, made] of shown) made.stock(leftIn(id));
    },
    ready: () => Promise.all([...shown.values()].map((s) => s.ready())),
    dispose() {
      for (const off of stop) off();
      for (const made of [...shown.values()]) made.dispose();
      goods.dispose();
    },
  };
}
