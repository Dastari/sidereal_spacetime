import assert from "node:assert/strict";
import type { DbConnection } from "../packages/net/src/generated";
import { operatorCall } from "./smoke-operator";
import type { visitorRoomsSmoke } from "./visitor-rooms-smoke";
type Fixture = Parameters<typeof visitorRoomsSmoke>[0];
/** Real scoped inventory and nozzle commands. The isolated operator moves the test bodies. */
export async function equipBottle(
  c: DbConnection,
  { write, wait, sql }: Fixture,
  socket = "helm",
) {
  const actor = [...c.db.ownCharacters.iter()][0]!;
  const box = sql(
    ["access_x", "access_y", "placed_object_id"],
    `inventory_container_scope WHERE instance_id = '${actor.shipId}'`,
  ).find((row) =>
    String(row.placed_object_id).endsWith(
      ":" + socket + "/extinguisher-holder",
    ),
  );
  assert(box, "starter ship has a fire extinguisher");
  write(
    `UPDATE character SET local_x = ${box.access_x}, local_y = ${box.access_y} WHERE id = '${actor.id}'`,
  );
  const bottle = () =>
    [...c.db.ownReachableCargoItems.iter()].find(
      (i) => i.definitionId === "fire-extinguisher",
    );
  await wait(() => !!bottle(), "extinguisher in reach");
  const item = bottle()!;
  await c.reducers.equipScopedCargoItem({
    operationId: crypto.randomUUID(),
    itemId: item.id,
    expectedItemRevision: item.revision,
    sourceContainerId: item.containerId,
    expectedSourceRevision: c.db.ownReachableCargoContainers.id.find(
      item.containerId,
    )!.revision,
    expectedCharacterRevision: [...c.db.ownInventoryState.iter()][0]!.revision,
  });
  await wait(
    () => c.db.ownInventoryItems.id.find(item.id)?.equipmentSlot === "hand",
    "bottle in hand",
  );
  return item.id;
}

export async function fightFire(
  host: DbConnection,
  guest: DbConnection,
  spy: DbConnection,
  hostBottle: string,
  options: Fixture,
) {
  const { write, wait, host: url, database } = options;
  const at = [...guest.db.ownCharacters.iter()][0]!,
    captain = [...host.db.ownCharacters.iter()][0]!;
  await assert.rejects(
    Promise.resolve(guest.reducers.startFireHere({})),
    /Developer access required/,
  );
  for (const right of ["inspect", "edit"])
    operatorCall(
      url,
      database,
      "operator_set_developer_grant",
      JSON.stringify(crypto.randomUUID()),
      JSON.stringify(host.identity!.toHexString()),
      JSON.stringify("developer." + right),
      "18446744073709551615",
      "false",
    );
  write(
    `UPDATE character SET local_x = ${at.localX}, local_y = ${at.localY} WHERE id = '${captain.id}'`,
  );
  await host.reducers.enterDeveloper({});
  await host.reducers.startFireHere({});
  await host.reducers.leaveDeveloper({});
  const fire = () =>
    [...spy.db.visibleFireScene.iter()].find((r) => r.kind === "fire");
  await wait(() => !!fire(), "guest sees a fire in the same room");
  // The passenger came aboard empty-handed. Only the ship's full second holder opens.
  const bottles = [hostBottle, await equipBottle(guest, options, "engine")];
  assert(
    [...guest.db.ownReachableCargoContainers.iter()].every((box) =>
      box.placedObjectId.endsWith("/extinguisher-holder"),
    ),
  );
  write(
    `UPDATE character SET local_x = ${at.localX}, local_y = ${at.localY} WHERE id = '${at.id}'`,
  );
  await wait(
    () => !!fire() && fire()!.strength > 0.2,
    "back in the burning room",
  );
  const start = fire()!.strength;
  for (let turn = 0; turn < 10 && fire(); turn++) {
    for (const [i, c] of [host, guest].entries()) {
      const state = [...c.db.ownCombat.iter()][0]!;
      assert.equal(state.weaponItemId, bottles[i]);
      const actor = [...c.db.ownCharacters.iter()][0]!,
        target = fire();
      if (!target) break;
      await c.reducers.sprayExtinguisher({
        itemId: state.weaponItemId,
        expectedRevision: state.revision,
        aimAngle: Math.atan2(target.x - actor.localX, target.y - actor.localY),
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await wait(
    () =>
      !fire() &&
      [...spy.db.visibleFireScene.iter()].some((r) => r.kind === "scorch"),
    "two extinguishers put out the fire",
  );
  for (const c of [host, guest])
    assert(
      [...c.db.ownCombat.iter()][0]!.energy < 1,
      "each cylinder used charge",
    );
  return start;
}
