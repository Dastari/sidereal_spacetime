import { expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { weaponCycle } from "@sidereal/sim/ship-defense";
import { readShipArmament } from "./ship-mount-activation";

/** SpacetimeDB runs a view again when a row it read has changed, and the clock changes at every step. */
test("the weapon view reads the clock of the world step only until its guns are cold (#616)", () => {
  const world = createWorldTestContext(),
    { harness } = world;
  world.configureStarterPrefab();
  const session = world.connectDevPlayer("gunner"),
    { shipId } = world.enterPlayer(session, "Gunner");
  world.stepWorldTicks(2);
  const look = () => {
    const ctx = harness.viewContext(session.auth) as object as { db: object };
    const read = new Set<string>();
    const db = new Proxy(ctx.db, {
      get(real, name, receiver) {
        read.add(String(name));
        return Reflect.get(real, name, receiver);
      },
    });
    const rows = (
      worldModule.ownShipWeapons as unknown as (ctx: object) => {
        mountId: string;
        heatJ: number;
      }[]
    )({ ...ctx, db });
    const clock = read.has("worldStep");
    return { clock, heat: rows.find((r) => r.mountId === mountId)?.heatJ };
  };
  const { arcs, installed } = readShipArmament(harness, shipId)!,
    { mount: mountId } = arcs.find((a) => installed(a.mount)?.weapon)!,
    { coolingW } = weaponCycle(installed(mountId)!);
  expect(look()).toEqual({ clock: false, heat: 0 });

  harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.shipWeaponCycle.insert({
      key: `${shipId}/${mountId}`,
      shipId,
      mountId,
      sequence: 1n,
      component: installed(mountId)!.id,
      barrelMask: 0,
      mode: "single",
      nextBarrel: 0,
      nextFireMicros: 0n,
      heatJ: coolingW,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      recentRequests: [],
    });
  });
  world.stepWorldTicks(1);
  const warm = look();
  expect(warm.clock).toBe(true);
  expect(warm.heat).toBeGreaterThan(0);
  // One second of cooling, and the check comes every five.
  world.advanceMicros(6_000_000n);
  world.stepWorldTicks(2);
  expect(look()).toEqual({ clock: false, heat: 0 });
});
