/**
 * A station's large cargo bay (#490) over real websockets: a freighter is held in front of bay C1, its
 * owner releases crates, the beams carry them out and the lifts take them away, and one comes back.
 */
import assert from "node:assert/strict";
import { prefabById } from "../packages/content/src/prefabs/index";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { tables } from "../packages/net/src/generated";
import { prefabComponentCatalogFor } from "../packages/sim/src/prefab-catalog";
import { prefabPilotPose } from "../packages/sim/src/construction-pilot";
import { prefabCargoSockets } from "../packages/sim/src/prefab-cargo-sockets";
import { prefabWalkRoute } from "../packages/sim/src/prefab-construction";
import { waitForServerTicks } from "./smoke-runner";
import { prefabFlightModel } from "../packages/sim/src/prefab-flight";
import { shipLogicModel } from "../packages/sim/src/ship-logic-model";
import { prefabEvaModel } from "../packages/sim/src/eva";
import {
  fitBerth,
  motionInStation,
  shipDockProfile,
  withWorkingDoors,
} from "../packages/sim/src/station-docking";
import {
  acquireNativePilot,
  leaveNativePilot,
  STARTER_CATALOG,
  STARTER_PREFAB_ID,
  walkNative,
} from "./native-starter-smoke";
import { patient, requestBerthFresh } from "./station-dock-smoke";
import {
  leaveStationCleanly,
  placeKeystone,
  stationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = (reducer: string, ...args: string[]) => void;
let serial = 0;
const operation = () => `cargo-smoke-${Date.now()}-${++serial}`;

export const FREIGHTER = { prefabId: "fed.l.albatross-plan", catalog: 4 };
export const freighterModel = () => {
  const doc = prefabById(FREIGHTER.prefabId)!,
    catalog = prefabComponentCatalogFor(
      `ship-components-v1@${FREIGHTER.catalog}`,
    ),
    eva = prefabEvaModel(doc, catalog),
    logic = shipLogicModel(doc, catalog)!,
    doors = new Set(logic.doors.map(({ doorId }) => doorId));
  const profile = withWorkingDoors(shipDockProfile(eva, doc.sizeClass), (id) =>
    doors.has(id),
  );
  return { doc, catalog, eva, logic, profile };
};
/** New players begin with this ship. */
export const setStarter = (
  operator: Operator,
  prefabId: string,
  revision: string,
) =>
  operator(
    "operator_set_starter_prefab",
    JSON.stringify(operation()),
    JSON.stringify(prefabId),
    JSON.stringify(revision),
    "true",
  );

export async function stationCargoSmoke(
  client: Client,
  shortWait: Wait,
  operator: Operator,
) {
  const wait = patient(shortWait);
  const { doc, catalog, eva, logic, profile } = freighterModel(),
    bay = plan.cargoBays![0]!,
    fit = fitBerth(plan, bay.berth, profile);
  assert(fit.ok);
  const { pose, entryId } = fit.fit,
    door = eva.entries.find(({ id }) => id === entryId)!;
  setStarter(operator, FREIGHTER.prefabId, `ship-components-v1@4`);
  let p: Awaited<ReturnType<typeof stationPlayer>>;
  try {
    p = await stationPlayer(client, wait, "Freight One");
  } finally {
    setStarter(operator, STARTER_PREFAB_ID, STARTER_CATALOG.revision);
  }
  const { c } = p;
  try {
    let applied = false;
    c.subscriptionBuilder()
      .onApplied(() => (applied = true))
      .subscribe([
        tables.ownAuthoredFlights,
        tables.ownShipPower,
        tables.ownAuthoredFlightPhysics,
        tables.ownStationBerth,
        tables.ownShipCargoContainers,
        tables.ownStationCargo,
        tables.visibleStationCargo,
        tables.visibleShipLogic,
        tables.ownConstructionLocation,
        tables.ownCharacterVitals,
        tables.ownSimulationStats,
        tables.ownInventoryItems,
        tables.ownInventoryState,
        tables.ownReachableCargoContainers,
        tables.ownReachableCargoItems,
      ]);
    await wait(() => applied, "cargo rows");
    const shipId = p.actor().shipId,
      motion = c.db.visibleShipMotion.shipId.find(shipId)!,
      stationId = "keystone-test";
    // The station comes to the ship: it stands at the place where the bay holds it.
    placeKeystone(
      operator,
      motion,
      motion.systemId,
      [p.actor().id],
      undefined,
      {
        at: [pose.x, pose.y],
        heading: motion.heading - pose.heading,
      },
    );
    await wait(
      () => !!c.db.visibleStations.stationId.find(stationId),
      "the station is known",
    );
    const walkTo = async (to: readonly [number, number]) => {
      const { localX, localY } = p.actor();
      for (const [x, y] of prefabWalkRoute(doc, catalog, [localX, localY], to))
        await walkNative(c, x, y);
    };
    const seat = prefabPilotPose(prefabFlightModel(doc, catalog).station!);
    await walkTo(seat.approach);
    await acquireNativePilot(c);
    const claim = () => c.db.ownStationBerth.shipId.find(shipId);
    await requestBerthFresh(
      p,
      stationId,
      bay.berth,
      "station-cargo:request-berth",
    );
    await wait(
      () => claim()?.phase === "docked",
      "held at the cargo bay",
    ).catch((error) => {
      const host = c.db.visibleStations.stationId.find(stationId)!,
        ship = c.db.visibleShipMotion.shipId.find(shipId)!,
        at = claim();
      throw Error(
        `${error}: ${JSON.stringify({ phase: at?.phase, berth: at?.berthId, to: [at?.toX, at?.toY, at?.toHeading], ship: motionInStation(host, ship), seat: [...c.db.ownAuthoredFlights.iter()][0]?.seatState })}`,
      );
    });
    await leaveNativePilot(c);

    // Two crates near the door, by the reducer that players use.
    const room = doc.rooms.find(({ id }) => id === door.room)!,
      crates = () =>
        [...c.db.ownShipCargoContainers.iter()].filter(
          (row) => row.shipId === shipId,
        );
    const already = new Set(crates().map(({ id }) => id));
    const deckId = [...c.db.ownConstructionLocation.iter()][0]!.deckId;
    const added = () => crates().filter(({ id }) => !already.has(id));
    let why: unknown;
    assert(room.cargoGrid);
    search: for (const y of [room.cargoGrid[3] - 1, room.cargoGrid[1]])
      for (const x of [17, 16]) {
        const before = added().length;
        if (before === 2) break search;
        try {
          await c.reducers.placeCargoContainer({
            shipId,
            deckId,
            sizeClass: "cargo-crate-small",
            x,
            y,
            quarterTurns: 0,
            label: "Smoke",
            expectedRevision: c.db.ownShips.id.find(shipId)!.revision,
            operationId: operation(),
          });
          await wait(() => added().length > before, "crate placed");
          // Side by side, not on each other.
          if (added().some((row) => row.baseZm > 0)) break search;
        } catch (error) {
          why = error;
        }
      }
    const ids = added().map(({ id }) => id);
    assert.equal(ids.length, 2, `crates in the hold: ${String(why)}`);
    const release = (containerIds: string[], load: boolean) =>
      c.reducers.releaseStationCargo({
        stationId,
        bayId: bay.id,
        shipId,
        containerIds,
        load,
        operationId: operation(),
      });
    const own = (id: string) => c.db.ownStationCargo.containerId.find(id);
    await release(ids, false);
    await wait(() => own(ids[0]!)?.note === "door", "the door is shut");

    // Put on the freighter's EVA suit before opening the cargo hold to vacuum so a slow
    // machine never lets the player suffocate between bay steps (#970).
    const suitSocket = prefabCargoSockets(doc, 0, catalog).find(
      ({ key }) => key === "suit/cabin.locker.suit",
    );
    if (suitSocket?.approachesM[0]) {
      await walkTo(suitSocket.approachesM[0]);
      const suitParts = () =>
        [...c.db.ownReachableCargoItems.iter()].filter(({ definitionId }) =>
          definitionId.startsWith("wardrobe-suit-"),
        );
      await wait(
        () => suitParts().length > 0,
        "freighter suit locker in reach",
      );
      for (const itemId of suitParts().map(({ id }) => id)) {
        const part = c.db.ownReachableCargoItems.id.find(itemId)!;
        await c.reducers.equipScopedCargoItem({
          operationId: operation(),
          itemId,
          expectedItemRevision: part.revision,
          sourceContainerId: part.containerId,
          expectedSourceRevision: c.db.ownReachableCargoContainers.id.find(
            part.containerId,
          )!.revision,
          expectedCharacterRevision: [...c.db.ownInventoryState.iter()][0]!
            .revision,
        });
        await wait(
          () => !!c.db.ownInventoryItems.id.find(itemId)?.equipmentSlot,
          part.definitionId + " is on",
        );
      }
    }

    const panel = logic.panels.find(
      ({ side, room: at, deviceId }) =>
        side === "interior" && at === door.room && /inside/.test(deviceId),
    )!;
    await walkTo(panel.front);
    await c.reducers.pressShipButton({ shipId, deviceId: panel.deviceId });
    const started = Date.now(),
      seen = new Set<string>();
    const readTick = () => [...c.db.ownSimulationStats.iter()][0]?.tick;
    const until = async (
      done: () => boolean,
      what: string,
      maxTicks = 3000n,
    ) => {
      await waitForServerTicks({
        done,
        message: what,
        readTick,
        maxTicks,
        pollMs: 50,
        onPoll: () => {
          for (const row of c.db.visibleStationCargo.iter())
            seen.add(row.place);
        },
        diagnostics: () =>
          JSON.stringify({
            cargo: [...c.db.ownStationCargo.iter()].map((r) => [
              r.place,
              r.released,
              r.note,
            ]),
            vitals: [...c.db.ownCharacterVitals.iter()][0]?.state ?? null,
          }),
      });
    };
    await until(
      () => ids.every((id) => own(id)?.place === "store"),
      "two crates in the store",
    );
    assert(seen.has("beam") && seen.has("landing"));
    assert(!added().length, "no longer aboard");
    const unloadMs = Date.now() - started;
    // Guard against any residual recovery before issuing the load order.
    await until(
      () => [...c.db.ownCharacterVitals.iter()][0]?.state === "active",
      "alive again",
      1200n,
    );
    const request = {
      stationId,
      bayId: bay.id,
      shipId,
      containerIds: [ids[0]!],
      load: true,
      speed: 1,
    };
    const [target] = JSON.parse(await c.procedures.previewDockCrane(request));
    assert(!target.reason, target.reason);
    // Move and turn the offered ghost before confirming.
    Object.assign(target, { x: 16.5, y: 6, quarterTurns: 1 });
    const preview = JSON.stringify([target]);
    await c.reducers.orderDockCrane({
      ...request,
      preview,
      operationId: operation(),
    });
    await until(
      () => !!c.db.visibleStationCargo.containerId.find(ids[0]!)?.craneSpeed,
      "crane takes the crate",
    );
    await until(() => added().length === 1, "one crate back aboard");
    assert.equal(added()[0]!.id, ids[0]);
    assert.equal(added()[0]!.quarterTurns, target.quarterTurns);
    assert.deepEqual([added()[0]!.x, added()[0]!.y], [target.x, target.y]);
    await until(() => !own(ids[0]!), "nothing left of it at the station", 600n);
    assert.equal(own(ids[1]!)?.place, "store");
    return { bay: bay.id, unloadMs, loadMs: Date.now() - started - unloadMs };
  } finally {
    await leaveStationCleanly(operator, p, wait);
    await c.reducers
      .leaveStationBerth({ operationId: operation() })
      .catch(() => {});
    await c.reducers
      .cancelStationBerth({ operationId: operation() })
      .catch(() => {});
    c.disconnect();
  }
}
