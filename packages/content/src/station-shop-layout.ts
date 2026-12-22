import type { StationPlan, StationPoint } from "./station-plan";
import { inventoryDefinition } from "./inventory";
import { shipPart } from "./ship-part-items";
import { shopOffers, type ShopOffer, type StationShop } from "./station-shops";

/**
 * Where a shop's furniture and goods stand, worked out from the room and front
 * opening in the plan. Nothing here is typed by hand for one room, so a changed
 * or new room gets a working shop. Points are in the wing frame, metres.
 */
export type ShopPieceKind =
  | "counter"
  | "wall-case"
  | "island"
  | "plinth"
  | "shelf"
  | "stand"
  | "kiosk"
  | "keeper";
/** A free box on a piece where one good stands: the kit's `goods.<n>` socket. */
export interface ShopSlot {
  /** Bottom centre of the box from the middle of the piece, metres. */
  at: StationPoint;
  heightM: number;
  /** 180 on the far side of an island. */
  turnDeg: 0 | 180;
  /** Along the piece, up, and out towards the customer. */
  box: readonly [number, number, number];
  /** Long guns stand on end in a case; everything else lies or stands flat. */
  hold: "upright" | "flat";
}
const slot = (
  x: number,
  y: number,
  heightM: number,
  box: ShopSlot["box"],
  more: Partial<ShopSlot> = {},
): ShopSlot => ({
  at: [x, y],
  heightM,
  box,
  turnDeg: 0,
  hold: "flat",
  ...more,
});
const BAY = [0.85, 0.36, 0.42] as const,
  SHELF = [0.58, 0.55, 0.42] as const;
/**
 * The furniture that carries goods: width, depth, height and slots. Slots count
 * from 1, left to right as the customer sees them, top row first. This table is
 * what the station kit's models are built to.
 */
export const SHOP_PIECE_SLOTS: Readonly<
  Partial<
    Record<
      ShopPieceKind,
      { size: [number, number, number]; slots: readonly ShopSlot[] }
    >
  >
> = {
  "wall-case": {
    size: [1, 0.6, 2.4],
    slots: [slot(0, -0.05, 0.55, [0.86, 1.45, 0.35], { hold: "upright" })],
  },
  // Four bays a side, two shelves a bay; the near side comes first.
  island: {
    size: [4.8, 1.4, 1.25],
    slots: ([0, 180] as const).flatMap((turnDeg) =>
      [0.68, 0.2].flatMap((height) =>
        [-1.65, -0.55, 0.55, 1.65].map((x) =>
          slot(turnDeg ? -x : x, turnDeg ? 0.45 : -0.45, height, BAY, {
            turnDeg,
          }),
        ),
      ),
    ),
  },
  shelf: {
    size: [2, 0.6, 2.4],
    slots: [1.65, 1, 0.35].flatMap((height) =>
      [-0.65, 0, 0.65].map((x) => slot(x, -0.05, height, SHELF)),
    ),
  },
  // A low floor plate for one engine, reactor or ship gun at its real size.
  plinth: {
    size: [3, 2.2, 0.25],
    slots: [slot(0, 0, 0.25, [2.8, 2, 2])],
  },
  stand: {
    size: [0.9, 0.9, 0.9],
    slots: [slot(0, 0, 0.9, [0.8, 0.8, 0.8])],
  },
};
export interface ShopPiece {
  id: string;
  kind: ShopPieceKind;
  at: StationPoint;
  /** Turn of the piece; 0 means its customer side looks to -Y. */
  rotationDeg: number;
  /** Width along the front, depth, height. */
  size: [number, number, number];
}
/** A good on show that a person can walk up to and buy. */
export interface ShopDisplay {
  id: string;
  piece: string;
  /** Slot on that piece, matching the kit's `goods.<n>` sockets. */
  slot: number;
  definitionId: string;
  at: StationPoint;
  heightM: number;
  rotationDeg: number;
  box: ShopSlot["box"];
  hold: ShopSlot["hold"];
}
/**
 * A place at a counter where a person is served. A counter can have several,
 * each with its own service and window, for example Permits beside Crew Services.
 */
