import type { ShopOrder } from "@sidereal/canvas-ui/shop-orders";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { STATION_HAULS } from "@sidereal/content/station-hauls";
import { ORDER_QUEST } from "@sidereal/content/station-orders";
import type { DbConnection } from "@sidereal/net";
import { gateFareNow, gateLook } from "@sidereal/content/jump-gates";
import { gateSizeAdvice } from "@sidereal/sim/jump-gate";
import { starRoute } from "@sidereal/sim/star-route";
import { shipSizeClass } from "./station-docking";

const PLACE = { mine: 0, open: 1, taken: 2 } as const;
/** What a counter asks for (#1438), the player's own order first. */
export function ordersOf(
  { db }: Pick<DbConnection, "db">,
  shopId: string,
  now: number,
  /** Why nothing can be done from where the player stands. */
  away: string | undefined,
): ShopOrder[] {
  const own = [...(db.ownQuests?.iter() ?? [])].find(
    (q) => q.questId.startsWith(ORDER_QUEST) && q.state !== "failed",
  );
  return [...(db.visibleStationOrders?.iter() ?? [])]
    .filter((row) => row.shopId === shopId)
    .map((row) => {
      const state = row.state as ShopOrder["state"],
        mine = state === "mine";
      return {
        id: row.id,
        definition: inventoryDefinition(row.definitionId),
        quantity: row.quantity,
        credits: Number(row.credits),
        state,
        have: row.have,
        ...(row.refusal && { elsewhere: row.refusal }),
        ...(mine &&
          own && {
            leftS: Math.max(0, Number(own.endsMicros) / 1e6 - now / 1000),
          }),
        refusal: away ?? (!mine && own ? "You have an order" : undefined),
      };
    })
    .sort(
      (a, b) =>
        PLACE[a.state] - PLACE[b.state] ||
        (a.definition.name < b.definition.name ? -1 : 1),
    );
}

/** Quote the chart's quickest open route at full tariff. The pilot's eventual balance
 * (and the away-from-home cap on payment) cannot be known at the counter. */
function haulRoutes(db: DbConnection["db"], shipId?: string) {
  const [visit] = db.ownStationVisit?.iter() ?? [],
    here = [...(db.visibleStations?.iter() ?? [])].find(
      (s) => s.stationId === visit?.stationId,
    )?.systemId,
    size = shipId && shipSizeClass(db, shipId),
    gates = new Map(
      [...(db.visibleTransitGates?.iter() ?? [])].map((g) => [g.gateId, g]),
    ),
    lanes = [...(db.ownStarLanes?.iter() ?? [])]
      .filter((l) => {
        if (!l.open) return false;
        const look = gateLook(l.look);
        return (
          !size ||
          !look ||
          !gateSizeAdvice(look, size, gateLook(gates.get(l.toGateId)?.look))
        );
      })
      .map((l) => ({
        ...l,
        from: l.fromSystemId,
        to: l.toSystemId,
        oneWay: !l.toGateId,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  return (to: string) => {
    if (!here || !to) return;
    if (to === here) return { fare: 0, crossings: 0 };
    if (!size) return;
    const route = starRoute(lanes, here, to);
    if (!route) return;
    let fare = 0,
      gate: string | undefined;
    for (const [i, lane] of route.lanes.entries()) {
      // A lane's look describes the departure end only. Never apply it in reverse.
      const forward = route.systems[i] === lane.from,
        entry = gates.get(forward ? lane.fromGateId : lane.toGateId),
        exit = gates.get(forward ? lane.toGateId : lane.fromGateId),
        look = gateLook(entry?.look ?? (forward ? lane.look : undefined));
      if (!look || gateSizeAdvice(look, size, gateLook(exit?.look))) return;
      if (i === 0) gate = entry?.name;
      fare += gateFareNow(look.fares, size);
    }
    return { fare, crossings: route.lanes.length, gate, shipClass: size };
  };
}

/** The sealed crates of a freight counter, the player's own first. */
export function haulsOf(
  { db }: Pick<DbConnection, "db">,
  now: number,
  shipId?: string,
): ShopOrder[] {
  const rows = [...(db.visibleStationHauls?.iter() ?? [])],
    route = rows.some((row) => row.state === "open")
      ? haulRoutes(db, shipId)
      : undefined,
    full =
      rows.filter((row) => row.state !== "open").length >= STATION_HAULS.most;
  // A docked grid is known, but the ship that will carry the cargo is up to
  // the pilot. Show this comparison only if they could fly the jobs together.
  const shared = new Map<string, { reward: number; crates: number }>();
  for (const row of rows) {
    if (
      full ||
      row.state !== "away" ||
      !row.aboard ||
      Number(row.endsMicros) / 1000 <= now
    )
      continue;
    const prior = shared.get(row.toSystemId);
    shared.set(row.toSystemId, {
      reward: (prior?.reward ?? 0) + Number(row.credits),
      crates: (prior?.crates ?? 0) + 1,
    });
  }
  return rows
    .map((row): ShopOrder => {
      const mine = row.state !== "open",
        spec = cargoContainerSpec(row.sizeClass),
        carried = row.state === "carried",
        there = carried || row.state === "here",
        trip = !mine && route?.(row.toSystemId),
        other = shared.get(row.toSystemId);
      return {
        id: row.id,
        definition: inventoryDefinition(row.definitionId),
        quantity: row.quantity,
        credits: Number(row.credits),
        state: mine ? "mine" : "open",
        have: there && (carried || row.aboard) ? row.quantity : 0,
        haul: {
          to: row.toName,
          carried,
          ...(trip && {
            trip: {
              ...trip,
              shared: other && {
                reward: other.reward + Number(row.credits),
                crates: other.crates + 1,
              },
            },
          }),
          deposit: Number(row.deposit),
          size: spec
            ? `${spec.footprintCellsX} × ${spec.footprintCellsY} m`
            : "",
          ...(mine && !there && { away: true, back: row.aboard }),
        },
        ...(mine && {
          leftS: Math.max(0, Number(row.endsMicros) / 1e6 - now / 1000),
        }),
        refusal:
          mine && Number(row.endsMicros) / 1000 <= now
            ? "Time expired"
            : !mine && full
              ? "You have two crates on the way"
              : row.refusal || undefined,
      };
    })
    .sort(
      (a, b) =>
        PLACE[a.state] - PLACE[b.state] ||
        +!!b.haul!.carried - +!!a.haul!.carried ||
        +!!a.haul!.away - +!!b.haul!.away ||
        (a.definition.name < b.definition.name ? -1 : 1) ||
        b.quantity - a.quantity,
    );
}
