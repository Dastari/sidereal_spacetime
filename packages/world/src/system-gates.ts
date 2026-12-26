/**
 * The jump gates of a star system map become the gates of the world (#876, #1490): placed, turned, named
 * and connected in pairs. What a gate may do is decided by `gate-place.ts` in the rules. The world holds
 * the gates; a map only shows them, so a gate that a map does not know is never forgotten.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { gateLook } from "@sidereal/content/jump-gates";
import { SERVICE_DEPOTS } from "@sidereal/content/star-systems";
import type { MapGate, SystemMapDocument } from "@sidereal/content/system-map";
import { connectGates, gatePlaceProblems } from "@sidereal/sim/gate-place";
import { gateParts, gateWayOut } from "@sidereal/sim/jump-gate";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import {
  createDefaultTransitStructureSpec,
  DEFAULT_JUMP_GATE_SPEC,
} from "@sidereal/sim/transit-gate";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionsIn } from "./ship-motion";
import { writeStation } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { gateIsBusy, newGateState } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Structure = NonNullable<
  ReturnType<Context["db"]["transitGateStructure"]["gateId"]["find"]>
>;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
export interface MapGateHooks {
  /** A row as it was, before it changes or goes. */
  onGate?: (row: Structure, gone: boolean) => void;
  onGatePart?: (row: Host) => void;
  /** Gates that were taken away and come back. */
  restoreGate?: (id: string) => Structure | undefined;
  restoreGatePart?: (stationId: string) => Host | undefined;
  /** Where gates of this map stood before, when the whole map from then comes back. */
  stoodAt?: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
  /** Where gates led, also those of other systems. */
  gateLinks?: ReadonlyMap<string, string>;
  /** For whoever decides about it: what happens besides the lines of the map. */
  say?: (line: string) => void;
}
const fail = (message: string): never => {
  throw new SenderError(message);
};
const SHIP_RADIUS_M = 12,
  /** Between a ship and the walls that come. */
  SHIP_GAP_M = 20,
  /** For a gate that has no other one to learn from. */
  POWER_MW = 50;
const lookIdOf = ({ specJson }: Structure) =>
  (JSON.parse(specJson) as { look?: string }).look ?? "";
const partsOf = (gate: Structure) => {
  const look = gateLook(lookIdOf(gate));
  return look ? gateParts(gate.gateId, look, gate) : [];
};
const turned = (a: number, b: number) => Math.abs(Math.sin((a - b) / 2)) > 1e-9;

/**
 * Checks the gates of a map against the world. Throws what is wrong; nothing has happened then. The
 * answer writes them. Undefined: the map says nothing about gates.
 */