export interface ServiceDesk {
  id: string;
  piece: string;
  service: string;
  label: string;
  /** Where the customer stands. */
  at: StationPoint;
}
export interface ShopLayout {
  wing: string;
  deck: number;
  /** Rooms a customer may stand in. */
  rooms: string[];
  pieces: ShopPiece[];
  desks: ServiceDesk[];
  displays: ShopDisplay[];
}
export const DESK_REACH_M = 2.2;
export const DISPLAY_REACH_M = 2;

/** Floor inside the door that stays free for the painted room code. */
const FRONT_CLEAR_M = 4;
const AISLE_M = 1.5;
const MOST_DISPLAYS = 100;
const turn = ([x, y]: StationPoint, deg: number): StationPoint => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
const tidy = (n: number) => Math.round(n * 1000) / 1000;

/** Desks spread evenly along a counter, `services` from left to right. */
export function counterDesks(
  counter: ShopPiece,
  services: readonly { service: string; label: string }[],
): ServiceDesk[] {
  return services.map(({ service, label }, i) => {
    const along = ((i + 0.5) / services.length - 0.5) * counter.size[0];
    const [x, y] = turn(
      [along, -counter.size[1] / 2 - 0.6],
      counter.rotationDeg,
    );
    return {
      id: `${counter.id}/${service}`,
      piece: counter.id,
      service,
      label,
      at: [tidy(counter.at[0] + x), tidy(counter.at[1] + y)],
    };
  });
}

/** Where a good wants to stand. */
function showsIn(
  definitionId: string,
): "wall-case" | "island" | "plinth" | "shelf" {
  const d = inventoryDefinition(definitionId);
  if (shipPart(definitionId)) return d.massKg >= 150 ? "plinth" : "shelf";
  if (d?.category === "weapon")
    return Math.max(d.width, d.height) >= 4 ? "wall-case" : "island";
  if (d?.equipSlot && d.equipSlot !== "hand") return "shelf";
  return d && d.width * d.height <= 2 ? "island" : "shelf";
}

/** Give every good a place, then repeat goods until the furniture looks full. */
function shelve(
  pieces: readonly ShopPiece[],
  offers: readonly ShopOffer[],
): ShopDisplay[] {
  const free = pieces.flatMap((piece) =>
    (SHOP_PIECE_SLOTS[piece.kind]?.slots ?? []).map((s, i) => ({
      kind: piece.kind,
      piece: piece.id,
      slot: i + 1,
      at: turn(s.at, piece.rotationDeg).map((n, axis) =>
        tidy(n + piece.at[axis]!),
      ) as StationPoint,
      heightM: s.heightM,
      rotationDeg: piece.rotationDeg + s.turnDeg,
      box: s.box,
      hold: s.hold,
    })),
  );
  const out: ShopDisplay[] = [];
  const put = (offer: ShopOffer, kinds: readonly ShopPieceKind[]) => {
    for (const kind of kinds) {
      const i = free.findIndex((f) => f.kind === kind);
      if (i < 0) continue;
      const { kind: _, ...place } = free.splice(i, 1)[0]!;
      out.push({
        id: `${place.piece}/${place.slot}`,
        ...place,
        definitionId: offer.definitionId,
      });
      return true;
    }
    return false;
  };
  const places = (o: ShopOffer): ShopPieceKind[] => {
    const best = showsIn(o.definitionId);
    return best === "wall-case"
      ? ["wall-case", "shelf", "island"]
      : best === "island"
        ? ["island", "shelf"]
        : best === "plinth"
          ? // What finds no floor plate stands on a shelf as a small model.
            ["plinth", "shelf"]
          : ["shelf", "island"];
  };
  // In the window: the first good of the first sections, besides its shelf.
  const heroes = offers.filter(
    (o, i) => offers.findIndex((p) => p.section === o.section) === i,
  );
  for (const o of heroes) put(o, ["stand"]);
  for (const o of offers) put(o, places(o));
  // A long gun lying on a short shelf would look like a toy, so only a case
  // repeats it.
  const again = (o: ShopOffer): ShopPieceKind[] =>
    showsIn(o.definitionId) === "wall-case" ? ["wall-case"] : places(o);
  for (let more = true; more && out.length < MOST_DISPLAYS;) {
    more = false;
    for (const o of offers)
      if (out.length < MOST_DISPLAYS && put(o, again(o))) more = true;
  }
  return out;
}

