/**
 * How long ships last in a fight, measured with the real module in the test harness, not by hand.
 *
 *   OUT=out.jsonl npx vitest run --config scripts/fight-length/vitest.config.ts
 *   node scripts/fight-length/table.mjs out.jsonl
 *
 * PAIRS chooses the fights as JSON, `[[attacker, target, aim, seed], ...]`; an aim is "helm" (every
 * shot at the middle of the ship), "spread" (about every second shot misses) or "brawl" (both fly and
 * shoot, until one has no helm, pilot or ship any more), a target may be "rock10". RULES tries other numbers: `{"fight": {...}, "armour": {...}, "platform": {...}, "captain": {...}}`.
 * A pirate flies a Jackal; "pirate:marauder" and "pirate:maw" are other ships, "pirate:maw-lg" a Maw with a large shield
 * generator. `{"storm": 0.12}` in RULES lays a plasma storm on both ships; what goes through their shields does no harm here.
 * `{"before": true}` takes the plans from before they got a shield (#1881), to compare.
 * Append :guns or :missiles to a manned attacker to measure a single bank.
 * Several processes share the work with PART=0/6 to PART=5/6.
 */
import { readFileSync } from "node:fs";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { prefabById } from "@sidereal/content/prefabs";
import { ACUBENS } from "@sidereal/content/star-systems";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { shipToWorld } from "@sidereal/sim/eva";
import { scanBearing, mountOrigin } from "@sidereal/sim/ship-defense";
import { SHIP_FIGHT } from "@sidereal/sim/ship-fight";
import { ARMOUR_HP } from "@sidereal/sim/structure-strike";
import { GUN_PLATFORM } from "@sidereal/sim/gun-platform";
import { CAPTAIN } from "@sidereal/sim/ship-captain";
import * as worldModule from "../../packages/world/src/index";
import { createWorldTestContext } from "../../packages/world/src/module-test-harness";
import * as pins from "../../packages/world/src/prefab-ship-pins";
import { shipPrefabBinding } from "../../packages/world/src/ship-logic";
import { shipMotionOf } from "../../packages/world/src/ship-motion";
import { saveShipMotion } from "../../packages/world/src/ship-place";
import { readShipArmament } from "../../packages/world/src/ship-mount-activation";
import {
  isShipDestroyed,
  isDead,
} from "../../packages/world/src/combat-damage";
import {
  isHelmBroken,
  vitalMounts,
} from "../../packages/world/src/helm-damage";
import { newAsteroidField, newSystemMap } from "@sidereal/content/system-map";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { rockGrid, unpackCells } from "@sidereal/sim/rock-pieces";
import { clearCompiledFieldCache } from "../../packages/world/src/asteroid-fields";
import { PIRATE_BASES } from "../../packages/world/src/pirate-ships";
import { forgetShips } from "../../packages/world/src/ship-ammo-stores";
import { loadShipShields } from "../../packages/world/src/ship-shields";
import { readState, save } from "../../packages/world/src/ship-strike";

