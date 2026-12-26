import type { StationFurnish } from "./station-furnish";
import type { StationPlan, StationPoint } from "./station-plan";
import { ARSENAL_KITS } from "./crew-arsenal";
import { crewWardrobeItem } from "./crew-wardrobe";
import { inventoryDefinition } from "./inventory";
import { provision } from "./provisions";
import { shipPart } from "./ship-part-items";
import { drawnSizeM } from "./ship-part-sizes";
import {
  KIOSK_SLOTS,
  placedShopPieces,
  PLACED_SHOP_PIECES,
  placesOn,
  roomToStand,
  SHOP_PIECE_SLOTS,
  type ShopPiece,
  type ShopPieceKind,
  type ShopPlace,
  turned as turn,
} from "./station-shop-pieces";
import { shopModels, type ShopOffer, type StationShop } from "./station-shops";
export {
  DISPLAY_REACH_M,
  SHOP_PIECE_SLOTS,
  type ShopPiece,
  type ShopPieceKind,
  type ShopSlot,
} from "./station-shop-pieces";

/**
 * Where a shop's furniture and goods stand. A furnished room keeps the pieces
 * of its furniture list and gets its goods on them; a room without furniture is
 * worked out from its shape and front opening. Nothing here is typed by hand
 * for one room, so a changed or new room gets a working shop. Points are in the
 * wing frame, metres.
 */
/** A good on show that a person can walk up to and buy. */
export interface ShopDisplay extends Omit<ShopPlace, "kind"> {
  id: string;
  definitionId: string;
  /** On a stand on the floor: when it is sold out, a sign takes its place. */
  floor?: true;
  /** What else the figure wears that shows this good: the rest of its set. */
  outfit?: readonly string[];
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
/** Between two of them at one counter, so that there is no gap in its front. */
const DESK_STEP_M = 2;

/** Floor inside the door that stays free for the painted room code. */
const FRONT_CLEAR_M = 4;
const AISLE_M = 1.5;
const MOST_DISPLAYS = 100;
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
  if (shipPart(definitionId)) return "plinth";
  if (d?.category === "weapon")
    return Math.max(d.width, d.height) >= 4 ? "wall-case" : "island";
  if (d?.equipSlot && d.equipSlot !== "hand") return "shelf";
  return d && d.width * d.height <= 2 ? "island" : "shelf";
}
const PLACES: Readonly<
  Record<ReturnType<typeof showsIn>, readonly ShopPieceKind[]>
> = {
  "wall-case": ["wall-case", "rack", "shelf", "island"],
  island: ["island", "gondola", "shelf", "kiosk"],
  plinth: ["plinth", "stand", "shelf"],
  shelf: ["shelf", "gondola", "island", "kiosk"],
};
/** The other pieces of the same set: `t1-legs` and `t1-boots` with `t1-chest`. */
function restOfSet(definitionId: string, offers: readonly ShopOffer[]) {
  const setOf = (id: string) => crewWardrobeItem(id)?.set;
  const set = setOf(definitionId);
  const stem = definitionId.slice(0, definitionId.lastIndexOf("-") + 1);
  // Newer armour has a kit with the clothes that go under it.
  const kit = set && ARSENAL_KITS[`arsenal-${set.replaceAll(".", "-")}`];
  const rest =
    kit ||
    offers
      .map((o) => o.definitionId)
      .filter((id) =>
        set
          ? setOf(id) === set
          : id.startsWith(stem) && id.lastIndexOf("-") + 1 === stem.length,
      );
  const slots = new Set([inventoryDefinition(definitionId).equipSlot]);
  return rest.flatMap((id) => {
    const { equipSlot } = inventoryDefinition(id);
    if (!equipSlot || slots.has(equipSlot)) return [];
    slots.add(equipSlot);
    return [id];
  });
}
/** A ship part is never shrunk (#917): it stands only where it has room at its
 * real size, and the tightest place is the best one. Infinity: it does not fit. */
function partRoom(definitionId: string, [along, up, out]: ShopPlace["box"]) {
  const part = shipPart(definitionId),
    size = part && drawnSizeM(part.id);
  if (!size) return part ? Infinity : 0;
  return size[0] <= along && size[1] <= up && size[2] <= out
    ? along * out - size[0] * size[2]
    : Infinity;
}

