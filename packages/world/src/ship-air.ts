import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  AIR,
  shipAir,
  type AirStores,
  type AirSystem,
  type AirUnit,
} from "@sidereal/sim/ship-air";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import type { ShipSystemsReport } from "@sidereal/sim/ship-systems";
import type world from "./index";
import { shipAirLeaks } from "./compartment-pressure";
import { isShipCrew } from "./ship-crew-access";
import { solvedShipPower } from "./ship-power";
import { fittedDevices } from "./ship-running";
import { shipPart, saveShipInstruments } from "./ship-parts-kept";
import { serviceStation } from "./ship-service-station";
import { wakeShipAir } from "./ship-rest";
import type { Samples } from "./ship-instruments";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = ViewCtx<InferSchema<typeof world>>["db"];
type Grid = { corePowered: boolean; supplyJson: string };
type Device = { id: string; mountId: string; definition: string };
export interface AirCheckpoint {
  at: number;
  flying: boolean;
  flight?: AirSystem;
  stores: AirStores;
  recovery: number;
  shore: boolean;
  coolAt?: number;
}

function airSystem(
  db: Reader,
  shipId: string,
  devices: readonly Device[],
  holes: number,
  grid?: Grid | null,
) {
  const units: (AirUnit & { mount: string })[] = [];
  let pumps = 0,
    crew = 0;
  const supply = grid?.corePowered
    ? (JSON.parse(grid.supplyJson) as Record<string, number>)
    : {};
  for (const { id, mountId, definition } of devices) {
    const cut = definition.lastIndexOf("/");
    const component = definition.slice(cut + 1).split("@")[0]!;
    if (
      !/^(life-support|oxygen-tank|air-filter|coolant-pump)\./.test(component)
    )
      continue;
    const part = prefabComponentDefinition(component, definition.slice(0, cut));
    if (!part) continue;
    const performance =
      db.shipComponentDamage?.id.find(shipId + "|" + mountId)?.performance ?? 1;
    const share = performance * (supply[mountId] ?? 0);
    if (part.kind === "coolant-pump") {
      pumps += share;
      continue;
    }
    const { airSupplyM3s, crewSupported, reserveCrewHours } = part.fluids;
    units.push({
      id,
      mount: mountId,
      share,
      airSupplyM3s,
      crewSupported,
      oxygen: reserveCrewHours,
      connected: performance > 0,
      maker: part.kind === "life-support",
      technology: part.technology ?? 1,
    });
  }
  units.sort((a, b) => (a.mount < b.mount ? -1 : a.mount > b.mount ? 1 : 0));
  // The implicit installation shares one bus. With ducts, only tanks on
  // an island with an intact plant can supply the cabin or receive oxygen.
  if (
    units.some((u) => u.oxygen) &&
    [...db.shipServiceRoute.by_ship.filter(shipId)].some(
      (r) => r.networkKind === "life_support",
    )
  ) {
    const raw = shipPart(db, "shipSystemsState", shipId)?.reportJson;
    const networks = raw ? (JSON.parse(raw) as ShipSystemsReport).networks : [];
    const ducts = networks.filter((n) => n.channel === "ventilation");
    for (const u of units) {
      u.network = ducts.findIndex((n) => n.members.includes(u.mount));
      if (u.oxygen)
        u.connected &&=
          u.network >= 0 &&
          units.some(
            (m) =>
              m.maker &&
              m.connected &&
              ducts[u.network!]!.members.includes(m.mount),
          );
    }
  }
  for (const actor of db.character.by_ship.filter(shipId)) {
    if (actor.connected !== false && !db.evaBody?.characterId.find(actor.id))
      crew++;
  }
  return { crew, units, pumps, holes };
}

export function airReadings(
  db: Reader,
  shipId: string,
  devices: readonly Device[],
  air?: AirCheckpoint,
  grid?: Grid | null,
) {
  if (!grid) return;
  const system = airSystem(db, shipId, devices, air?.flight?.holes ?? 0, grid);
  // The shared one-second sample already exists. Views never follow the
  // 20 Hz world clock, and inspecting a ship cannot change its balances.
  const tick =
    air && (air.flying || Object.values(air.stores).some((s) => s.rise))
      ? db.simulationSample?.id.find(0)?.tick
      : undefined;
  const elapsed = tick && air ? Math.max(0, Number(tick / 20n) - air.at) : 0;
  const running = !!air?.flying && elapsed <= 60;
  const projected = elapsed
    ? shipAir(air?.flight ?? system, air!.stores, elapsed, running).stores
    : air?.stores;
  return shipAir(system, projected ?? {}, 0, running).readings;
}

