/**
 * Production lines and the power of a ship (#565). The solve of the ship asks for
 * the load and says when the supply changed; the line then follows on its own
 * timer, never inside the world step.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { PowerDevice } from "@sidereal/sim/ship-power";
import { wakeAt } from "./factory-timer";
import { solvedShipPower } from "./ship-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** Name of the lines among the devices of a ship. */
const LINES = "factory-lines";
/** Kept beside their supply: 1 while the ship carries their heat away. */
const COOLING = "factory-cooling";
/** Weapons, drives and shields come first when power is short. The battery alone never
 * runs a line: it would be empty in minutes (#1220). */
const PRIORITY = 6;
const REACT_MICROS = 500_000n;

const linesHavePower = (supply: Readonly<Record<string, number>>) =>
  (supply[LINES] ?? 0) >= 1;
const supplyOf = (row: { supplyJson: string }) =>
  JSON.parse(row.supplyJson) as Record<string, number>;

/** Do the lines of this ship have power and an online main computer? Undefined while nobody has worked it out. */
export function shipLinesPowered(ctx: Pick<Context, "db">, shipId: string) {
  const row = solvedShipPower({ db: ctx.db }, shipId);
  if (!row) {
    return (ctx.db as Partial<Context["db"]>).shipSystemsDirty?.shipId.find(
      shipId,
    )
      ? false
      : undefined;
  }
  const supply = supplyOf(row);
  if (!row.corePowered) return false;
  return LINES in supply ? linesHavePower(supply) : undefined;
}
/** Does the ship carry the heat of its machines away? */
export function shipLinesCooled(ctx: Pick<Context, "db">, shipId: string) {
  const row = solvedShipPower({ db: ctx.db }, shipId);
  const supply = row && supplyOf(row);
  return supply && COOLING in supply ? supply[COOLING] === 1 : undefined;
}
/** Note in `supply` whether coolant goes round: a pump that runs and a radiator
 * that is whole. A ship without either is cooled by its hull alone. */
export function noteLinesCooling(
  supply: Record<string, number>,
  devices: readonly PowerDevice[],
) {
  const all = (kind: string) =>
    devices.filter(({ definition }) => definition.startsWith(kind));
  const [pumps, radiators] = [all("coolant-pump."), all("radiator.")];
  const pumped = pumps.some((d) => d.alive && (supply[d.id] ?? 0) >= 0.5);
  const radiates = radiators.some(({ alive }) => alive);
  supply[COOLING] =
    (!pumps.length || pumped) && (!radiators.length || radiates) ? 1 : 0;
}
/** All lines aboard as one device, or undefined. */
export function shipLinesDevice(
  ctx: Pick<Context, "db">,
  shipId: string,
): PowerDevice | undefined {
  // Small databases of older tests lack the table.
  const loads = [...(ctx.db.factoryLoad?.by_ship.filter(shipId) ?? [])];
  if (!loads.length) return undefined;
  return {
    id: LINES,
    definition: LINES,
    alive: true,
    demandW: loads.reduce(
      (sum, { loadW, lineId }) =>
        sum +
        loadW +
        [...(ctx.db.factoryCrane?.by_work.filter([lineId, 1]) ?? [])].reduce(
          (w, c) => w + c.loadW,
          0,
        ),
      0,
    ),
    idleW: 0,
    generationW: 0,
    capacityJ: 0,
    dischargeW: 0,
    chargeW: 0,
    priority: PRIORITY,
  };
}
/** The lines hang on the power network with the strongest generators that run. */
export function joinLines<
  N extends { channel: string; members: readonly string[] },
>(networks: readonly N[], devices: readonly PowerDevice[]) {
  const watts = new Map(devices.map((d) => [d.id, d.generationW]));
  let best: N | undefined,
    most = 0;
  for (const net of networks) {
    if (net.channel !== "power") continue;
    const sum = net.members.reduce((n, id) => n + (watts.get(id) ?? 0), 0);
    if (sum > most) [best, most] = [net, sum];
  }
  return networks.map((net) => ({
    channel: net.channel as "power",
    members: net === best ? [...net.members, LINES] : [...net.members],
  }));
}
/** After a solve: wake the lines if their supply is not what it was. */
export function linesSupplyChanged(
  ctx: Context,
  shipId: string,
  previous: { supplyJson: string } | null | undefined,
  supply: Readonly<Record<string, number>>,
) {
  const before = previous && supplyOf(previous);
  if (
    before &&
    LINES in before &&
    linesHavePower(before) === linesHavePower(supply) &&
    before[COOLING] === supply[COOLING]
  )
    return;
  const at = ctx.timestamp.microsSinceUnixEpoch + REACT_MICROS;
  for (const { lineId } of ctx.db.factoryLoad.by_ship.filter(shipId)) {
    const wake = ctx.db.factoryWake.lineId.find(lineId);
    const due =
      wake?.scheduledAt.tag === "Time"
        ? wake.scheduledAt.value.microsSinceUnixEpoch
        : undefined;
    // Supply that flickers must not push the timer ahead of itself for ever.
    if (due === undefined || due > at) wakeAt(ctx, lineId, at);
  }
}