/** Give every good a place, then repeat goods until the furniture looks full. */
function shelve(
  places: readonly ShopPlace[],
  offers: readonly ShopOffer[],
): ShopDisplay[] {
  const free = [...places];
  const out: ShopDisplay[] = [];
  const put = (
    { definitionId }: ShopOffer,
    kinds: readonly ShopPieceKind[],
  ) => {
    for (const kind of kinds) {
      let i = -1,
        room = Infinity;
      free.forEach((f, j) => {
        const left = f.kind === kind ? partRoom(definitionId, f.box) : Infinity;
        if (left < room) [i, room] = [j, left];
      });
      if (i < 0) continue;
      const { kind: _, ...place } = free.splice(i, 1)[0]!;
      out.push({
        id: `${place.piece}/${place.slot}`,
        ...place,
        definitionId,
        ...(kind === "plinth" ? { floor: true as const } : {}),
        ...(place.hold === "worn"
          ? { outfit: restOfSet(definitionId, offers) }
          : {}),
      });
      return true;
    }
    return false;
  };
  const wanted = (o: ShopOffer) =>
    provision(o.definitionId)
      ? (["food-case", ...PLACES.island] as const)
      : PLACES[showsIn(o.definitionId)];
  // One of every section and part of the body, then the second of each, and so
  // on: where places are few, none is left out.
  const seen = new Map<string, number>();
  const inTurn = offers
    .map((o) => {
      const { equipSlot } = inventoryDefinition(o.definitionId);
      const group = `${o.section}/${equipSlot ?? ""}`;
      const n = seen.get(group) ?? 0;
      seen.set(group, n + 1);
      return { o, n };
    })
    .sort((a, b) => a.n - b.n)
    .map(({ o }) => o);
  // Ship parts first, the hardest to place before the others.
  const choice = (o: ShopOffer) =>
    places.filter((p) => partRoom(o.definitionId, p.box) < Infinity).length;
  const parts = inTurn.filter((o) => shipPart(o.definitionId));
  for (const o of [...parts].sort((a, b) => choice(a) - choice(b)))
    put(o, wanted(o));
  // In the window: the first good of the first sections, besides its shelf.
  for (const o of inTurn.slice(0, new Set(offers.map((o) => o.section)).size))
    put(o, ["stand"]);
  // A figure for every chest piece, suit and uniform; no stand stays empty.
  const dressy = ["chest", "uniform"].flatMap((slot) =>
    offers.filter(
      (o) => inventoryDefinition(o.definitionId).equipSlot === slot,
    ),
  );
  while (dressy.length && free.some((f) => f.kind === "mannequin"))
    for (const o of dressy) put(o, ["mannequin"]);
  // What stands in the window or on a figure waits for the others.
  const shown = new Set(out.map((d) => d.definitionId));
  for (const again of [false, true])
    for (const o of inTurn)
      if (shown.has(o.definitionId) === again && out.length < MOST_DISPLAYS)
        put(o, wanted(o));
  // A long gun lying on a short shelf would look like a toy, so only a case or
  // a rack repeats it.
  const again = (o: ShopOffer): readonly ShopPieceKind[] =>
    showsIn(o.definitionId) === "wall-case" ? ["wall-case", "rack"] : wanted(o);
  for (let more = true; more && out.length < MOST_DISPLAYS;) {
    more = false;
    for (const o of offers)
      if (out.length < MOST_DISPLAYS && put(o, again(o))) more = true;
  }
  return lowInFront(out);
}
/** A stand along a side wall is seen from its end, for the camera looks north:
 * the lowest part stands at that end, so that it hides none behind it. */
function lowInFront(displays: readonly ShopDisplay[]) {
  const row = (d: ShopDisplay) =>
      displays.filter(
        (o) => o.piece === d.piece && o.floor && o.at[0] === d.at[0],
      ),
    height = (id: string) => drawnSizeM(shipPart(id)?.id ?? "")?.[1] ?? 0;
  return displays.map((d) => {
    const places = d.floor ? row(d) : [];
    if (places.length < 2) return d;
    const goods = places.map((o) => o.definitionId);
    goods.sort((a, b) => height(a) - height(b));
    places.sort((a, b) => a.at[1] - b.at[1]);
    return { ...d, definitionId: goods[places.indexOf(d)]! };
  });
}

/** The place of the person behind a counter, and desks along its front: the
 * first one opposite them, the others to both ends (#915). All clear of the
 * stools and chairs that stand there. */
