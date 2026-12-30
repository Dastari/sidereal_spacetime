/** The final skills that work outside a ship, on the real module (#1465). */
import { shipToWorld } from "@sidereal/sim/eva";
import { expect, test } from "vitest";
import { saveCharacter } from "./character-place";
import { addCargoCrate } from "./grid-storage-test-fixture";
import { layScrap } from "./salvage";
import { shipPrefabBinding } from "./ship-logic";
import { leaveWake } from "./ship-wake";
import {
  openDoor,
  outside,
  skilledWorld as world,
} from "./skilled-world-test-support";

/** The suits of people outside, and a way to set the oxygen in them. */
const suits = (p: ReturnType<typeof world>) => {
  const suit = (id: string) => p.db.evaSuit.characterId.find(id);
  const air = (id: string, oxygenLitres: number) =>
    p.operator((ctx) => {
      const row = ctx.db.evaSuit.characterId.find(id);
      if (row) ctx.db.evaSuit.characterId.update({ ...row, oxygenLitres });
      else
        ctx.db.evaSuit.insert({
          ...{ characterId: id, owner: ctx.db.character.id.find(id).owner },
          ...{ mode: "hold", facing: 0, facingActive: false, omega: 0 },
          ...{ massKg: 100, revision: 0n, oxygenLitres, powerJ: 180_000 },
          ...{ propellantKg: 10, helmetSealed: true, sealIntegrity: 1 },
          ...{ maglockRequested: false, lastExposureMicros: 0n },
        });
    });
  return { suit, air };
};

test.each([
  { nodes: ["throw-line"], fits: 200, heavy: 500, holds: 300 },
  {
    ...{ nodes: ["throw-line", "throw-line+"], fits: 500 },
    ...{ heavy: 2_000, holds: 1_500 },
  },
])(
  "a line of $nodes holds $holds kg, and brings a floating crate into the hold",
  ({ nodes, fits, heavy, holds }) => {
    const p = world(...nodes),
      door = shipPrefabBinding(p.db, p.shipId)!.eva.entries[0]!,
      motion = p.db.shipWorldMotion.shipId.find(p.shipId),
      { systemId } = motion,
      [x, y] = shipToWorld(motion, [
        door.outside[0] + door.normal[0] * 20,
        door.outside[1] + door.normal[1] * 20,
      ]),
      aim = Math.atan2(-door.normal[0], door.normal[1]);
    p.stand(...(door.inside as [number, number]));
    openDoor(p, door.id);
    const hold = "line-hold";
    p.operator((ctx) => {
      for (const row of [
        ...ctx.db.shipCargoContainer.by_ship.filter(p.shipId),
      ]) {
        ctx.db.shipCargoContainer.id.delete(row.id);
        ctx.db.inventoryContainerScope.containerId.delete(row.id);
        ctx.db.inventoryContainer.id.delete(row.id);
      }
    });
    addCargoCrate(p.db, p.shipId, hold);
    let pile = "";
    p.operator((ctx) => {
      layScrap(
        ctx,
        {
          ...{ sourceId: "raider", sourceName: "Raider", theme: "riftjack" },
          ...{ systemId, x, y, debris: "hull:400" },
        },
        { "iron-ingot": 3 },
        24,
      );
      pile = [...ctx.db.salvageContainer.iter()].find(
        (row: any) => row.sourceId === "raider",
      )!.id;
    });
    const quantity = (n: number) =>
      p.operator((ctx) => {
        const pileId = ctx.db.salvageContainer.id.find(pile).containerId;
        const [item] = [...ctx.db.inventoryItem.by_container.filter(pileId)];
        ctx.db.inventoryItem.id.update({ ...item, quantity: n });
      });
    quantity(heavy);
    expect(p.use("throw-line", aim)).toMatch(`It holds ${holds} kg`);
    quantity(fits);
    expect(p.use("throw-line", aim)).toBe("");
    expect(p.see("visibleSalvageContainers")).toMatchObject([
      { id: pile, pulledBy: p.shipId, pulledMount: "line:" + door.id },
    ]);
    expect(p.use("throw-line", aim)).toMatch(/again in \d+ s/);
    p.seconds(9);
    expect(
      [...p.db.inventoryItem.by_container.filter(hold)].reduce(
        (n: number, i: any) => n + i.quantity,
        0,
      ),
    ).toBe(fits);
    expect(p.db.shipSalvageBeam.count()).toBe(0n);
    // The shared handoff removes the empty pile and its expiry entry together.
    expect(p.db.salvageContainer.id.find(pile)).toBeNull();
    expect(p.db.salvageExpirySchedule.salvageId.find(pile)).toBeNull();
    p.seconds(11);
    expect(p.use("throw-line", aim)).toMatch("Nobody is outside");
  },
);

test("an Air Cache holds what its owner paid in and fills low suits to half, once each", () => {
  const p = world("air-cache"),
    first = p.friend("First", 1),
    second = p.friend("Second", 2);
  expect(p.use("air-cache")).toBe("Go outside first");
  for (const id of [p.me, first, second]) outside(p, id, 1_000);
  p.operator((ctx) => {
    for (const id of [first, second])
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        shipId: ctx.db.worldAdmission.characterId.find(id).shipId,
      });
  });
  const { suit, air } = suits(p);
  air(first, 90);
  air(second, 90);
  air(p.me, 20);
  expect(p.use("air-cache")).toBe("Your suit has too little left to share");
  air(p.me, 80);
  expect(p.use("air-cache")).toBe("");
  expect(suit(p.me).oxygenLitres).toBeCloseTo(40, 1);
  expect(p.see("visibleAirCaches")).toMatchObject([{ crew: true, left: 3 }]);
  p.seconds(0.5);
  // Nobody is low yet.
  expect(p.db.airCache.count()).toBe(1n);
  air(first, 20);
  p.seconds(0.5);
  expect(suit(first).oxygenLitres).toBeCloseTo(50, 0);
  expect(p.seenBy(first, "visibleAirCaches")).toMatchObject([{ left: 2 }]);
  air(first, 5);
  air(second, 5);
  p.seconds(0.5);
  // The first had their share, and the second gets only what is left.
  expect(suit(first).oxygenLitres).toBeLessThan(6);
  expect(suit(second).oxygenLitres).toBeCloseTo(15, 0);
});

test("a jump leaves a trail for ten minutes that only a reader sees, without the pilot", () => {
  const p = world("read-wake"),
    other = p.friend("Other", 1),
    motion = p.db.shipWorldMotion.shipId.find(p.shipId);
  p.operator((ctx) =>
    leaveWake(ctx, {
      shipId: p.shipId,
      pilotId: "somebody",
      from: { ...motion, x: motion.x + 50 },
      to: { x: motion.x + 50, y: motion.y - 9_000 },
    }),
  );
  const [wake] = p.see("visibleShipWakes");
  expect(wake).toMatchObject({ hull: "L", own: false });
  expect(Math.abs(wake.heading)).toBeCloseTo(Math.PI, 5);
  expect(JSON.stringify(wake)).not.toContain("somebody");
  expect(p.seenBy(other, "visibleShipWakes")).toEqual([]);
  p.w.advanceMicros(600_000_000n);
  p.seconds(0.5);
  expect(p.see("visibleShipWakes")).toEqual([]);
});

test("the last drop of a tank ends, also for who breathes less: then the breath begins", () => {
  const p = world("deep-breath"),
    { suit, air } = suits(p);
  outside(p, p.me, 30);
  air(p.me, 0.02);
  p.seconds(3);
  expect(suit(p.me).oxygenLitres).toBe(0);
});