export function buildShopLayout(
  plan: StationPlan,
  shop: StationShop,
): ShopLayout | undefined {
  const serve = [{ service: "shop", label: shop.name }];
  if ("fixture" in shop.place) {
    const id = shop.place.fixture;
    const fixture = plan.fixtures.find((f) => f.id === id);
    if (!fixture) return undefined;
    const body: ShopPiece = {
      id: fixture.id,
      kind: "kiosk",
      at: fixture.at,
      rotationDeg: fixture.rotationDeg,
      size: fixture.size ?? [3, 3, 2.8],
    };
    // Served on three sides: the back is the store.
    const desks = [0, 90, -90].map((deg): ServiceDesk => {
      const [x, y] = turn([0, -body.size[1] / 2 - 0.6], body.rotationDeg + deg);
      return {
        id: `${body.id}/shop${deg ? (deg > 0 ? "-right" : "-left") : ""}`,
        piece: body.id,
        service: "shop",
        label: shop.name,
        at: [tidy(body.at[0] + x), tidy(body.at[1] + y)],
      };
    });
    return {
      wing: fixture.wing,
      deck: fixture.deck,
      rooms: [fixture.room],
      pieces: [
        body,
        {
          ...body,
          id: `${body.id}/keeper`,
          kind: "keeper",
          size: [0.6, 0.6, 1.8],
        },
      ],
      desks,
      displays: [],
    };
  }
  const roomId = shop.place.room;
  const room = plan.rooms.find((r) => r.id === roomId);
  const front =
    room &&
    plan.doors
      .filter(
        (d) =>
          (d.a === roomId || d.b === roomId) &&
          (d.kind === "glass" || d.kind === "counter" || d.kind === "arch"),
      )
      .sort((a, b) => b.width - a.width)[0];
  if (!room || !front) return undefined;
  const [x0, y0, x1, y1] = room.rect;
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2;
  // `turnDeg` takes the shop's own frame (front at the bottom) to the wing.
  const turnDeg =
    front.axis === "x"
      ? front.at[1] <= cy
        ? 0
        : 180
      : front.at[0] <= cx
        ? -90
        : 90;
  const along = front.axis === "x";
  const W = along ? x1 - x0 : y1 - y0,
    D = along ? y1 - y0 : x1 - x0;
  const place = (
    id: string,
    kind: ShopPieceKind,
    u: number,
    v: number,
    size = SHOP_PIECE_SLOTS[kind]?.size,
    turned = 0,
  ): ShopPiece => {
    if (!size) throw Error(`No size for ${kind}`);
    const [x, y] = turn([u, v - D / 2], turnDeg);
    return {
      id: `${roomId}/${id}`,
      kind,
      at: [tidy(cx + x), tidy(cy + y)],
      rotationDeg: turnDeg + turned,
      size,
    };
  };
  // Where the opening sits along the front wall, seen from inside the frame.
  const doorAt = turn([front.at[0] - cx, front.at[1] - cy], -turnDeg)[0];
  const pieces: ShopPiece[] = [];
  let counter: ShopPiece;
  const offers = shopOffers(shop);
  const wanted = (kind: ReturnType<typeof showsIn>) =>
    offers.filter((o) => showsIn(o.definitionId) === kind).length;
  /** Cases first, shelves in what is left of the width. */
  const wallRow = (middle: number, v: number, width: number) => {
    const cases = Math.min(wanted("wall-case"), Math.floor(width));
    const shelves = Math.floor((width - cases) / 2);
    // Whole metres from the corner, like the bays of the wall behind.
    let u = Math.round(middle - (cases + shelves * 2) / 2 + W / 2) - W / 2;
    for (let i = 0; i < cases; i++, u += 1)
      pieces.push(place(`case-${i + 1}`, "wall-case", u + 0.5, v));
    for (let i = 0; i < shelves; i++, u += 2)
      pieces.push(place(`shelf-back-${i + 1}`, "shelf", u + 1, v));
  };
  if (shop.kind === "open-front") {
    const width = Math.min(front.width, 8) - 1;
    counter = place("counter", "counter", doorAt, 1, [width, 0.8, 1.05]);
    pieces.push(
      counter,
      place("keeper", "keeper", doorAt, 2.1, [0.6, 0.6, 1.8]),
    );
    const need =
      wanted("wall-case") +
      Math.ceil((offers.length - wanted("wall-case")) / 9 + 1) * 2;
    const wide = Math.min(Math.max(need, width), W - 2);
    // Behind the opening, but inside the room when the opening is off centre.
    const most = (W - 2 - wide) / 2;
    if (offers.length)
      wallRow(
        Math.max(-most, Math.min(most, doorAt)),
        Math.min(D - 0.4, 3.6),
        wide,
      );
  } else {
    // Long guns and shelves on the walls, islands in the middle, the counter at
    // the back right with the staff behind it, two plinths in the windows.
    const counterW = Math.min(6, Math.round(W * 0.38));
    const counterU = W / 2 - counterW / 2 - 0.6,
      counterV = D * 0.66;
    counter = place("counter", "counter", counterU, counterV, [
      counterW,
      0.8,
      1.05,
    ]);
    pieces.push(
      counter,
      place("keeper", "keeper", counterU, counterV + 1.1, [0.6, 0.6, 1.8]),
      place("stand-1", "stand", doorAt - W * 0.3, 1.6),
      place("stand-2", "stand", doorAt + W * 0.3, 1.6),
    );
    wallRow(0, D - 0.4, W - 2);
    const sides = Math.floor((D - FRONT_CLEAR_M - 1) / 2);
    for (let i = 0; i < sides; i++)
      pieces.push(
        place(
          `shelf-side-${i + 1}`,
          "shelf",
          -W / 2 + 0.4,
          FRONT_CLEAR_M + 1 + i * 2,
          undefined,
          90,
        ),
      );
    // Islands, or floor plates in a ship part shop: from the counter forwards,
    // never on the floor inside the door.
    const middle = wanted("plinth") ? "plinth" : "island";
    const [length, thick] = SHOP_PIECE_SLOTS[middle]!.size;
    const left = -W / 2 + 0.7 + AISLE_M,
      right = W / 2 - AISLE_M;
    const columns = Math.floor((right - left + AISLE_M) / (length + AISLE_M));
    const spots: [number, number][] = [];
    for (let column = 0; column < columns; column++) {
      const x = left + length / 2 + column * (length + AISLE_M);
      const byCounter = x + length / 2 + AISLE_M > counterU - counterW / 2;
      const back = byCounter ? counterV - 0.4 : D - 0.7;
      for (
        let v = back - AISLE_M - thick / 2;
        v - thick / 2 >= FRONT_CLEAR_M;
        v -= thick + AISLE_M
      )
        spots.push([x, v]);
    }
    const islands = Math.ceil(
      wanted(middle) / SHOP_PIECE_SLOTS[middle]!.slots.length,
    );
    spots
      .slice(0, islands)
      .forEach(([x, v], i) =>
        pieces.push(place(`${middle}-${i + 1}`, middle, x, v)),
      );
  }
  return {
    wing: room.wing,
    deck: room.deck,
    rooms: [
      roomId,
      ...(shop.kind === "open-front"
        ? [front.a === roomId ? front.b : front.a]
        : []),
    ],
    pieces,
    desks: counterDesks(counter, serve),
    displays: shelve(pieces, shopOffers(shop)),
  };
}
const built = new WeakMap<StationPlan, Map<string, ShopLayout | undefined>>();
export function shopLayout(plan: StationPlan, shop: StationShop) {
  let byShop = built.get(plan);
  if (!byShop) built.set(plan, (byShop = new Map()));
  if (!byShop.has(shop.id)) byShop.set(shop.id, buildShopLayout(plan, shop));
  return byShop.get(shop.id);
}