function served(
  counter: ShopPiece,
  label: string,
  stands: (at: StationPoint) => boolean,
) {
  const spot = (u: number, v: number): StationPoint => {
    const [x, y] = turn([u, v], counter.rotationDeg);
    return [tidy(counter.at[0] + x), tidy(counter.at[1] + y)];
  };
  const [width, depth] = counter.size;
  const behind = depth / 2 + 0.7,
    places = Array.from(
      { length: Math.ceil(width) * 2 },
      (_, i) => (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 0.5,
    ),
    middle = places.find((u) => stands(spot(u, behind))) ?? 0;
  const along = [middle];
  for (const side of [-1, 1]) {
    // The last one is half a step from the end.
    const length = width / 2 - side * middle,
      many = Math.max(0, Math.ceil(length / DESK_STEP_M - 0.5));
    for (let i = 1; i <= many; i++)
      along.push(middle + (side * i * length) / (many + 0.5));
  }
  const desks = along.map((u, i): ServiceDesk => {
    let out = depth / 2 + 0.6;
    while (out < 2.2 && !stands(spot(u, -out))) out += 0.1;
    return {
      id: `${counter.id}/shop${i ? `-${i + 1}` : ""}`,
      piece: counter.id,
      service: "shop",
      label,
      at: spot(u, -out),
    };
  });
  const keeper: ShopPiece = {
    id: `${counter.id.split("/")[0]}/keeper`,
    kind: "keeper",
    at: spot(middle, behind),
    rotationDeg: counter.rotationDeg,
    size: [0.6, 0.6, 1.8],
  };
  return { desks, keeper };
}

export function buildShopLayout(
  plan: StationPlan,
  shop: StationShop,
  furnish?: StationFurnish,
): ShopLayout | undefined {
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
      // The plan draws its own fixtures and makes them solid.
      placed: true,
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
      // A plain box has no counter to put goods on.
      displays: furnish
        ? shelve(placesOn(body, KIOSK_SLOTS), shopModels(shop))
        : [],
    };
  }
  const roomId = shop.place.room;
  const room = plan.rooms.find((r) => r.id === roomId);
  // The shop front; a hall without one has its widest door.
  const isFront = (kind: string) =>
    kind === "glass" || kind === "counter" || kind === "arch" ? 1 : 0;
  const front =
    room &&
    plan.doors
      .filter(
        (d) =>
          (d.a === roomId || d.b === roomId) &&
          (isFront(d.kind) || d.kind === "sliding"),
      )
      .sort(
        (a, b) => isFront(b.kind) - isFront(a.kind) || b.width - a.width,
      )[0];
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
  const offers = shopModels(shop);
  const stands = roomToStand(furnish, roomId);
  const standing = furnish?.rooms[roomId]
    ? placedShopPieces(furnish, roomId)
    : undefined;
  const pieces: ShopPiece[] = [];
  let counter: ShopPiece;
  const wanted = (kind: ReturnType<typeof showsIn>) =>
    offers.filter((o) => showsIn(o.definitionId) === kind).length;
  /**
   * Cases first, shelves in what is left of the width. Cases make room for
   * shelves until the row has a place for `goods`.
   */
  const wallRow = (middle: number, v: number, width: number, goods = 0) => {
    const shelvesBeside = (cases: number) => Math.floor((width - cases) / 2);
    const onShelf = SHOP_PIECE_SLOTS.shelf!.slots.length;
    let cases = Math.min(wanted("wall-case"), Math.floor(width));
    while (cases > 0 && cases + shelvesBeside(cases) * onShelf < goods) cases--;
    const shelves = shelvesBeside(cases);
    // Whole metres from the corner, like the bays of the wall behind.
    let u = Math.round(middle - (cases + shelves * 2) / 2 + W / 2) - W / 2;
    for (let i = 0; i < cases; i++, u += 1)
      pieces.push(place(`case-${i + 1}`, "wall-case", u + 0.5, v));
    for (let i = 0; i < shelves; i++, u += 2)
      pieces.push(place(`shelf-back-${i + 1}`, "shelf", u + 1, v));
  };
  /** A counter in the opening itself. */
  const inFront = () =>
    place("counter", "counter", doorAt, 1, [
      Math.min(front.width, 8) - 1,
      0.8,
      1.05,
    ]);
  if (standing) {
    counter = standing.counter ?? inFront();
    pieces.push(counter, ...standing.pieces);
  } else if (shop.kind === "open-front") {
    counter = inFront();
    const width = counter.size[0];
    pieces.push(counter);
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
        offers.length,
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
  const extra: ShopPlace[] = [];
  for (const fixture of plan.fixtures) {
    if (fixture.connection !== shop.id || fixture.room !== roomId) continue;
    const desk = fixture.kind === "work-counter";
    if (!desk && fixture.kind !== "work-shelf") continue;
    const piece: ShopPiece = {
      id: fixture.id,
      kind: desk ? "counter" : "shelf",
      at: fixture.at,
      rotationDeg: fixture.rotationDeg,
      size: desk ? [2, 0.8, 0.9] : [2, 0.6, 2.4],
      placed: true,
    };
    pieces.push(piece);
    if (desk) counter = piece;
    else
      extra.push(...placesOn(piece, PLACED_SHOP_PIECES["shelf.wide"]!.slots));
  }
  const { desks, keeper } = served(counter, shop.name, stands);
  pieces.push(keeper);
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
    desks,
    displays: shelve(
      [
        ...extra,
        ...(standing?.places ??
          pieces.filter((p) => !p.placed).flatMap((piece) => placesOn(piece))),
      ],
      offers,
    ),
  };
}
const built = new WeakMap<object, Map<string, ShopLayout | undefined>>();
/** `station` is a compiled station, or a plan with its furniture. */
export function shopLayout(
  station: { plan: StationPlan; furnish?: StationFurnish },
  shop: StationShop,
) {
  const { plan, furnish } = station;
  // A furniture list belongs to one plan.
  const key = plan.fixtures.some((f) => f.connection)
    ? plan
    : (furnish ?? plan);
  let byShop = built.get(key);
  if (!byShop) built.set(key, (byShop = new Map()));
  if (!byShop.has(shop.id))
    byShop.set(shop.id, buildShopLayout(plan, shop, furnish));
  return byShop.get(shop.id);
}