const rules = JSON.parse(process.env.RULES ?? "{}");
Object.assign(SHIP_FIGHT, rules.fight);
Object.assign(ARMOUR_HP, rules.armour);
Object.assign(GUN_PLATFORM, rules.platform);
Object.assign(CAPTAIN, rules.captain);
const SHARES = { pirate: CAPTAIN.shotShare, platform: GUN_PLATFORM.shotShare };
export const SHIP: Record<string, string> = {
  shuttle: "fed.s.shuttle-plan",
  starter: "fed.s.wren-plan",
  wayfarer: "fed.m.wayfarer-plan",
  bastion: "fed.l.bastion-plan",
  police: "cw.m.cutter-plan",
  patrol: "cw.s.patrol-plan",
  fighter: "fed.xs.fighter-plan",
  jackal: "rj.s.jackal-plan",
  crest: "fed.m.crest-plan",
  mule: "ind.m.mule-plan",
  marauder: "rj.m.marauder-plan",
  shard: "cry.m.shard-plan",
  albatross: "fed.l.albatross-plan",
};
const PIRATE_SHIP: Record<string, string> = {
  pirate: "rj.s.jackal-plan",
  "pirate:marauder": "rj.m.marauder-plan",
  "pirate:maw": "rj.l.maw-plan",
  "pirate:maw-lg": "rj.l.maw-plan",
};
if (rules.before)
  for (const old of pins.SHIP_PLAN_UNSHIELDED_PINS) {
    const plan = prefabById(old.prefabId)!,
      name = `${old.prefabId.replaceAll(".", "-")}-r${plan.revision - 1}`,
      file = new URL(
        `../../packages/world/src/fixtures/${name}.prefab.json`,
        import.meta.url,
      );
    Object.assign(plan, readShipPrefab(JSON.parse(readFileSync(file, "utf8"))));
    Object.assign(
      pins.CURRENT_SHIP_PINS.find((p) => p.prefabId === old.prefabId)!,
      old,
    );
  }
const pinOf = (id: string) =>
  pins.CURRENT_SHIP_PINS.find((p) => p.prefabId === id)!;
export type Aim = "helm" | "spread" | "brawl";
/** One ship fires as fast as it can at another one that keeps still, 230 m away, its nose to it. In seconds:
 * the first side of the shield is empty, the first hole, air for less than 60 kPa, no helm, the pilot dead, the ship lost. */
