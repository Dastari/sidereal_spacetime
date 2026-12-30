/** Who shoots at whom in the crowd scenes "hall" and "battle", in the rhythm of the real client. */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { prefabById } from "../packages/content/src/prefabs";
import { shipComponentCatalogFor } from "../packages/sim/src/prefab-ship-systems";
import { LAB_WEAPONS } from "../packages/content/src/weapons";
import type { DbConnection } from "../packages/net/src/generated";
import { prefabPilotPose } from "../packages/sim/src/construction-pilot";
import { prefabFlightModel } from "../packages/sim/src/prefab-flight";
import { weaponCycle } from "../packages/sim/src/ship-defense";
import { STARTER_CATALOG } from "./native-starter-smoke";

/** A heavy gun, a flak gun and a missile pod. */
export const FIGHT_PREFAB_ID = "rj.m.marauder-plan";
const plan = prefabById(FIGHT_PREFAB_ID)!,
  parts = shipComponentCatalogFor(STARTER_CATALOG.revision).components;
export const FIGHT_POSE = prefabPilotPose(
  prefabFlightModel(plan, STARTER_CATALOG).station!,
).approach;
const GUNS = plan.mounts.flatMap((mount) => {
  const part = parts.find((c) => c.id === mount.component);
  return part?.weapon
    ? {
        id: mount.id,
        missile: part.weapon.class === "missile",
        everyMs: weaponCycle(part).cooldownMs + 50,
      }
    : [];
});

function book() {
  const tally = { shots: 0, refused: {} as Record<string, number> };
  const shooters = new Set<number>();
  let over = false;
  return {
    over: () => over,
    async shot(act: () => Promise<void>, shooter?: number) {
      try {
        await act();
        if (shooter !== undefined) shooters.add(shooter);
        tally.shots++;
      } catch (error) {
        const why = String(error).slice(0, 70);
        tally.refused[why] = (tally.refused[why] ?? 0) + 1;
      }
    },
    stop() {
      over = true;
      return {
        ...tally,
        refused: { ...tally.refused },
        shooters: shooters.size,
      };
    },
  };
}

/** Everybody holds the trigger of a carbine and keeps the sight on the next person. */
export function fightAshore(people: DbConnection[]) {
  const log = book(),
    place = (c: DbConnection) => [...c.db.ownCharacters.iter()][0]!,
    { cooldownMs } = LAB_WEAPONS.carbine!;
  people.forEach(async (c, i) => {
    await sleep((i * 37) % 100);
    let aimed = NaN,
      aimedAt = 0,
      shot = 0;
    while (!log.over()) {
      const me = place(c),
        it = place(people[(i + 1) % people.length]!),
        dx = it.localX - me.localX,
        dy = it.localY - me.localY,
        aimAngle = Math.atan2(dx, dy);
      if (
        !(Math.abs(aimAngle - aimed) < 0.005) ||
        performance.now() - aimedAt > 300
      ) {
        await c.reducers
          .setCombatAim({ active: true, angle: aimAngle })
          .catch(() => {});
        aimed = aimAngle;
        aimedAt = performance.now();
      }
      const weapon = [...c.db.ownCombat.iter()][0];
      if (weapon?.weaponItemId && performance.now() - shot >= cooldownMs) {
        await log.shot(
          () =>
            c.reducers.fireWeaponAt({
              itemId: weapon.weaponItemId,
              expectedRevision: weapon.revision,
              operationId: randomUUID(),
              aimAngle,
              aimDistance: Math.hypot(dx, dy),
              aimHeight: 1.2,
            }),
          i,
        );
        shot = performance.now();
      }
      await sleep(15);
    }
  });
  return log;
}

/** Every pilot fires all guns and missiles at the ship across the ring. */
export function fightAboard(pilots: DbConnection[]) {
  const log = book();
  pilots.forEach((c, i) => {
    const own = [...c.db.ownCharacters.iter()][0]!.shipId,
      other = [
        ...pilots[
          (i + pilots.length / 2) % pilots.length
        ]!.db.ownCharacters.iter(),
      ][0]!.shipId;
    for (const [g, gun] of GUNS.entries())
      void (async () => {
        await sleep((i * 83 + g * 31) % gun.everyMs);
        while (!log.over()) {
          const me = c.db.visibleShipMotion.shipId.find(own),
            it = c.db.visibleShipMotion.shipId.find(other);
          if (me && it) {
            const to = Math.atan2(me.x - it.x, it.y - me.y) - me.heading,
              shot = {
                shipId: own,
                mountId: gun.id,
                operationId: randomUUID(),
                localHeading: Math.atan2(Math.sin(to), Math.cos(to)),
                aimM: Math.hypot(me.x - it.x, me.y - it.y),
              };
            await log.shot(() =>
              gun.missile
                ? c.reducers.launchShipMissileAtPoint({
                    ...shot,
                    targetShipId: "",
                    variant: "standard",
                    payload: "he",
                  })
                : c.reducers.fireShipMountAtPoint(shot),
            );
          }
          await sleep(gun.everyMs);
        }
      })();
  });
  return log;
}

/** How long after the shooter sees their own shot they see what it did (ms): the shield of the other ship
 * for that very shot, and its wounds counted from the last shot. */
export function hitDelays(pilots: DbConnection[]) {
  const shield: number[] = [],
    wound: number[] = [];
  pilots.forEach((c, i) => {
    const shipOf = (who: DbConnection) =>
        [...who.db.ownCharacters.iter()][0]!.shipId,
      target = shipOf(pilots[(i + pilots.length / 2) % pilots.length]!),
      seen = new Map<bigint, number>();
    let last = NaN;
    const shot = ({ activatedMicros }: { activatedMicros: bigint }) => {
      last = performance.now();
      seen.set(activatedMicros, last);
    };
    c.db.ownShipShots.onInsert((_, row) => shot(row));
    c.db.ownShipShots.onUpdate((_, _old, row) => shot(row));
    const struck = (row: { shipId: string; activatedMicros: bigint }) => {
        const at = seen.get(row.activatedMicros);
        if (row.shipId === target && at !== undefined)
          shield.push(performance.now() - at);
      },
      holed = ({ shipId }: { shipId: string }) => {
        if (shipId === target && last) wound.push(performance.now() - last);
      };
    c.db.visibleShieldImpacts.onInsert((_, row) => struck(row));
    c.db.visibleShieldImpacts.onUpdate((_, _old, row) => struck(row));
    c.db.visibleShipWounds.onInsert((_, row) => holed(row));
    c.db.visibleShipWounds.onUpdate((_, _old, row) => holed(row));
  });
  return () =>
    Object.fromEntries(
      Object.entries({ shield, wound }).map(([what, ms]) => {
        const all = [...ms].sort((a, b) => a - b),
          at = (part: number) =>
            Math.round(all[Math.floor(all.length * part)] ?? -1);
        return [
          what,
          { n: all.length, median: at(0.5), p95: at(0.95), most: at(0.9999) },
        ];
      }),
    );
}
