/**
 * Where a kiosk may stand (#923). A kiosk in a hallway, a few steps from a shop
 * that sells the same, looks lost; one beside seats makes a place livelier. A
 * test asks this for every station.
 */
import type { StationFurnish } from "./station-furnish";
import type { StationPlan, StationPoint } from "./station-plan";
import { shopOffers, type StationShop } from "./station-shops";

/** People wait here: there is something to sit on this close. */
const SEAT_WITHIN_M = 8.5,
  /** From the kiosk to the door of any shop. */
  SHOP_DOOR_M = 8,
  /** Straight on from a door, people walk. */
  AHEAD_M = 6,
  /** Between the counter and a guide line on the floor. */
  LINE_M = 0.5,
  /** Who sells the same is at least this far, as one walks past. */
  SAME_GOODS_M = 16,
  /** The camera looks north: this far in front of a board, the roof hides it. */
  BOARD_M = 5,
  HALF_M = 1.5;
const SEAT = /^(bench\.\d|seat\.|chair\.cafe|booth\.seat|stool)/;
const MACHINE = /^vend\./;

const away = (a: StationPoint, b: StationPoint) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);
/** From a point to a box around `at`, metres; 0 inside it. */
const toBox = ([x, y]: StationPoint, at: StationPoint, half: number) =>
  Math.hypot(
    Math.max(Math.abs(x - at[0]) - half, 0),
    Math.max(Math.abs(y - at[1]) - half, 0),
  );

/** What is wrong with the place of a kiosk, in words; empty when it is good. */
export function kioskFaults(
  station: { plan: StationPlan; furnish?: StationFurnish },
  kiosk: StationShop,
  shops: readonly StationShop[],
): string[] {
  const { plan, furnish } = station,
    { place } = kiosk,
    fixture =
      "fixture" in place
        ? plan.fixtures.find((f) => f.id === place.fixture)
        : undefined;
  if (!fixture) return ["it stands nowhere on the plan"];
  const room = plan.rooms.find((r) => r.id === fixture.room)!,
    at = fixture.at,
    out: string[] = [];
  const pieces = (furnish?.rooms[room.id] ?? []).map(
    ([piece, x, y]) => [piece, [x, y]] as [string, StationPoint],
  );
  const near = (kind: RegExp, within: number) =>
    pieces.filter(([piece, p]) => kind.test(piece) && away(p, at) < within);
  if (!near(SEAT, SEAT_WITHIN_M).length)
    out.push(`nobody waits here: no seat within ${SEAT_WITHIN_M} m`);
  const shopRooms = new Set(
    shops.flatMap(({ place }) => ("room" in place ? [place.room] : [])),
  );
  for (const door of plan.doors) {
    if (door.deck !== room.deck || door.kind === "window") continue;
    if (door.a !== room.id && door.b !== room.id) continue;
    const [x, y] = door.at,
      [dx, dy] = [at[0] - x, at[1] - y],
      other = door.a === room.id ? door.b : door.a;
    const [aside, ahead] = door.axis === "x" ? [dx, dy] : [dy, dx];
    if (
      Math.abs(aside) < door.width / 2 + HALF_M &&
      Math.abs(ahead) - HALF_M < AHEAD_M
    )
      out.push(`it is in the straight way of the door ${door.id}`);
    if (
      shopRooms.has(other) &&
      other !== room.id &&
      away(at, door.at) < SHOP_DOOR_M
    )
      out.push(
        `${away(at, door.at).toFixed(1)} m from the shop door ${door.id}`,
      );
  }
  for (const line of plan.routes) {
    if (line.deck !== room.deck) continue;
    const crosses = line.points.slice(1).some((b, i) => {
      const a = line.points[i]!,
        steps = Math.max(1, Math.ceil(away(a, b) / 0.25));
      return Array.from({ length: steps + 1 }, (_, n) => n / steps).some(
        (t) =>
          toBox(
            [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
            at,
            HALF_M,
          ) < LINE_M,
      );
    });
    if (crosses) out.push(`it stands on the guide line ${line.id}`);
  }
  for (const board of plan.fixtures) {
    if (board.room !== room.id || !board.size) continue;
    if (!/board|map/.test(board.kind)) continue;
    const ahead = board.at[1] - at[1];
    if (
      ahead > -HALF_M &&
      ahead < BOARD_M &&
      Math.abs(board.at[0] - at[0]) < board.size[0] / 2 + HALF_M
    )
      out.push(`it hides the board ${board.id}`);
  }
  const goods = new Set(shopOffers(kiosk).map((o) => o.definitionId));
  // The machines sell snacks and drinks.
  const snacks = [...goods].filter((id) => /^(food|drink)-/.test(id));
  if (snacks.length === goods.size && near(MACHINE, SEAT_WITHIN_M).length)
    out.push("a vending machine beside it sells the same");
  for (const other of shops) {
    if (other === kiosk || other.planId !== kiosk.planId) continue;
    const same = shopOffers(other).filter((o) => goods.has(o.definitionId));
    if (same.length * 2 <= goods.size) continue;
    const place = other.place;
    let distance = Infinity;
    if ("fixture" in place) {
      const f = plan.fixtures.find((q) => q.id === place.fixture);
      if (f?.deck === room.deck) distance = away(f.at, at);
    } else
      for (const door of plan.doors)
        if (
          door.deck === room.deck &&
          door.kind !== "window" &&
          (door.a === place.room || door.b === place.room)
        )
          distance = Math.min(distance, away(door.at, at));
    if (distance < SAME_GOODS_M)
      out.push(`${other.id}, ${distance.toFixed(0)} m away, sells the same`);
  }
  return out;
}
