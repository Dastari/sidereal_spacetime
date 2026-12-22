import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { stationToWing } from "@sidereal/sim/station-structure";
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
 * Attach before the view's first `update`, so every cut wall is heard of.
 */
export function attachStationShops(scene: Scene, view: StationView) {
  const { plan } = view.station;
  const goods = createShopGoods(scene);
  const byRoom = new Map(
    STATION_SHOPS.flatMap((shop) => {
      const layout =
        shop.planId === plan.id && "room" in shop.place
          ? shopLayout(plan, shop)
          : undefined;
      const wing = plan.wings.find((w) => w.id === layout?.wing);
      return layout && wing
        ? [[layout.rooms[0]!, { shop, layout, wing }] as const]
        : [];
    }),
  );
  const shown = new Map<string, ReturnType<typeof goods.show>>();
  const low = new Map<
    string,
    { normal: readonly [number, number]; low: boolean }[]
  >();
  let stock: readonly ShopStock[] = [];
  const leftIn = (shopId: string) =>
    new Map(
      stock
        .filter((row) => row.shopId === shopId)
        .map((row) => [row.definitionId, row.left]),
    );

  const stop = [
    view.rooms.onVisible((rooms) => {
      for (const id of rooms) {
        const here = byRoom.get(id),
          room = view.rooms.node(id);
        if (!here || !room || shown.has(id)) continue;
        const { shop, layout, wing } = here;
        const frame = new TransformNode(`shop-wing:${shop.id}`, scene);
        frame.parent = room;
        frame.position.set(wing.origin[0], 0, -wing.origin[1]);
        frame.rotation.y = (wing.angleDeg * Math.PI) / 180;
        // Plain furniture until the furnish lane's pieces stand here.
        const made = goods.show(layout, frame, { pieces: true, keeper: shop });
        made.stock(leftIn(shop.id));
        for (const wall of low.get(id) ?? [])
          made.setWallLow(wall.normal, wall.low);
        shown.set(id, made);
      }
    }),
    view.rooms.onCut((id, normal, isLow) => {
      const here = byRoom.get(id);
      if (!here) return;
      const [x, y] = stationToWing({ ...here.wing, origin: [0, 0] }, normal);
      const walls = low.get(id) ?? [];
      low.set(id, [
        ...walls.filter((w) => w.normal[0] * x + w.normal[1] * y < 0.99),
        { normal: [x, y], low: isLow },
      ]);
      shown.get(id)?.setWallLow([x, y], isLow);
    }),
  ];
  return {
    /** Shelves that are not full, from the server's rows. */
    stock(rows: readonly ShopStock[]) {
      if (rows === stock) return;
      stock = rows;
      for (const [id, made] of shown)
        made.stock(leftIn(byRoom.get(id)!.shop.id));
    },
    ready: () => Promise.all([...shown.values()].map((s) => s.ready())),
    dispose() {
      for (const off of stop) off();
      for (const made of shown.values()) made.dispose();
      goods.dispose();
    },
  };
}