export function planMapGates(
  ctx: Context,
  doc: SystemMapDocument,
  hooks: MapGateHooks = {},
): (() => void) | undefined {
  const { db } = ctx,
    { gates } = doc;
  if (!gates || !db.transitGateStructure) return undefined;
  const all = new Map(
      [...db.transitGateStructure.iter()].map((row) => [row.gateId, row]),
    ),
    here = [...all.values()].filter(({ systemId }) => systemId === doc.id),
    wanted = new Map(gates.map((gate) => [gate.id, gate])),
    gone = here.filter(({ gateId }) => !wanted.has(gateId)),
    nameOf = (id: string) =>
      wanted.get(id)?.name ?? all.get(id)?.name ?? "that gate";

  // ---------------------------------------------------------------- places
  const placed = new Map<string, MapGate>(),
    renamed = new Map<string, MapGate>();
  for (const gate of gates) {
    const old = all.get(gate.id);
    if (old && old.systemId !== doc.id)
      fail(`${gate.name} stands in another star system`);
    if (gate.name.trim().length < 2 || gate.name.trim().length > 64)
      fail("The name of a jump gate has 2 to 64 characters");
    const moved = !old || old.x !== gate.x || old.y !== gate.y,
      look = old ? lookIdOf(old) : "";
    if (
      moved ||
      turned(old.heading, gate.heading) ||
      look !== (gate.look ?? "")
    )
      placed.set(gate.id, gate);
    else if (old.name !== gate.name.trim()) renamed.set(gate.id, gate);
  }
  const parts = new Set(
      [...all.values()].flatMap((row) =>
        partsOf(row).map(({ stationId }) => stationId),
      ),
    ),
    stations = placed.size
      ? [...db.stationPlanHost.by_system.filter(doc.id)]
          .filter(({ stationId }) => !parts.has(stationId))
          .map((host) => {
            const station = stationStructureFor(db, host);
            return {
              name: host.name,
              distanceM: (at: { x: number; y: number }) =>
                stationDistanceM(host, at, station),
            };
          })
      : [];
  for (const gate of placed.values()) {
    const old = all.get(gate.id),
      stays = old && old.x === gate.x && old.y === gate.y,
      stood = hooks.stoodAt?.get(gate.id),
      returns = stood?.x === gate.x && stood.y === gate.y,
      [problem] = gatePlaceProblems(
        gate,
        // What stood there before may stay there and turn, or come back among the same neighbours.
        stays
          ? { worlds: [], gates: [] }
          : returns
            ? { worlds: [], gates: [], stations }
            : { worlds: doc.bodies, gates, stations },
      );
    if (problem) fail(`${gate.name}: ${problem}`);
    const walls = gateParts(gate.id, gateLook(gate.look)!, gate).map((part) => {
      const station = stationStructureFor(db, part);
      return (at: { x: number; y: number }) =>
        stationDistanceM(part, at, station);
    });
    const inTheWay = (
      name: string,
      at: { x: number; y: number },
      radiusM: number,
    ) => {
      if (walls.some((distance) => distance(at) < radiusM + SHIP_GAP_M))
        fail(`${name} is where ${gate.name} will stand`);
    };
    for (const ship of shipMotionsIn(db, doc.id))
      inTheWay(
        db.ship.id.find(ship.shipId)?.name ?? "A ship",
        ship,
        shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? SHIP_RADIUS_M,
      );
    for (const body of db.evaBody?.iter() ?? [])
      if (body.systemId === doc.id)
        inTheWay(
          db.character.id.find(body.characterId)?.name ?? "Somebody",
          body,
          1,
        );
    const depot = SERVICE_DEPOTS[doc.id];
    if (old && !stays && depot?.gateId === gate.id)
      hooks.say?.(`${depot.name} goes with ${gate.name}`);
  }

  // ----------------------------------------------------------- connections
  const before = new Map(
      [...all.values()].map((row) => [row.gateId, row.destinationGateId]),
    ),
    now = new Map(before),
    wishes = new Map<string, string>();
  for (const { id } of gates) if (!now.has(id)) now.set(id, "");
  for (const { gateId } of gone) wishes.set(gateId, "");
  for (const [id, to] of hooks.gateLinks ?? [])
    if (now.has(id) && (!to || now.has(to)) && now.get(id) !== to)
      wishes.set(id, to);
  for (const { id, destinationGateId = "" } of gates)
    if (now.get(id) !== destinationGateId) wishes.set(id, destinationGateId);
  let links: Map<string, string>;
  try {
    links = connectGates(now, wishes, nameOf);
  } catch (error) {
    return fail((error as Error).message);
  }
  for (const { gateId } of gone) links.delete(gateId);

  const said = new Set<string>();
  for (const [id, to] of links) {
    if (to === (before.get(id) ?? "") || said.has(id)) continue;
    if (to) said.add(to);
    hooks.say?.(
      to
        ? `${nameOf(id)} and ${nameOf(to)} lead to each other`
        : `${nameOf(id)} leads nowhere from now on`,
    );
  }
  const touched = new Set([
    ...placed.keys(),
    ...gone.map(({ gateId }) => gateId),
    ...[...links].flatMap(([id, to]) =>
      to === (before.get(id) ?? "") ? [] : [id],
    ),
  ]);
  for (const id of touched)
    if (gateIsBusy(db, id))
      fail(`A ship is on its way through ${nameOf(id)}. Wait until it is out`);
  for (const row of gone)
    for (const { stationId } of partsOf(row))
      if ([...db.stationVisit.by_station.filter(stationId)].length)
        fail(`Someone is on ${row.name}`);
  if ([...placed.keys()].some((id) => !all.has(id) && !hooks.restoreGate?.(id)))
    hooks.say?.(
      "A new gate is for testers only, until its two halves are shown to everybody",
    );

  // ---------------------------------------------------------------- writing
  return () => {
    const micros = ctx.timestamp.microsSinceUnixEpoch;
    for (const row of gone) {
      for (const { stationId } of partsOf(row)) {
        const host = db.stationPlanHost.stationId.find(stationId);
        if (!host) continue;
        hooks.onGatePart?.(host);
        db.stationPlanHost.stationId.delete(stationId);
      }
      hooks.onGate?.(row, true);
      db.transitGateState.gateId.delete(row.gateId);
      db.transitGateStructure.gateId.delete(row.gateId);
    }
    for (const gate of [...placed.values(), ...renamed.values()]) {
      const { id, x, y, heading } = gate,
        old = all.get(id),
        kept = old ?? hooks.restoreGate?.(id),
        name = gate.name.trim(),
        lookId = gate.look ?? "",
        // Another gate of this look, or one of its own.
        like =
          kept ?? [...all.values()].find((row) => lookIdOf(row) === lookId),
        spec = like
          ? { ...JSON.parse(like.specJson), ...(lookId && { look: lookId }) }
          : createDefaultTransitStructureSpec("jump_gate", { look: lookId }),
        look = gateLook(lookId);
      // Raiders have their own gates: a gate that becomes one, or no longer is one, changes its colours.
      if (look?.factionId !== (like && gateLook(lookIdOf(like))?.factionId))
        spec.factionPaletteId =
          look?.factionId ?? DEFAULT_JUMP_GATE_SPEC.factionPaletteId;
      const factionPaletteId: string = spec.factionPaletteId;
      for (const part of look ? gateParts(id, look, gate) : []) {
        const stands = db.stationPlanHost.stationId.find(part.stationId);
        writeStation(ctx, {
          ...{ ...part, systemId: doc.id, name, factionId: factionPaletteId },
          stage:
            (stands ?? hooks.restoreGatePart?.(part.stationId))?.stage ??
            "testers",
        });
      }
      const place = {
        ...{ name, x, y, heading, systemId: doc.id, factionPaletteId },
        ...{ specJson: JSON.stringify(spec), updatedMicros: micros },
      };
      if (old) {
        hooks.onGate?.(old, false);
        db.transitGateStructure.gateId.update({
          ...{ ...old, ...place },
          revision: old.revision + 1n,
        });
        continue;
      }
      const made: Structure = {
        ...{ gateId: id, kind: spec.kind },
        ...{ destinationSystemId: "", destinationGateId: "" },
        ...{ destinationX: 0, destinationY: 0, destinationHeading: 0 },
        powerAvailableMW: like?.powerAvailableMW ?? POWER_MW,
        powered: kept?.powered ?? true,
        ...{ faultCode: "", lifecycle: kept?.lifecycle ?? "active" },
        ...{ revision: (kept?.revision ?? 0n) + 1n },
        createdMicros: kept?.createdMicros ?? micros,
        ...place,
      };
      db.transitGateStructure.insert(made);
      db.transitGateState.insert(newGateState(made, micros));
    }
    // Every gate knows where its ships come out, also the ones in other systems.
    for (const row of [...db.transitGateStructure.iter()]) {
      const to = links.get(row.gateId) ?? row.destinationGateId,
        other = to ? db.transitGateStructure.gateId.find(to) : undefined;
      // A way without a gate at its end has a place of its own.
      if (to && !other) continue;
      const out = other ? gateWayOut(other) : { x: 0, y: 0, heading: 0 },
        next = {
          destinationSystemId: other?.systemId ?? "",
          destinationGateId: to,
          ...{ destinationX: out.x, destinationY: out.y },
          destinationHeading: out.heading,
        };
      if (
        Object.entries(next).every(
          ([key, value]) => row[key as keyof typeof next] === value,
        )
      )
        continue;
      // As it was before all of this, once.
      if (
        all.has(row.gateId) &&
        !placed.has(row.gateId) &&
        !renamed.has(row.gateId)
      )
        hooks.onGate?.(row, false);
      db.transitGateStructure.gateId.update({
        ...{ ...row, ...next },
        ...{ revision: row.revision + 1n, updatedMicros: micros },
      });
    }
  };
}
