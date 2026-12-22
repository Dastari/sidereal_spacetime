import type { StationPlan, StationPoint } from "./station-plan";
import { shopOffers, type ShopOffer, type StationShop } from "./station-shops";

/**
 * Where a shop's furniture and goods stand, worked out from the room and front
 * opening in the plan. Nothing here is typed by hand for one room, so a changed
 * or new room gets a working shop. Points are in the wing frame, metres.
 */
export type ShopPieceKind =
  "counter" | "wall-rack" | "stand" | "kiosk" | "keeper";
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

const RACK_SLOTS = 6;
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

function shelve(
  pieces: readonly ShopPiece[],
  offers: readonly ShopOffer[],
): ShopDisplay[] {
  const slots = pieces.flatMap((piece) => {
    const count =
      piece.kind === "wall-rack" ? RACK_SLOTS : piece.kind === "stand" ? 1 : 0;
    return Array.from({ length: count }, (_, i) => {
      const column = (i % 3) - 1,
        upper = i < 3;
      const [x, y] =
        count === 1
          ? [0, 0]
          : turn([(column * piece.size[0]) / 3, -0.1], piece.rotationDeg);
      return {
        piece: piece.id,
        slot: i + 1,
        at: [tidy(piece.at[0] + x), tidy(piece.at[1] + y)] as StationPoint,
        heightM: count === 1 ? piece.size[2] : upper ? 1.55 : 0.85,
        rotationDeg: piece.rotationDeg,
      };
    });
  });
  // The first good of every section goes on the stands, the rest on the racks.
  const first = offers.filter(
    (o, i) => offers.findIndex((p) => p.section === o.section) === i,
  );
  const stands = pieces.filter((p) => p.kind === "stand").length;
  const order = [
    ...first.slice(0, stands),
    ...offers.filter((o) => !first.slice(0, stands).includes(o)),
  ];
  return slots.slice(0, order.length).map((slot, i) => ({
    id: `${slot.piece}/${slot.slot}`,
    ...slot,
    definitionId: order[i]!.definitionId,
  }));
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
    size: [number, number, number],
    turned = 0,
  ): ShopPiece => {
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
  if (shop.kind === "open-front") {
    const width = Math.min(front.width, 8) - 1;
    counter = place("counter", "counter", doorAt, 1, [width, 0.8, 1.05]);
    pieces.push(
      counter,
      place("keeper", "keeper", doorAt, 2.1, [0.6, 0.6, 1.8]),
    );
    const racks = Math.min(4, Math.floor(width / 2));
    for (let i = 0; i < racks; i++)
      pieces.push(
        place(
          `rack-${i + 1}`,
          "wall-rack",
          doorAt + (i - (racks - 1) / 2) * 2.1,
          Math.min(D - 0.4, 3.6),
          [2, 0.5, 2.2],
        ),
      );
  } else {
    // Sheet 10: guns on the back and left walls, stands in the middle, the
    // counter on the right with the staff behind it, a clear path to the door.
    const counterW = Math.min(6, W * 0.38);
    const counterU = W / 2 - counterW / 2 - 0.6,
      counterV = D * 0.62;
    counter = place("counter", "counter", counterU, counterV, [
      counterW,
      0.8,
      1.05,
    ]);
    pieces.push(
      counter,
      place("keeper", "keeper", counterU, counterV + 1.1, [0.6, 0.6, 1.8]),
    );
    const standU = [-W * 0.22, -W * 0.02],
      standV = [D * 0.36, D * 0.58];
    standV.forEach((v, row) =>
      standU.forEach((u, column) =>
        pieces.push(
          place(`stand-${row * 2 + column + 1}`, "stand", u, v, [0.9, 0.9, 1]),
        ),
      ),
    );
    const backs = Math.floor((W - 1.4) / 2.1);
    for (let i = 0; i < backs; i++)
      pieces.push(
        place(
          `rack-back-${i + 1}`,
          "wall-rack",
          (i - (backs - 1) / 2) * 2.1,
          D - 0.4,
          [2, 0.5, 2.2],
        ),
      );
    const sides = Math.floor((D - 4.4) / 2.1);
    for (let i = 0; i < sides; i++)
      pieces.push(
        place(
          `rack-side-${i + 1}`,
          "wall-rack",
          -W / 2 + 0.4,
          3 + i * 2.1,
          [2, 0.5, 2.2],
          90,
        ),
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
