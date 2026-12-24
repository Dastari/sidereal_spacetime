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
import { prefabWalkRoute } from "../packages/sim/src/prefab-construction";
import { prefabFlightModel } from "../packages/sim/src/prefab-flight";
import { shipLogicModel } from "../packages/sim/src/ship-logic-model";
import { prefabEvaModel } from "../packages/sim/src/eva";
import {
  fitBerth,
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
import { patient } from "./station-dock-smoke";
import { placeKeystone, stationPlayer } from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = (reducer: string, ...args: string[]) => void;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let serial = 0;
const operation = () => `cargo-smoke-${Date.now()}-${++serial}`;

export const FREIGHTER = { prefabId: "fed.m.heron-fleet", catalog: 4 };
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
    "false",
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
    await c.reducers.requestStationBerth({
      stationId,
      berthId: bay.berth,
      operationId: operation(),
    });
    await wait(() => claim()?.phase === "docked", "held at the cargo bay");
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
    search: for (let y = room.rect[1]; y < room.rect[3]; y += 0.5)
      for (let x = room.rect[2] - 1; x >= room.rect[0]; x -= 0.5) {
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

    const panel = logic.panels.find(
      ({ side, room: at, deviceId }) =>
        side === "interior" && at === door.room && /inside/.test(deviceId),
    )!;
    await walkTo(panel.front);
    await c.reducers.pressShipButton({ shipId, deviceId: panel.deviceId });
    const started = Date.now(),
      seen = new Set<string>();
    const until = async (done: () => boolean, what: string) => {
      for (const end = Date.now() + 150_000; !done(); await sleep(50)) {
        for (const row of c.db.visibleStationCargo.iter()) seen.add(row.place);
        assert(
          Date.now() < end,
          `${what}: ${JSON.stringify([...c.db.ownStationCargo.iter()].map((r) => [r.place, r.released, r.note]))}`,
        );
      }
    };
    await until(
      () => ids.every((id) => own(id)?.place === "store"),
      "two crates in the store",
    );
    assert(seen.has("beam") && seen.has("landing"));
    assert(!added().length, "no longer aboard");
    const unloadMs = Date.now() - started;
    // The open hold has no air, so the player without a suit dies there and comes back a little later.
    // The dead give no orders.
    await until(
      () => [...c.db.ownCharacterVitals.iter()][0]?.state === "active",
      "alive again",
    );
    await release([ids[0]!], true);
    await until(() => added().length === 1, "one crate back aboard");
    assert.equal(added()[0]!.id, ids[0]);
    await wait(() => !own(ids[0]!), "nothing left of it at the station");
    assert.equal(own(ids[1]!)?.place, "store");
    return { bay: bay.id, unloadMs, loadMs: Date.now() - started - unloadMs };
  } finally {
    c.disconnect();
  }
}