export function duel(
  fromShip: string,
  toShip: string,
  aim: Aim,
  seed = 1,
  seconds = 200,
) {
  const [from, to] = [fromShip, toShip].map((k) => k.split(":")[0]!) as [
      string,
      string,
    ],
    pirate = [fromShip, toShip].find((k) => k.startsWith("pirate"));
  if (pirate) {
    Object.assign(PIRATE_BASES[0]!, { prefabId: PIRATE_SHIP[pirate] });
    // One process measures one kind of Maw: the server keeps what it worked out for a plan.
    if (pirate === "pirate:maw-lg")
      Object.assign(
        prefabById("rj.l.maw-plan")!.mounts.find((m) =>
          m.component.startsWith("shield-generator."),
        )!,
        { component: "shield-generator.lg", at: [4, 5] },
      );
  }
  forgetShips();
  // Whoever is shot at does no harm: the question is how long it lasts.
  Object.assign(CAPTAIN, { shotShare: to === "pirate" ? 0 : SHARES.pirate });
  Object.assign(GUN_PLATFORM, {
    shotShare: to === "platform" ? 0 : SHARES.platform,
  });
  const w = createWorldTestContext({ rngSeed: 7 }),
    db = w.harness.db as any;
  const tx = (auth: any, act: (ctx: any) => void) => {
    let why: any;
    try {
      w.harness.withReducerTx(auth, (c: any) => {
        try {
          act(c);
        } catch (e) {
          why = e;
          throw e;
        }
      });
    } catch (e) {
      throw why ?? e;
    }
  };
  const op = (act: (ctx: any) => void) => tx(w.operatorAuth, act);
  const pirates = from === "pirate" || to === "pirate",
    platform = from === "platform" || to === "platform";
  const BASE = PIRATE_BASES[0]!,
    X = pirates ? BASE.x : 3000,
    Y = pirates ? BASE.y : 3000,
    D = 230;
  if (pirates)
    op((ctx) =>
      worldModule.operatorOpenStarSystem(ctx, {
        operationId: "open-acubens",
        key: "acubens",
        open: true,
      } as any),
    );
  const motion = (id: string) => shipMotionOf(db, id) as any;
  const place = (shipId: string, change: any) =>
    op((ctx) => {
      const at = {
          ...(shipMotionOf(ctx.db, shipId) as any),
          vx: 0,
          vy: 0,
          omega: 0,
          ...change,
        },
        c = spatialCell(at);
      saveShipMotion(ctx.db, {
        ...at,
        cellX: BigInt(c.cellX),
        cellY: BigInt(c.cellY),
      });
    });
  const manned = (n: number, prefab: string) => {
    w.configureStarterPrefab(pinOf(prefab), `starter-${n}`);
    const s = w.connectDevPlayer(`fighter-${n}`),
      { characterId, shipId } = w.enterPlayer(s, `Pilot ${n}`);
    if (pirates)
      op((ctx) =>
        ctx.db.worldAdmission.characterId.update({
          ...ctx.db.worldAdmission.characterId.find(characterId),
          systemId: ACUBENS.id,
        }),
      );
    tx(s.auth, (ctx) => worldModule.claimInputControl(ctx, {}));
    w.stepWorldTicks(2);
    place(shipId, {
      ...(pirates ? { systemId: ACUBENS.id } : {}),
      x: X,
      y: Y + n * D,
      heading: n ? Math.PI : 0,
    });
    const { doc, catalog } = shipPrefabBinding(db, shipId)!;
    const [localX, localY] = prefabPilotPose(
      prefabFlightModel(doc, catalog).station!,
    ).approach;
    op((ctx) =>
      ctx.db.character.id.update({
        ...ctx.db.character.id.find(characterId),
        localX,
        localY,
      }),
    );
    w.stepWorldTicks(2);
    const seat = (worldModule.ownAuthoredFlights as any)(
      w.harness.viewContext(s.auth),
    )[0];
    tx(s.auth, (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.stationId,
        expectedStationRevision: seat.stationRevision,
        operationId: `helm-${n}`,
      }),
    );
    w.stepWorldTicks(4);
    return { s, characterId, shipId };
  };
  const ai = (n: number, kind: string) => {
    if (kind === "platform")
      op((ctx) =>
        worldModule.operatorInstallSentinel(ctx, {
          operationId: "sentinel-1",
          x: X,
          y: Y + n * D,
        }),
      );
    else {
      op((ctx) =>
        worldModule.operatorSetPirateBase(ctx, {
          operationId: "pirate-base",
          baseId: BASE.id,
          on: true,
          ships: 1,
        } as any),
      );
      for (let i = 0; i < 60 && !db.pirateShip.count(); i++)
        w.stepWorldTicks(10);
    }
    const shipId =
      kind === "platform"
        ? [...db.defensePlatform.iter()][0].shipId
        : [...db.pirateShip.iter()][0].shipId;
    return { s: undefined as any, characterId: "", shipId };
  };
  // Players first: a pirate only comes when one is near.
  const order = [
      [0, from],
      [1, to],
    ] as [number, string][],
    sides: any[] = [];
  for (const [n, k] of order) if (SHIP[k]) sides[n] = manned(n, SHIP[k]!);
  for (const [n, k] of order) if (!SHIP[k]) sides[n] = ai(n, k);
  const [a, b] = sides;
  w.stepShipPowerTicks(20 * 70);
  w.stepWorldTicks(4);
  place(a.shipId, { x: X, y: Y, heading: 0 });
  place(b.shipId, { x: X, y: Y + D, heading: Math.PI });
  if (platform)
    op((ctx) => {
      const p = [...ctx.db.defensePlatformBerth.iter()][0];
      ctx.db.defensePlatformBerth.shipId.update({
        ...p,
        x: X,
        y: from === "platform" ? Y : Y + D,
        heading: 0,
      });
    });
  const gunsOf = (shipId: string) => {
    const rig = readShipArmament({ db }, shipId)!;
    return {
      rig,
      guns: rig.arcs.filter((g: any) => {
        const weapon = rig.installed(g.mount)?.weapon;
        if (!weapon) return false;
        if (shipId !== a.shipId) return true;
        if (fromShip.endsWith(":guns")) return weapon.class !== "missile";
        if (fromShip.endsWith(":missiles")) return weapon.class === "missile";
        return true;
      }) as any[],
    };
  };
  if (SHIP[from]) Object.assign(a, gunsOf(a.shipId));
  if (SHIP[from] && !a.guns.length)
    return { from: fromShip, to: toShip, aim, shots: 0, unfitted: true };
  const bound = shipPrefabBinding(db, b.shipId)!,
    R = bound.eva.radiusM,
    cores = vitalMounts(bound.doc).filter((id) =>
      bound.doc.mounts
        .find((m) => "mount:" + m.id === id)!
        .component.startsWith("computer-core."),
    );
  const sectors = () =>
    [...db.shieldSector.by_ship.filter(b.shipId)].map((r: any) => r.chargeHp);
  const shield0 = Math.round(
    sectors().reduce((x: number, y: number) => x + y, 0),
  );
  const at: Record<string, number> = {},
    refused: Record<string, number> = {};
  /** What a computer captain fired, by mount. */
  const fired: Record<string, number> = {},
    ready: Record<string, bigint> = {};
  let shots = 0,
    n = 0,
    t = 0,
    began = SHIP[from] ? 0 : -1,
    s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  /** Every gun that is ready and can turn there shoots at `it`; "spread" sends about half past a ship of
   * this radius. */
  const fire = (side: any, me: any, it: any, reachM: number, aim: Aim) => {
    for (const gun of side.guns) {
      const cycle =
          db.shipWeaponCycle.key.find(`${side.shipId}|${gun.mount}`) ??
          db.shipWeaponCycle.key.find(`${side.shipId}:${gun.mount}`),
        now = w.harness.clock.now().microsSinceUnixEpoch;
      if (cycle && cycle.nextFireMicros > now + 1_600_000n) continue;
      const off = aim === "helm" ? 0 : reachM * (2 * rnd() - 1),
        d = Math.hypot(it.x - me.x, it.y - me.y);
      const target = {
        x: it.x + (off * (it.y - me.y)) / d,
        y: it.y - (off * (it.x - me.x)) / d,
      };
      const [x, y] = shipToWorld(me, mountOrigin(side.rig.doc, gun));
      const bearing = scanBearing(me, side.rig.doc, gun, target);
      if (bearing === undefined) {
        refused["no bearing " + gun.mount] = 1;
        continue;
      }
      const missile =
        side.rig.installed(gun.mount)!.weapon!.class === "missile";
      const cmd = {
        shipId: side.shipId,
        mountId: gun.mount,
        operationId: `s-${++n}`,
        localHeading: bearing,
        aimM: Math.hypot(x - target.x, y - target.y),
      };
      try {
        tx(side.s.auth, (ctx) =>
          missile
            ? worldModule.launchShipMissileAtPoint(ctx, {
                ...cmd,
                payload: "he",
                variant: "standard",
                targetShipId: "",
              } as any)
            : worldModule.fireShipMountAtPoint(ctx, cmd),
        );
        shots++;
      } catch (e: any) {
        const k = String(e.message ?? e).slice(0, 50);
        refused[k] = (refused[k] ?? 0) + 1;
      }
    }
  };
  /** Once in a second, as a field does it. */
  const storm = (tick: number) => {
    if (!rules.storm || tick % 20) return;
    op((ctx) => {
      for (const { shipId } of [a, b])
        loadShipShields(
          ctx,
          shipId,
          { kind: "plasma", perM2S: rules.storm },
          1,
        );
    });
  };
  const mark = (k: string, yes: boolean) => {
    if (yes && at[k] === undefined) at[k] = Math.round(t * 10) / 10;
  };
  if (aim === "brawl") {
    // Both fly and shoot, like two people: in and out again, the nose never still, and each aims at where
    // the other one was a quarter of a second ago, with every second shot past it.
    Object.assign(b, gunsOf(b.shipId));
    const past: any[] = [],
      far: number[] = [];
    let sequence = 0n;
    for (let tick = 0; tick < seconds * 20 && !at.over; tick++) {
      t = tick / 20;
      const now = [motion(a.shipId), motion(b.shipId)];
      past.push(now);
      const seen = past[Math.max(0, tick - 5)]!;
      far.push(Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y));
      sequence++;
      [a, b].forEach((side, i) => {
        const me = now[i],
          it = seen[1 - i],
          // Not in step with each other.
          beat = t + seed * 1.7 + i * 5,
          keepM = beat % 14 < 7 ? 120 : 300,
          weave = (beat % 9 < 4.5 ? 1 : -1) * 0.7,
          off = Math.atan2(me.x - it.x, it.y - me.y) + weave - me.heading,
          error = Math.atan2(Math.sin(off), Math.cos(off));
        try {
          tx(side.s.auth, (ctx) =>
            worldModule.setIntent(ctx, {
              sequence,
              throttle: Math.max(-1, Math.min(1, (far.at(-1)! - keepM) / 60)),
              turn: Math.max(-1, Math.min(1, error * 1.5)),
              ...{ dx: 0, dy: 0, sprint: false },
            }),
          );
        } catch (e: any) {
          const k = "fly: " + String(e.message ?? e).slice(0, 50);
          refused[k] = (refused[k] ?? 0) + 1;
        }
        fire(side, me, it, R, "spread");
      });
      storm(tick);
      w.stepWorldTicks(1);
      t = (tick + 1) / 20;
      [a, b].forEach((side, i) => {
        const who = "ab"[i]!,
          ends = {
            helm: isHelmBroken(db, side.shipId),
            dead: isDead({ db } as any, side.characterId),
            lost: isShipDestroyed({ db } as any, side.shipId),
          };
        mark(
          who + "Shield",
          [...db.shieldSector.by_ship.filter(side.shipId)].some(
            (r: any) => r.chargeHp <= 0.01,
          ),
        );
        mark(
          who + "Hole",
          [...db.shipVoxelDamage.by_ship.filter(side.shipId)].some(
            (c: any) => c.integrity === 0,
          ),
        );
        for (const [k, yes] of Object.entries(ends)) mark(who + k, yes);
        // Nobody steers it any more: that decides the fight.
        mark("over", Object.values(ends).some(Boolean));
      });
    }
    const speeds = past.map((p) => Math.hypot(p[0].vx, p[0].vy));
    const mean = (all: number[]) =>
      Math.round(all.reduce((x, y) => x + y, 0) / all.length);
    return {
      ...{ from, to, aim, shots, ...at, refused },
      ...{ apartM: mean(far), speedMps: mean(speeds) },
    };
  }
  for (let tick = 0; tick < (seconds + 40) * 20; tick++) {
    const me = motion(a.shipId),
      it = motion(b.shipId);
    if (began < 0) {
      if (
        [...db.shipMountActivation.iter()].some(
          (r: any) => r.shipId === a.shipId,
        )
      )
        began = tick;
      else if (tick > 780) {
        at.never = 1;
        break;
      }
    }
    if (began >= 0 && tick - began > seconds * 20) break;
    if (SHIP[from]) {
      const nose = Math.atan2(me.x - it.x, it.y - me.y);
      if (
        Math.abs(
          Math.atan2(Math.sin(nose - me.heading), Math.cos(nose - me.heading)),
        ) > 0.02
      ) {
        place(a.shipId, { heading: nose });
        me.heading = nose;
      }
      fire(a, me, it, R, aim);
    } else if (tick % 100 === 0) {
      // It fights whoever hits it.
      op((ctx) =>
        save(ctx, {
          ...readState(ctx, a.shipId),
          attacker: b.shipId,
          untilMicros: ctx.timestamp.microsSinceUnixEpoch + 30_000_000n,
        }),
      );
    }
    storm(tick);
    w.stepWorldTicks(1);
    if (!SHIP[from])
      for (const { key, nextFireMicros } of db.shipWeaponCycle.iter())
        if (key.startsWith(a.shipId) && ready[key] !== nextFireMicros) {
          const mount = key.slice(a.shipId.length + 1);
          ready[key] = nextFireMicros;
          fired[mount] = (fired[mount] ?? 0) + 1;
        }
    t = began < 0 ? 0 : (tick + 1 - began) / 20;
    const hp = (id: string) =>
      db.shipComponentDamage.id.find(`${b.shipId}|${id}`)?.hp;
    if (shield0) mark("shield", Math.min(...sectors()) <= 0.01);
    mark(
      "hole",
      ([...db.shipVoxelDamage.by_ship.filter(b.shipId)] as any[]).some(
        (c) => c.integrity === 0,
      ),
    );
    mark(
      "air",
      [...db.prefabCompartmentAtmosphere.iter()].some(
        (r: any) => r.shipId === b.shipId && r.pressureKpa < 60,
      ),
    );
    mark(
      "helm",
      isHelmBroken(db, b.shipId) ||
        (cores.length > 0 && cores.every((id) => hp(id) === 0)),
    );
    const armament = readShipArmament({ db }, b.shipId);
    // A pirate that was beaten or got away is taken out of the world.
    mark("gone", !armament);
    if (!armament) break;
    mark(
      "guns",
      bound.doc.mounts
        .filter((m) => armament.installed(m.id)?.weapon)
        .every((m) => hp("mount:" + m.id) === 0),
    );
    if (b.characterId) mark("dead", isDead({ db } as any, b.characterId));
    if (to === "pirate")
      mark("lost", db.pirateShip.shipId.find(b.shipId)?.stage === "beaten");
    if (to === "pirate")
      mark("flees", db.pirateShip.shipId.find(b.shipId)?.stage === "leaving");
    mark("lost", isShipDestroyed({ db } as any, b.shipId));
    if (at.lost !== undefined) break;
  }
  return {
    ...{ from: fromShip, to: toShip, aim, shield0, shots, ...at, refused },
    ...(!SHIP[from] && { fired }),
    ...(rules.storm && { storm: rules.storm }),
  };
}