/** One checkpoint per half minute of occupied flight, plus changes of
 * activity. No per-step clock, background work or billing for sleeping ships. */
export function settleAir(
  db: Context["db"],
  shipId: string,
  now: number,
  flying: boolean,
  old?: AirCheckpoint,
  service?: "filter" | "water",
) {
  if (!service && !old && !flying) return;
  const elapsed = old ? Math.max(0, now - old.at) : 0;
  if (!service && flying && old?.flying && elapsed < 30) return old;
  const shore = !flying && !!serviceStation(db, shipId);
  if (
    !service &&
    !flying &&
    old &&
    !old.flying &&
    old.shore === shore &&
    (old.coolAt === undefined || now < old.coolAt)
  )
    return old;
  const holes = flying ? shipAirLeaks(db, shipId) : 0;
  const system = airSystem(
    db,
    shipId,
    fittedDevices(db, shipId),
    holes,
    solvedShipPower({ db }, shipId),
  );
  if (!system.units.length) return;
  // A gap in the sampling clock is downtime, never a long flight. Stopped
  // motors cool analytically on the next start, including after a long park.
  const running = !!old?.flying && elapsed <= 60;
  const prior = shipAir(
    old?.flight ?? system,
    old?.stores ?? {},
    elapsed,
    running,
  );
  const current = shipAir(system, prior.stores, 0, flying, shore);
  const { stores, readings } = current;
  if (service === "filter") {
    const worst = Object.values(stores).sort(
      (a, b) => (b.wear ?? 0) - (a.wear ?? 0),
    )[0];
    if (!worst?.wear) throw new SenderError("No worn air filter aboard");
    worst.wear = 0;
  } else if (service === "water") {
    const empty = [...readings].find(
      ([, r]) => r.waterMax && r.water! < r.waterMax,
    );
    if (!empty) throw new SenderError("No room for water in life support");
    const [id, r] = empty;
    stores[id]!.water = Math.min(r.waterMax!, r.water! + AIR.bottle);
  }
  const { recovery, coolSeconds } = service
    ? shipAir(system, stores, 0, flying)
    : current;
  const coolAt = coolSeconds === undefined ? undefined : now + coolSeconds;
  if ((old?.recovery ?? 1) !== recovery) wakeShipAir(db, shipId);
  if (
    old &&
    old.flying === flying &&
    old.shore === shore &&
    old.coolAt === coolAt &&
    old.recovery === recovery &&
    (!flying || JSON.stringify(old.flight) === JSON.stringify(system)) &&
    JSON.stringify(old.stores) === JSON.stringify(stores)
  )
    return old;
  return {
    at: now,
    flying,
    flight: flying ? system : undefined,
    stores,
    recovery,
    shore,
    coolAt,
  };
}

/** Called inside the same carried-item transaction that spends the kit or water. */
export function serviceAir(
  ctx: Context,
  actor: { id: string; shipId: string },
  service: "filter" | "water",
) {
  const { db } = ctx,
    { shipId } = actor,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const ship = db.ship.id.find(shipId);
  if (
    !ship ||
    db.evaBody.characterId.find(actor.id) ||
    (!ship.owner.isEqual(ctx.sender) && !isShipCrew(ctx, actor, shipId, now))
  )
    throw new SenderError("Board a ship you own or crew first");
  const raw = db.shipInstruments.shipId.find(shipId)?.samplesJson;
  const samples: Samples = raw ? JSON.parse(raw) : { heat: {}, tanks: {} };
  const air = settleAir(
    db,
    shipId,
    Number(now / 1000000n),
    !!samples.air?.flying,
    samples.air,
    service,
  );
  if (!air) throw new SenderError("No life support aboard");
  saveShipInstruments(db, shipId, raw, JSON.stringify({ ...samples, air }));
}
