/**
 * Cargo on a cargo grid (#1241) over a real websocket: a new ship stands at a berth, its owner buys two
 * tools, puts one into the crate on the cargo grid and one into a locker, drags the crate off the grid
 * and back, and sells straight out of the ship. The shop takes the tool in the crate, not the other one.
 */
import assert from "node:assert/strict";
import { KEYSTONE_FURNISH } from "../packages/content/src/station-furnish";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { shopLayout } from "../packages/content/src/station-shop-layout";
import { shopOffers, stationShop } from "../packages/content/src/station-shops";
import { tables } from "../packages/net/src/generated";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  normalizeCargoGridCoord,
} from "../packages/sim/src/cargo-containers";
import { prefabEvaModel } from "../packages/sim/src/eva";
import { prefabCargoSockets } from "../packages/sim/src/prefab-cargo-sockets";
import { FITTED_STORAGE } from "../packages/sim/src/fitted-storage";
import { prefabToShipMetres } from "../packages/sim/src/prefab-construction";
import { standsOnCargoGrid } from "../packages/sim/src/grid-storage";
import { shipLogicModel } from "../packages/sim/src/ship-logic-model";
import {
  fitBerth,
  shipDockProfile,
  withWorkingDoors,
} from "../packages/sim/src/station-docking";
import { wingToStation } from "../packages/sim/src/station-structure";
import {
  leaveNativePilot,
  STARTER_CATALOG,
  STARTER_PREFAB,
  walkStarterTo,
} from "./native-starter-smoke";
import { patient, takeSeat } from "./station-dock-smoke";
import {
  leaveStationCleanly,
  placeKeystone,
  putAboard,
  shuttleHome,
  stationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
let serial = 0;
const operation = () => `grid-smoke-${Date.now()}-${++serial}`;
const TOOL = "repair-tool";

export async function gridCrateSmoke(
  client: Client,
  shortWait: Wait,
  operator: Operator,
) {
  const wait = patient(shortWait);
  const doc = STARTER_PREFAB,
    logic = shipLogicModel(doc, STARTER_CATALOG)!,
    doors = new Set(logic.doors.map(({ doorId }) => doorId)),
    fit = fitBerth(
      plan,
      "N2",
      withWorkingDoors(
        shipDockProfile(prefabEvaModel(doc, STARTER_CATALOG), doc.sizeClass),
        (id) => doors.has(id),
      ),
    );
  assert(fit.ok);
  const { pose } = fit.fit;
  const p = await stationPlayer(client, wait, "Grid One");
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
        tables.ownConstructionLocation,
        tables.ownSimulationStats,
        tables.ownInventoryItems,
        tables.ownInventoryState,
        tables.ownCarriedInventoryRevisions,
        tables.ownReachableCargoContainers,
        tables.ownReachableCargoItems,
        tables.ownCharacterWallet,
        tables.ownCargoResaleOffers,
      ]);
    await wait(() => applied, "cargo and shop rows");
    const shipId = p.actor().shipId,
      motion = c.db.visibleShipMotion.shipId.find(shipId)!,
      stationId = "keystone-test";
    // The station comes to the ship: it stands at the place where the berth holds it.
    placeKeystone(
      operator,
      motion,
      motion.systemId,
      [p.actor().id],
      undefined,
      { at: [pose.x, pose.y], heading: motion.heading - pose.heading },
    );
    await wait(
      () => !!c.db.visibleStations.stationId.find(stationId),
      "the station is known",
    );
    await takeSeat(p);
    await c.reducers.requestStationBerth({
      stationId,
      berthId: "N2",
      operationId: operation(),
    });
    await wait(
      () => c.db.ownStationBerth.shipId.find(shipId)?.phase === "docked",
      "held at the berth",
    );
    await leaveNativePilot(c);

    // Two tools from the shop.
    const shop = stationShop("general")!,
      layout = shopLayout({ plan, furnish: KEYSTONE_FURNISH }, shop)!,
      desk = wingToStation(
        plan.wings.find((w) => w.id === layout.wing)!,
        layout.desks[0]!.at,
      );
    const toCounter = async () => {
      await putAboard(operator, p, wait, stationId, layout.rooms[0]);
      await p.walkTo([desk]);
    };
    const tools = () =>
      [...c.db.ownInventoryItems.iter()].filter((i) => i.definitionId === TOOL);
    const own = new Set(tools().map(({ id }) => id));
    const bought = () => tools().filter(({ id }) => !own.has(id));
    await toCounter();
    await c.reducers.claimTestAllowance({ operationId: operation() });
    // The price rises as the shelf empties: this is the most they would pay for one.
    const listed = shopOffers(shop).find(
        (o) => o.definitionId === TOOL && o.quality === "common",
      )!.price,
      most = BigInt(listed * 2);
    for (const n of [1, 2]) {
      await c.reducers.buyShopItem({
        shopId: shop.id,
        definitionId: TOOL,
        quality: "common",
        quantity: 1,
        expectedUnitPrice: most,
        expectedRevision: [...c.db.ownInventoryState.iter()][0]!.revision,
        operationId: operation(),
      });
      await wait(() => bought().length === n, `tool ${n} is carried`);
    }
    const [forCrate, forLocker] = bought().map(({ id }) => id);
    await shuttleHome(operator, p, wait, shipId);
    // Like the game: from here on they walk in the directions of the ship, not of the station.
    await p.push(0, 0);

    // One into the crate that stands on the cargo grid, one into a locker of the cabin.
    const crate = () =>
      [...c.db.ownShipCargoContainers.iter()].find((r) => r.shipId === shipId)!;
    const crateId = crate().id,
      spec = cargoContainerSpec(crate().sizeClass)!,
      size = cargoFootprintForRotation(spec, crate().quarterTurns)!,
      home = { x: crate().x, y: crate().y },
      onGrid = () => standsOnCargoGrid(doc, 0, crate());
    assert(onGrid(), "the crate of a new ship stands on its cargo grid");
    const store = async (
      itemId: string,
      spots: readonly (readonly [number, number])[],
      find: () => string | undefined,
      what: string,
    ) => {
      const tried: string[] = [];
      for (const spot of spots) {
        await walkStarterTo(c, spot).catch((error) =>
          tried.push(String(error).slice(0, 160)),
        );
        const until = Date.now() + 3000;
        while (!find() && Date.now() < until)
          await new Promise((r) => setTimeout(r, 50));
        if (find()) break;
        tried.push(`nothing at ${spot}, standing at ${p.at()}`);
      }
      const containerId = find();
      assert(containerId, `${what} in reach: ${tried.join("; ")}`);
      const item = c.db.ownCarriedInventoryRevisions.id.find(itemId)!,
        from = c.db.ownInventoryItems.id.find(itemId)!.containerId;
      await c.reducers.transferScopedCargoItem({
        operationId: operation(),
        itemId,
        expectedItemRevision: item.revision,
        sourceContainerId: from,
        expectedSourceRevision:
          c.db.ownCarriedInventoryRevisions.id.find(from)!.revision,
        destinationContainerId: containerId,
        expectedDestinationRevision:
          c.db.ownReachableCargoContainers.id.find(containerId)!.revision,
        expectedCharacterRevision: [...c.db.ownInventoryState.iter()][0]!
          .revision,
        x: 0,
        y: 0,
        rotated: false,
      });
      await wait(
        () =>
          c.db.ownReachableCargoItems.id.find(itemId)?.containerId ===
          containerId,
        `the tool is in the ${what}`,
      );
    };
    const reach = (
      test: (r: { id: string; placedObjectId: string }) => boolean,
    ) => [...c.db.ownReachableCargoContainers.iter()].find(test)?.id;
    // Crates stand in metres of the plan, people walk in metres of the ship. One side is an aisle.
    const { x, y } = home,
      toShip = prefabToShipMetres(doc);
    await store(
      forCrate!,
      [
        toShip([x + 0.5, y - 0.6]),
        toShip([x + size.width / 2, y - 0.6]),
        toShip([x + size.width / 2, y + size.height + 0.6]),
        toShip([x + size.width + 0.6, y + size.height / 2]),
        toShip([x - 0.5, y + size.height / 2]),
      ],
      () => reach((r) => r.id === crateId),
      "crate",
    );

    // Letting go of a dragged crate asks for the place its outline shows: the nearest half metre.
    const drag = async (pointer: readonly [number, number]) => {
      const to = {
        x: normalizeCargoGridCoord(pointer[0] - size.width / 2),
        y: normalizeCargoGridCoord(pointer[1] - size.height / 2),
      };
      const row = crate();
      await c.reducers.moveCargoContainer({
        containerId: crateId,
        deckId: row.deckId,
        ...to,
        quarterTurns: row.quarterTurns,
        expectedRevision: row.revision,
        operationId: operation(),
      });
      await wait(
        () => crate().x === to.x && crate().y === to.y,
        "the crate stands where its outline was",
      );
    };
    const room = doc.rooms.find(({ cargoGrid }) => cargoGrid)!.rect;
    let away: readonly [number, number] | undefined, why: unknown;
    search: for (let gy = room[1]; gy + size.height <= room[3]; gy += 0.5)
      for (let gx = room[0]; gx + size.width <= room[2]; gx += 0.5) {
        const at = { ...crate(), x: gx, y: gy };
        if (standsOnCargoGrid(doc, 0, at)) continue;
        // The hand is never exactly on the raster.
        const pointer = [
          gx + size.width / 2 + 0.11,
          gy + size.height / 2 - 0.08,
        ] as const;
        try {
          await drag(pointer);
          away = pointer;
          break search;
        } catch (error) {
          why = error;
        }
      }
    assert(away, `a place beside the cargo grid: ${String(why)}`);
    assert(!onGrid(), "beside the grid now");
    await drag([
      home.x + size.width / 2 - 0.09,
      home.y + size.height / 2 + 0.1,
    ]);
    assert(onGrid(), "back on the grid");

    const lockers = prefabCargoSockets(doc, 0, STARTER_CATALOG).filter(
      ({ key, designId }) =>
        key.startsWith("cabin/") && !FITTED_STORAGE[designId],
    );
    await store(
      forLocker!,
      lockers.flatMap(({ approachesM }) => approachesM),
      () =>
        reach((r) => lockers.some(({ key }) => r.placedObjectId.endsWith(key))),
      "locker",
    );

    // At the counter: the crate is for sale, the locker is not, and says why.
    await toCounter();
    await wait(
      () =>
        !c.db.ownReachableCargoContainers.id.find(crateId) &&
        !c.db.ownReachableCargoItems.id.find(forCrate!) &&
        !c.db.ownReachableCargoItems.id.find(forLocker!),
      "leaving the ship ends reach of the grid crate and locker",
    );
    const offer = (id: string) => c.db.ownCargoResaleOffers.itemId.find(id);
    await wait(
      () => !!offer(forCrate!) && !!offer(forLocker!),
      "the shop sees the cargo of the ship",
    );
    assert.equal(offer(forCrate!)!.refusal, "");
    assert.match(offer(forLocker!)!.refusal, /cargo grid/);
    const credits = () => [...c.db.ownCharacterWallet.iter()][0]!.credits,
      before = credits();
    const sell = (itemId: string, operationId = operation()) => ({
      shopId: shop.id,
      itemId,
      expectedCredits: 1n,
      operationId,
    });
    await assert.rejects(
      c.reducers.sellShipCargo(sell(forLocker!)),
      /cargo grid/,
    );
    const sale = sell(forCrate!);
    await c.reducers.sellShipCargo(sale);
    await wait(() => credits() > before, "the shop pays");
    const paid = credits() - before;
    // The same sale sent again pays once.
    await c.reducers.sellShipCargo(sale);
    await wait(() => !offer(forCrate!), "sold out of the crate");
    assert(offer(forLocker!), "the tool in the locker is still there");
    assert.equal(credits(), before + paid);
    return { draggedTo: away, paid: Number(paid), lockerRefused: true };
  } finally {
    await leaveStationCleanly(operator, p, wait);
    await c.reducers
      .leaveStationBerth({ operationId: operation() })
      .catch(() => {});
    c.disconnect();
  }
}