/** How long the guns of a ship need for a rock of this radius (m). */
export function rock(from: string, radius: number, seconds = 90) {
  forgetShips();
  const w = createWorldTestContext({ rngSeed: 7 }),
    db = w.harness.db as any;
  const tx = (auth: any, act: (ctx: any) => void) => {
    let why: any;
    try {
      w.harness.withReducerTx(auth, (c: any) => {
        try {
          act(c);
        } catch (e) {
          why = e;
          throw e;
        }
      });
    } catch (e) {
      throw why ?? e;
    }
  };
  w.configureStarterPrefab(pinOf(SHIP[from]!));
  const s = w.connectDevPlayer("miner"),
    { characterId, shipId } = w.enterPlayer(s, "Miner");
  tx(s.auth, (ctx) => worldModule.claimInputControl(ctx, {}));
  w.stepWorldTicks(2);
  const { doc, catalog } = shipPrefabBinding(db, shipId)!,
    [localX, localY] = prefabPilotPose(
      prefabFlightModel(doc, catalog).station!,
    ).approach;
  tx(w.operatorAuth, (ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(characterId),
      localX,
      localY,
    }),
  );
  w.stepWorldTicks(2);
  const seat = (worldModule.ownAuthoredFlights as any)(
    w.harness.viewContext(s.auth),
  )[0];
  tx(s.auth, (ctx) =>
    worldModule.enterAuthoredPilot(ctx, {
      stationId: seat.stationId,
      expectedStationRevision: seat.stationRevision,
      operationId: "helm-rock",
    }),
  );
  w.stepWorldTicks(4);
  const { systemId } = shipMotionOf(db, shipId) as any,
    x = 6000,
    y = 6000;
  const field: any = {
    ...newAsteroidField("disc", x, y),
    procedural: true,
    shape: "disc",
    outerRadius: 1600,
    depth: 2,
    density: radius > 30 ? 4 : 20,
    edgeFalloff: 0.1,
    minRadius: radius,
    maxRadius: radius,
    seed: 77,
    resources: [],
    finds: [],
    height: 0,
    materials: ["iron-ore", "water-ice"].map((materialId) => ({
      materialId,
      chancePct: 100,
      richness: { small: 83, medium: 83, large: 83 },
    })),
  };
  clearCompiledFieldCache();
  const mapDoc: any = {
      ...newSystemMap(systemId),
      radius: 50_000,
      fields: [field],
    },
    old = db.systemMapDefinition.id.find(systemId),
    map = {
      id: systemId,
      revision: (old?.revision ?? 0n) + 1n,
      documentJson: JSON.stringify(mapDoc),
      updatedMicros: 1n,
      updatedBy: "test",
    };
  old
    ? db.systemMapDefinition.id.update(map)
    : db.systemMapDefinition.insert(map);
  let target: any;
  for (let i = -4; i <= 4 && !target; i++)
    for (let j = -4; j <= 4 && !target; j++) {
      const c = spatialCell({ x: x + i * 250, y: y + j * 250 });
      target = fieldRocksInCell(field, mapDoc.bodies, c.cellX, c.cellY, {
        systemId,
      })[0];
    }
  if (!target) return { from, rock: radius, error: "no rock" };
  tx(w.operatorAuth, (ctx) => {
    const at = {
        ...(shipMotionOf(ctx.db, shipId) as any),
        x: target.x,
        y: target.y - radius - 60,
        heading: 0,
        vx: 0,
        vy: 0,
        omega: 0,
      },
      c = spatialCell(at);
    saveShipMotion(ctx.db, {
      ...at,
      cellX: BigInt(c.cellX),
      cellY: BigInt(c.cellY),
    });
  });
  w.stepShipPowerTicks(20 * 30);
  w.stepWorldTicks(4);
  const rig = readShipArmament({ db }, shipId)!,
    guns = rig.arcs.filter((g: any) => rig.installed(g.mount)?.weapon) as any[],
    at: any = {},
    refused: any = {};
  let n = 0,
    shots = 0;
  const cells = () => {
    const row = db.asteroidRockState.rockId.find(target.id);
    return row;
  };
  for (let tick = 0; tick < seconds * 20; tick++) {
    const me = shipMotionOf(db, shipId) as any;
    for (const gun of guns) {
      const bearing = scanBearing(me, rig.doc, gun, target);
      if (bearing === undefined) continue;
      const missile = rig.installed(gun.mount)!.weapon!.class === "missile",
        cmd = {
          shipId,
          mountId: gun.mount,
          operationId: `s-${++n}`,
          localHeading: bearing,
        };
      try {
        tx(s.auth, (ctx) =>
          missile
            ? worldModule.launchShipMissile(ctx, {
                ...cmd,
                payload: "he",
                variant: "standard",
                targetShipId: "",
              } as any)
            : worldModule.fireShipMountAt(ctx, cmd),
        );
        shots++;
      } catch (e: any) {
        const k = String(e.message ?? e).slice(0, 40);
        refused[k] = (refused[k] ?? 0) + 1;
      }
    }
    w.stepWorldTicks(1);
    const row = cells();
    if (row && at.first === undefined) at.first = (tick + 1) / 20;
    if (row?.depleted) {
      at.gone = (tick + 1) / 20;
      break;
    }
  }
  const row = cells();
  let left: number | undefined, all: number | undefined;
  if (row?.cellsLeft && !row.depleted) {
    const g = rockGrid(target.seed, radius),
      u = unpackCells(row.cellsLeft, g);
    left = u.reduce((x: number, y: number) => x + y, 0);
    all = g.solid.reduce((x: number, y: number) => x + (y ? 1 : 0), 0);
  }
  return { from, rock: radius, ...at, left, all, shots, refused, seconds };
}
