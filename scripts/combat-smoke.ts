import {
  leaveNativePilot,
  STARTER_PILOT_POSE,
  walkStarterTo,
} from "./native-starter-smoke";
import { enterNativePilotSeatFresh } from "./smoke-phase";
import assert from "node:assert/strict";
import type { DbConnection } from "../packages/net/src/generated";
export async function combatSmoke(
  a: DbConnection,
  b: DbConnection,
  wait: (fn: () => boolean, message: string) => Promise<void>,
) {
  await assert.rejects(a.reducers.setCombatAim({ active: true, angle: 0 }));
  await a.reducers.enterLab({ name: "Combat Smoke" });
  await a.reducers.claimStarterKit({});
  await a.reducers.claimInputControl({});
  await enterNativePilotSeatFresh({
    phase: "combat:initial:enter-pilot",
    conn: a,
    walkToApproach: () => walkStarterTo(a, STARTER_PILOT_POSE.approach),
  });
  const state = () => [...a.db.ownCombat.iter()][0];
  const inventory = () => [...a.db.ownInventoryState.iter()][0];
  const item = (definitionId: string) =>
    [...a.db.ownInventoryItems.iter()].find(
      (i) => i.definitionId === definitionId,
    )!;
  const equip = async (id: string) =>
    a.reducers.equipInventoryItem({
      itemId: id,
      expectedRevision: inventory().revision,
      operationId: crypto.randomUUID(),
    });
  await wait(() => a.db.ownCombat.count() === 1n, "combat owner projection");
  const pistol = item("compact-pistol");
  await equip(pistol.id);
  let hidden = false;
  a.subscriptionBuilder()
    .onError(() => {
      hidden = true;
    })
    .subscribe("SELECT * FROM weapon_energy");
  await wait(() => hidden, "private weapon energy rejected");
  await assert.rejects(a.reducers.setCombatAim({ active: true, angle: 0 }));
  await assert.rejects(
    a.reducers.fireWeapon({
      itemId: pistol.id,
      expectedRevision: 0n,
      operationId: crypto.randomUUID(),
    }),
  );
  await leaveNativePilot(a);
  await a.reducers.setCombatAim({ active: true, angle: 5 * Math.PI });
  await wait(() => state().aimActive, "aim active");
  assert(Math.abs(Math.abs(state().aimAngle) - Math.PI) < 1e-8);
  // An aim lasts 300 ms on the server. On a loaded computer one round trip can
  // take longer, so aim again and repeat, for that rejection only.
  const aimedShot = async (
    angle: number,
    args: Parameters<typeof a.reducers.fireWeapon>[0],
  ) => {
    for (let attempt = 1; ; attempt++)
      try {
        return await a.reducers.fireWeapon(args);
      } catch (error) {
        if (attempt === 5 || !/Aim intent expired/.test(String(error)))
          throw error;
        console.warn(
          `[smoke phase=combat:fire] aim expired under load (attempt ${attempt}/5); aiming again`,
        );
        await a.reducers.setCombatAim({ active: true, angle });
      }
  };
  const shot = {
    itemId: pistol.id,
    expectedRevision: state().revision,
    operationId: crypto.randomUUID(),
  };
  await assert.rejects(b.reducers.fireWeapon(shot));
  await aimedShot(5 * Math.PI, shot);
  await aimedShot(5 * Math.PI, shot);
  assert.equal(state().shotSequence, 1n);
  assert.equal(state().energy, 92);
  assert.equal(state().revision, 1n);
  await assert.rejects(
    a.reducers.fireWeapon({ ...shot, expectedRevision: 1n }),
  );
  await assert.rejects(
    a.reducers.fireWeapon({
      ...shot,
      expectedRevision: 1n,
      operationId: crypto.randomUUID(),
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
  await wait(() => !state().aimActive, "stale aim clears");
  await assert.rejects(
    a.reducers.fireWeapon({
      itemId: pistol.id,
      expectedRevision: 1n,
      operationId: crypto.randomUUID(),
    }),
  );
  await a.reducers.setCombatAim({ active: true, angle: 0.25 });
  await assert.rejects(
    a.reducers.fireWeapon({ ...shot, operationId: crypto.randomUUID() }),
  );
  await aimedShot(0.25, {
    itemId: pistol.id,
    expectedRevision: 1n,
    operationId: crypto.randomUUID(),
  });
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 270));
    await a.reducers.setCombatAim({ active: true, angle: 0.25 });
    await aimedShot(0.25, {
      itemId: pistol.id,
      expectedRevision: state().revision,
      operationId: crypto.randomUUID(),
    });
  }
  await new Promise((r) => setTimeout(r, 270));
  await a.reducers.setCombatAim({ active: true, angle: 0.25 });
  await assert.rejects(
    a.reducers.fireWeapon({
      itemId: pistol.id,
      expectedRevision: state().revision,
      operationId: crypto.randomUUID(),
    }),
  );
  assert.equal(
    state().energy,
    4,
    "twelve accepted pistol shots exhaust usable energy",
  );
  const spent = state().energy,
    revision = state().revision;
  await equip(item("carbine").id);
  await equip(pistol.id);
  assert.equal(state().revision, revision);
  assert.equal(state().energy, spent);
  assert.equal(state().weaponItemId, pistol.id);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(
    state().energy,
    spent,
    "ballistic magazines do not passively regenerate",
  );
  assert.equal(
    state().revision,
    revision,
    "idle ballistic magazine must not churn action CAS",
  );
  // Manual reload (#312): consumes exactly 1 compatible carried magazine; exact replay does not
  // double-consume; refills to capacity after reload time; fire is refused meanwhile; missing
  // compatible magazines refuse reload cleanly.
  const sidearmMagsBefore = item("ammo-mag-sidearm");
  assert.equal(
    sidearmMagsBefore.quantity,
    2,
    "starter kit includes 2 spare sidearm magazines",
  );
  const invRevBeforeReload = inventory().revision;
  const reloadOp = {
    itemId: pistol.id,
    expectedRevision: state().revision,
    operationId: crypto.randomUUID(),
  };
  await a.reducers.reloadWeapon(reloadOp);
  await a.reducers.reloadWeapon(reloadOp);
  await wait(() => state().energy === 100, "reload refills to capacity");
  assert.equal(state().revision, reloadOp.expectedRevision + 1n);
  await wait(
    () => item("ammo-mag-sidearm")?.quantity === 1,
    "reload consumes exactly one compatible magazine (replay does not double-consume)",
  );
  assert.equal(inventory().revision, invRevBeforeReload + 1n);
  await a.reducers.setCombatAim({ active: true, angle: 0.25 });
  await assert.rejects(
    a.reducers.fireWeapon({
      itemId: pistol.id,
      expectedRevision: state().revision,
      operationId: crypto.randomUUID(),
    }),
    /Reloading/,
  );
  await new Promise((r) => setTimeout(r, 1300));
  await a.reducers.setCombatAim({ active: true, angle: 0.25 });
  await aimedShot(0.25, {
    itemId: pistol.id,
    expectedRevision: state().revision,
    operationId: crypto.randomUUID(),
  });
  await wait(() => state().energy === 92, "fires again after the reload");
  // Drop the last remaining compatible magazine and prove empty-bag reload is refused cleanly.
  const lastSidearmMag = item("ammo-mag-sidearm");
  await a.reducers.dropInventoryItem({
    itemId: lastSidearmMag.id,
    expectedRevision: inventory().revision,
    operationId: crypto.randomUUID(),
  });
  await wait(
    () =>
      [...a.db.ownGroundItems.iter()].some((i) => i.id === lastSidearmMag.id) &&
      (() => {
        const dropped = [...a.db.ownInventoryItems.iter()].find(
          (i) => i.id === lastSidearmMag.id,
        );
        if (!dropped) return true;
        const container = [...a.db.ownInventoryContainers.iter()].find(
          (c) => c.id === dropped.containerId,
        );
        return !!container && !container.carried && !container.parentItemId;
      })(),
    "last sidearm magazine dropped to uncarried ground container",
  );
  await assert.rejects(
    a.reducers.reloadWeapon({
      itemId: pistol.id,
      expectedRevision: state().revision,
      operationId: crypto.randomUUID(),
    }),
    /No compatible .* magazine/,
  );
  await a.reducers.setCombatAim({ active: true, angle: 0 });
  await enterNativePilotSeatFresh({
    phase: "combat:helm-clears-aim:enter-pilot",
    conn: a,
    walkToApproach: () => walkStarterTo(a, STARTER_PILOT_POSE.approach),
  });
  assert.equal(state().aimActive, false, "helm clears aim");
  await leaveNativePilot(a);
  // Keep a fresh intent across disconnect so reconnect must prove authority clears it.
  await a.reducers.setCombatAim({ active: true, angle: 0.5 });
  return {
    itemId: pistol.id,
    revision: state().revision.toString(),
    shotSequence: state().shotSequence.toString(),
    energy: state().energy,
  };
}
