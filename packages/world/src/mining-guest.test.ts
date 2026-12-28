import { expect, test } from "vitest";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { stepMiningContactCollect } from "./mining";
import { miner } from "./mining-test-field";

test("ore goes into the hold for the owner with a guest aboard, and for a guest at the helm only with the right to the cargo", () => {
  const { world, harness, db, shipId, rock, goTo, mine, cut, afloat } = miner();
  goTo(rock);
  mine(rock.id);
  for (let i = 0; i < 20 && afloat() === 0; i++) cut();
  const total = afloat();
  expect(total).toBeGreaterThan(0);

  const guest = world.connectDevPlayer("guest"),
    theirs = world.enterPlayer(guest, "Guest").shipId,
    bob = [...db.character.iter()].find((c) => c.shipId === theirs)!;
  db.character.id.update({ ...bob, shipId });
  // A world step belongs to nobody, so it must ask with the identity of who steers.
  const nobody = world.connectDevPlayer("step").auth;
  const flyInto = () => {
    let picked = 0;
    for (const { x, y } of [...db.salvageContainer.iter()]) {
      const cell = spatialCell({ x, y });
      db.shipWorldMotion.shipId.update({
        ...db.shipWorldMotion.shipId.find(shipId)!,
        ...{ x, y },
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
      picked += harness.withReducerTx(nobody, stepMiningContactCollect);
    }
    return picked;
  };
  const seat = db.station.shipId.find(shipId)!,
    owner = seat.occupantId!;
  const helm = (occupantId: string) =>
    db.station.id.update({
      ...db.station.shipId.find(shipId)!,
      occupantId,
    });

  helm(bob.id);
  expect(flyInto()).toBe(0);
  const grant = {
    ...{ id: "g", shipId, owner: db.ship.id.find(shipId)!.owner },
    ...{ granteeId: bob.id, granteeOwner: bob.owner },
    ...{ capability: "inventory.transfer", revoked: true, revision: 1n },
    expiresMicros: 2n ** 62n,
  };
  db.shipInventoryGrant.insert(grant);
  expect(flyInto()).toBe(0);
  expect(afloat()).toBe(total);
  db.shipInventoryGrant.id.update({ ...grant, revoked: false });
  expect(flyInto()).toBeGreaterThan(0);
  expect(afloat()).toBe(0);

  // The guest is a passenger again, without any right.
  db.shipInventoryGrant.id.delete("g");
  helm(owner);
  mine(rock.id);
  for (let i = 0; i < 20 && afloat() === 0; i++) cut();
  expect(afloat()).toBeGreaterThan(0);
  expect(flyInto()).toBeGreaterThan(0);
  expect(afloat()).toBe(0);
});
