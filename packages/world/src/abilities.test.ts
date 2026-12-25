/** The skills with a button on the real module (#471): who may use them, what they do, what ends. */
import { inventoryDefinition } from "@sidereal/content/inventory";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { strippedParts } from "@sidereal/content/taking-apart";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { damageCharacter } from "./combat-damage";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { freshVitals, REGEN_PER_SECOND } from "@sidereal/sim/combat-damage";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { saveCharacter } from "./character-place";
import { impactedMount, partDistanceM } from "@sidereal/sim/ship-defense";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { shipToWorld } from "@sidereal/sim/eva";
import { logicDeviceState, shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { applyShipStrike } from "./ship-strike";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { settleCharge } from "./ship-running";
import { currentShipPower } from "./ship-power";
import { answer } from "./view-scenario-test-support";
import { updatePart } from "./ship-parts-kept";

/** The module remembers compiled ships by id, across test worlds. */
let worlds = 0;
function world(...nodes: string[]) {
  const w = createWorldTestContext({ rngSeed: 71_000 + ++worlds }),
    db = w.harness.db as any;
  w.configureStarterPrefab(FED_BASTION_PIN);
  let session = w.connectDevPlayer("skilled");
  const { characterId: me, shipId } = w.enterPlayer(session, "Skilled");
  const call = (auth: TestSession["auth"], act: (ctx: any) => void) => {
    let refusal = "";
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        try {
          act(ctx);
        } catch (error) {
          refusal = (error as Error).message;
          throw error;
        }
      });
    } catch (error) {
      return refusal || String(error);
    }
    return "";
  };
  const operator = (act: (ctx: any) => void) =>
    expect(call(w.operatorAuth, act)).toBe("");
  const learn = (...ids: string[]) =>
    operator((ctx) => {
      for (const node of ids)
        ctx.db.characterTalent.insert({
          key: JSON.stringify([me, node]),
          characterId: me,
          node,
          learnedMicros: 0n,
        });
    });
  learn(...nodes);
  expect(
    call(session.auth, (ctx) => worldModule.claimInputControl(ctx, {})),
  ).toBe("");
  w.stepWorldTicks(2);
  const stand = (localX: number, localY: number) =>
    operator((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(me),
        localX,
        localY,
      }),
    );
  const vitals = () => db.characterVitals.characterId.find(me);
  /** Nobody has a row for their health before the first hit. */
  const setHealth = (ctx: any, characterId: string, health: number) => {
    const rows = ctx.db.characterVitals,
      row = rows.characterId.find(characterId);
    if (row) rows.characterId.update({ ...row, health });
    else
      rows.insert({
        characterId,
        ...freshVitals(ctx.timestamp.microsSinceUnixEpoch),
        health,
        hitSequence: 0n,
        lastHitDamage: 0,
      });
  };
  const others = new Map<string, TestSession>();
  const see = (auth: TestSession["auth"], view: string) => {
    const shown = answer(view, w.harness.viewContext(auth));
    return shown ? shown.split("\n").map((row) => JSON.parse(row)) : [];
  };
  /** Somebody else on the same deck, so many metres beside the player. */
  const friend = (name: string, metres: number, health = 40): string => {
    const other = w.connectDevPlayer(name),
      { characterId: id } = w.enterPlayer(other, name);
    others.set(id, other);
    operator((ctx) => {
      const { localX, localY } = ctx.db.character.id.find(me),
        { instanceId, deckId } =
          ctx.db.constructionLocation.characterId.find(me);
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        shipId,
        localX: localX + metres,
        localY,
      });
      ctx.db.constructionLocation.characterId.update({
        ...ctx.db.constructionLocation.characterId.find(id),
        instanceId,
        deckId,
      });
      setHealth(ctx, id, health);
    });
    return id;
  };
  return {
    ...{ w, db, me, shipId, operator, learn, stand, vitals, friend },
    healthOf: (id: string) => db.characterVitals.characterId.find(id).health,
    call: (act: (ctx: any) => void) => call(session.auth, act),
    upgrade: () => ({ session } = w.upgradeBastionToRepairBay(session, shipId)),
    use: (ability: string, aim = 0) =>
      call(session.auth, (ctx) =>
        worldModule.useAbility(ctx, { ability, aim }),
      ),
    seconds: (n: number) => w.stepWorldTicks(Math.round(n * 20)),
    health: (health: number) => operator((ctx) => setHealth(ctx, me, health)),
    hit: (amount: number, id = me) =>
      operator(
        (ctx) => void damageCharacter(ctx, id, amount, { causationId: "test" }),
      ),
    see: (view: string) => see(session.auth, view),
    seenBy: (id: string, view: string) => see(others.get(id)!.auth, view),
    callAs: (id: string, act: (ctx: any) => void) =>
      call(others.get(id)!.auth, act),
  };
}

test("Brace has to be learned, holds the body still, softens hits and then needs its wait", () => {
  const p = world();
  expect(p.use("brace")).toBe("Learn Brace first");
  const plain = 100;
  p.health(plain);
  p.hit(20);
  const without = plain - p.vitals().health;
  p.learn("brace");
  p.health(plain);
  expect(p.use("brace")).toBe("");
  expect(p.see("visibleAbilityCues")).toMatchObject([
    { characterId: p.me, ability: "brace" },
  ]);
  p.hit(20);
  const braced = plain - p.vitals().health;
  expect(braced).toBeCloseTo(20 * 0.4, 0);
  expect(braced).toBeLessThan(without);

  const at = () => {
    const { localX, localY } = p.db.character.id.find(p.me);
    return [localX, localY];
  };
  const walk = (sequence: bigint) =>
    p.call((ctx) =>
      worldModule.setIntent(ctx, {
        sequence,
        ...{ throttle: 0, turn: 0, dx: 0, dy: -1, sprint: false },
      }),
    );
  const from = at();
  expect(walk(1n)).toBe("");
  p.seconds(0.5);
  expect(at()).toEqual(from);
  expect(p.use("brace")).toMatch(/^Brace again in 2\d s$/);
  p.seconds(1.6);
  walk(2n);
  p.seconds(0.5);
  expect(at()).not.toEqual(from);
  expect(p.see("visibleAbilityCues")).toEqual([]);
});

test("Slow Dose heals 80% more over ten seconds and a hit stops it", () => {
  const p = world("patch-up", "slow-dose");
  const kits = () =>
    [...p.db.inventoryItem.by_character.filter(p.me)]
      .filter((i: any) => i.definitionId.startsWith("medkit"))
      .reduce((n: number, i: any) => n + i.quantity, 0);
  expect(p.use("slow-dose")).toMatch(/medkit|full/);
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  const had = kits();
  expect(had).toBeGreaterThan(0);
  expect(p.use("slow-dose")).toBe("Health is already full");
  p.health(10);
  expect(p.use("slow-dose")).toBe("");
  p.seconds(4);
  expect(kits()).toBe(had - 1);
  const dose = p.db.slowDose.characterId.find(p.me);
  expect(dose.untilMicros).toBeGreaterThan(0n);
  const early = p.vitals().health;
  p.seconds(2);
  // Nothing at once: it grows while the player stays out of the fight, on top of what returns by itself.
  expect(p.vitals().health - early).toBeCloseTo(
    (dose.perSecond + REGEN_PER_SECOND) * 2,
    0,
  );
  p.hit(1);
  expect(p.db.slowDose.characterId.find(p.me)).toBeFalsy();
  expect(p.see("visibleAbilityCues")).toEqual([]);
});

test("Cover Me takes half of what hits the nearest person, for three people once mastered", () => {
  const p = world("brace", "cover-me");
  expect(p.use("cover-me")).toBe("Nobody is within 10 m");
  const far = p.friend("Far", 1.2),
    near = p.friend("Near", 0.6);
  // Nobody has hit the guardian yet, so there is no row for their health.
  expect(p.vitals()).toBeFalsy();
  expect(p.use("cover-me")).toBe("");
  p.hit(20, near);
  expect(p.healthOf(near)).toBeCloseTo(30, 5);
  expect(p.vitals().health).toBeCloseTo(90, 5);
  p.hit(20, far);
  expect(p.healthOf(far)).toBeCloseTo(20, 5);
  expect(p.vitals().health).toBeCloseTo(90, 5);

  p.learn("cover-me+");
  p.operator((ctx) => {
    for (const row of [...ctx.db.abilityWait.iter()])
      ctx.db.abilityWait.key.delete(row.key);
  });
  expect(p.use("cover-me")).toBe("");
  p.hit(10, far);
  expect(p.healthOf(far)).toBeCloseTo(15, 5);
  expect(p.vitals().health).toBeCloseTo(85, 5);
  // Only in reach, and a guardian who falls covers nobody.
  p.operator((ctx) => {
    const body = ctx.db.character.id.find(far);
    saveCharacter(ctx, { ...body, localX: body.localX + 11 });
  });
  p.hit(10, far);
  expect(p.healthOf(far)).toBeCloseTo(5, 5);
  p.hit(500);
  p.hit(10, near);
  expect(p.healthOf(near)).toBeCloseTo(20, 5);
});

test("Throw Medkit heals the nearest hurt person when it lands, and lies on the deck when they ran", () => {
  const p = world("patch-up", "throw-medkit");
  const kits = () =>
    [...p.db.inventoryItem.by_character.filter(p.me)]
      .filter((i: any) => i.definitionId.startsWith("medkit"))
      .reduce((n: number, i: any) => n + i.quantity, 0);
  const hurt = p.friend("Hurt", 0.6, 10);
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  const had = kits();
  // Without the medkits first.
  const mine = [...p.db.inventoryItem.by_character.filter(p.me)].filter(
    (i: any) => i.definitionId.startsWith("medkit"),
  ) as any[];
  expect(mine.length).toBeGreaterThan(0);
  p.operator((ctx) => {
    for (const { id } of mine) ctx.db.inventoryItem.id.delete(id);
  });
  expect(p.use("throw-medkit")).toBe("You carry no medkit");
  p.operator((ctx) => {
    for (const row of mine) ctx.db.inventoryItem.insert(row);
  });
  p.health(50);
  p.learn("throw-medkit+");
  expect(p.use("throw-medkit")).toBe("");
  expect(kits()).toBe(had - 1);
  expect(p.healthOf(hurt)).toBe(10);
  p.seconds(0.5);
  const healed = p.healthOf(hurt) - 10;
  expect(healed).toBeGreaterThan(20);
  expect(p.vitals().health - 50).toBeCloseTo(
    Math.min(50, healed * ABILITY_RULES.throwSelf),
    // Both also recover a little by themselves.
    0,
  );
  expect(p.use("throw-medkit")).toMatch(/again in \d+ s$/);
  expect(kits()).toBe(had - 1);

  // Somebody who is gone when it lands gets nothing, and the medkit is still there.
  const one = mine[0]!;
  p.operator((ctx) => {
    for (const row of [...ctx.db.abilityWait.iter()])
      ctx.db.abilityWait.key.delete(row.key);
    ctx.db.medkitWait.characterId.delete(p.me);
    if (!ctx.db.inventoryItem.id.find(one.id)) ctx.db.inventoryItem.insert(one);
    const row = ctx.db.characterVitals.characterId.find(hurt);
    ctx.db.characterVitals.characterId.update({ ...row, health: 10 });
  });
  expect(p.use("throw-medkit")).toBe("");
  p.operator((ctx) => {
    const body = ctx.db.character.id.find(hurt);
    saveCharacter(ctx, {
      ...body,
      localX: body.localX + ABILITY_RULES.catchM + 0.5,
    });
  });
  p.seconds(0.5);
  expect(p.healthOf(hurt)).toBeLessThan(15);
  expect(p.see("ownGroundItems")).toMatchObject([
    { definitionId: one.definitionId, quantity: 1, reachable: true },
  ]);
});

test("Strip It turns gear out of the bag into some of its material, once", () => {
  const p = world("strong-back");
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  const items = () =>
      [...p.db.inventoryItem.by_character.filter(p.me)] as any[],
    gun = items().find(
      (i) =>
        !i.equipmentSlot &&
        strippedParts(inventoryDefinition(i.definitionId)).length,
    );
  expect(gun).toBeTruthy();
  const [part, other] = strippedParts(inventoryDefinition(gun.definitionId));
  const strip = (operationId: string, keep = "", itemId = gun.id) =>
    p.call((ctx) =>
      worldModule.takeApartInventoryItem(ctx, {
        itemId,
        keep,
        operationId,
        expectedRevision: ctx.db.inventoryState.characterId.find(p.me).revision,
      }),
    );
  const amount = (id: string) =>
    items()
      .filter((i) => i.definitionId === id)
      .reduce((n, i) => n + i.quantity, 0);
  expect(strip("a")).toBe("Learn Strip It first");
  p.learn("strip-it");
  if (other) expect(strip("b", other.id)).toMatch(/^Master Strip It/);
  const worn = items().find((i) => i.equipmentSlot);
  expect(strip("c", "", worn.id)).toMatch(/in your bag/);
  const had = amount(part!.id);
  expect(strip("d")).toBe("");
  expect(amount(part!.id)).toBe(had + part!.units);
  expect(items().some((i) => i.id === gun.id)).toBe(false);
  expect(strip("e")).toMatch(/in your bag/);
});

test("Jury Rig brings a part beside you back for a minute, once until it is repaired", () => {
  const p = world("fault-finder", "jury-rig");
  const { doc, catalog } = shipPrefabBinding(p.db, p.shipId)!;
  const [x, y] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  p.stand(x, y);
  expect(p.use("jury-rig")).toMatch(/Stand beside/);
  const hurt = (hp: number, performance: number) =>
    p.operator((ctx) => {
      for (const { id, component } of doc.mounts) {
        const row = {
          id: `${p.shipId}|mount:${id}`,
          shipId: p.shipId,
          objectId: "mount:" + id,
          componentId: component,
          catalog: catalog.revision,
          ...{ hp, maxHp: 100, state: "damaged", performance },
          ...{ revision: 1n, updatedMicros: 0n },
        };
        if (ctx.db.shipComponentDamage.id.find(row.id))
          ctx.db.shipComponentDamage.id.update(row);
        else ctx.db.shipComponentDamage.insert(row);
      }
    });
  // Every part is hurt, so whichever is in reach will do.
  hurt(0, 0);
  expect(p.use("jury-rig")).toMatch(/destroyed/);
  hurt(40, 0.5);
  expect(p.use("jury-rig")).toBe("");
  const [rig] = [...p.db.juryRig.iter()] as any[];
  const part = () => p.db.shipComponentDamage.id.find(rig.id);
  expect(part().performance).toBe(ABILITY_RULES.rigged);
  // Only the rigged part is left to try again.
  p.operator((ctx) => {
    for (const { id } of [...ctx.db.shipComponentDamage.iter()])
      if (id !== rig.id) ctx.db.shipComponentDamage.id.delete(id);
  });
  p.w.advanceMicros(60_000_000n);
  p.seconds(0.5);
  expect(part().performance).toBe(ABILITY_RULES.rigSpent);
  expect(p.use("jury-rig")).toMatch(/rigged before/);
});

/** Take the pilot's seat of the own ship. */
function sitAtHelm(p: ReturnType<typeof world>) {
  const { doc, catalog } = shipPrefabBinding(p.db, p.shipId)!;
  const [x, y] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  p.stand(x, y);
  p.w.stepWorldTicks(1);
  const [seat] = p.see("ownAuthoredFlights");
  expect(
    p.call((ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.stationId,
        expectedStationRevision: BigInt(
          String(seat.stationRevision).replace("n", ""),
        ),
        operationId: "abilities-helm",
      }),
    ),
  ).toBe("");
}

test("Shift Shields needs the helm and moves half the far side without making charge", () => {
  const p = world("cool-hands", "shift-shields", "shift-shields+");
  p.w.stepShipPowerTicks(40);
  expect(p.use("shift-shields")).toBe("Occupy the helm first");
  sitAtHelm(p);
  const charges = () =>
    [...p.db.shieldSector.by_ship.filter(p.shipId)]
      .sort((a: any, b: any) => a.sector - b.sector)
      .map((r: any) => r.chargeHp);
  p.operator((ctx) => {
    for (const row of [...ctx.db.shieldSector.by_ship.filter(p.shipId)])
      ctx.db.shieldSector.key.update({
        ...row,
        chargeHp: row.sector === 0 ? 0 : row.capacityHp / 2,
      });
  });
  const before = charges(),
    sum = (list: number[]) => list.reduce((a, b) => a + b, 0),
    far = before.length / 2;
  expect(p.use("shift-shields", 0)).toBe("");
  const after = charges();
  expect(after[0]).toBeCloseTo(before[far]! / 2);
  expect(after[far]).toBeCloseTo(before[far]! / 2);
  expect(sum(after)).toBeCloseTo(sum(before));
  expect(p.db.shieldFocus.shipId.find(p.shipId)?.sector).toBe(0);
  expect(p.use("shift-shields", 0)).toMatch(/again in 12 s/);
});

test("a repair bay hurries or saves only for somebody who learned it", () => {
  const p = world("strong-back");
  p.upgrade();
  const [bay] = p.see("ownRepairBays");
  expect(bay, "the Bastion has a bay").toBeTruthy();
  const pace = (kind: string) => {
    const [row] = p.see("ownRepairBays");
    return p.call((ctx) =>
      worldModule.setRepairBayPace(ctx, {
        deviceId: row.deviceId,
        pace: kind,
        expectedRevision: BigInt(String(row.revision).replace("n", "")),
      }),
    );
  };
  expect(pace("rush")).toBe("Learn Rush Job first");
  p.learn("rush-job");
  expect(pace("thrift")).toBe("Master Rush Job first");
  expect(pace("rush")).toBe("");
  expect(p.see("ownRepairBays")[0].pace).toBe("rush");
  // It ends with the skill.
  p.operator((ctx) =>
    ctx.db.characterTalent.key.delete(JSON.stringify([p.me, "rush-job"])),
  );
  expect(p.see("ownRepairBays")[0].pace).toBe("");
});

test("Push It gives a quarter more for wear every second, and ends before the part breaks", () => {
  const p = world("fault-finder", "push-it"),
    { doc, catalog } = shipPrefabBinding(p.db, p.shipId)!,
    objects = prefabShipObjects(doc, catalog),
    [ox, oy] = prefabOrigin(doc),
    generator = objects.find((o) =>
      o.componentId?.startsWith("shield-generator."),
    )!,
    machines = objects.filter(
      (o) =>
        o !== generator &&
        /^(reactor|ion-drive|thrust-block)\./.test(o.componentId ?? ""),
    ),
    id = `${p.shipId}|${generator.id}`;
  /** The first free floor from which it works. */
  const beside = () => {
    const { min, max } = generator;
    for (let fore = min[0] - 1; fore <= max[0] + 1; fore += 0.25)
      for (let port = min[1] - 1; port <= max[1] + 1; port += 0.25) {
        const at: [number, number] = [oy - port, fore - ox];
        const far = (o: (typeof objects)[number]) => partDistanceM(doc, o, at);
        if (machines.some((o) => far(o) < far(generator))) continue;
        p.stand(...at);
        const said = p.use("push-it");
        if (!/^Stand/.test(said)) return said;
      }
    return "No floor beside it";
  };
  /** What the empty shield gains each second. */
  const charging = () => {
    p.operator((ctx) => {
      for (const row of [...ctx.db.shieldSector.by_ship.filter(p.shipId)])
        ctx.db.shieldSector.key.update({ ...row, chargeHp: 0 });
    });
    p.w.stepShipPowerTicks(2);
    return [...p.db.shieldSector.by_ship.filter(p.shipId)].reduce(
      (n: number, row: any) => n + row.rechargePerS,
      0,
    );
  };
  p.w.stepShipPowerTicks(40);
  const before = charging();
  expect(before).toBeGreaterThan(0);
  expect(p.use("push-it")).toMatch(/^Stand beside a reactor/);
  expect(beside()).toBe("");
  expect(p.see("visibleAbilityCues")).toMatchObject([
    { ability: "push-it", target: generator.id },
  ]);
  expect(charging()).toBeCloseTo(before * ABILITY_RULES.pushed, 3);
  const share = () => {
    const row = p.db.shipComponentDamage.id.find(id);
    return row ? row.hp / row.maxHp : 1;
  };
  p.seconds(5);
  expect(share()).toBeGreaterThan(0.85);
  expect(share()).toBeLessThan(0.93);
  p.operator((ctx) => {
    const row = ctx.db.shipComponentDamage.id.find(id);
    ctx.db.shipComponentDamage.id.update({ ...row, hp: row.maxHp * 0.26 });
  });
  p.seconds(3);
  expect(p.db.pushedPart.id.find(id)).toBeFalsy();
  expect(share()).toBeGreaterThan(0.2);
  expect(p.see("visibleAbilityCues")).toEqual([]);
  p.seconds(58);
  // Mastered: from anywhere aboard, and never the part that is nearly gone.
  p.learn("push-it+");
  expect(p.use("push-it")).toBe("");
  const pushed = [...p.db.pushedPart.by_ship.filter(p.shipId)];
  expect(pushed).toHaveLength(2);
  expect(pushed.map((row: any) => row.id)).not.toContain(id);
});

test("A pushed reactor gives more power and a pushed engine more thrust", () => {
  const push = (p: ReturnType<typeof world>, ...mounts: string[]) =>
    p.operator((ctx) => {
      for (const mount of mounts)
        ctx.db.pushedPart.insert({
          id: `${p.shipId}|mount:${mount}`,
          shipId: p.shipId,
          objectId: `mount:${mount}`,
          characterId: p.me,
          untilMicros: ctx.timestamp.microsSinceUnixEpoch + 20_000_000n,
        });
    });
  const p = world(),
    given = () => {
      p.operator((ctx) => {
        settleCharge(ctx.db, p.shipId);
        // One reactor is broken and the other worn, so everything it gives is needed.
        for (const [mount, performance] of [
          ["reactor", 0],
          ["reactor-2", 0.2],
        ] as const) {
          const objectId = "mount:" + mount,
            id = `${p.shipId}|${objectId}`;
          ctx.db.shipComponentDamage.id.delete(id);
          ctx.db.shipComponentDamage.insert({
            ...{ id, shipId: p.shipId, objectId, performance },
            ...{ hp: 1_000 * performance, maxHp: 1_000, state: "damaged" },
            ...{ componentId: "reactor.md", catalog: "ship-components-v1@4" },
            ...{ revision: 0n, updatedMicros: 0n },
          });
        }
        for (const d of [...ctx.db.shipPowerDevice.by_ship.filter(p.shipId)])
          updatePart(ctx.db, "shipPowerDevice", {
            ...d,
            energyJ: 0,
            running: d.mountId === "mount:reactor-2",
          });
        markShipSystemsDirty(ctx, p.shipId, "damage");
      });
      p.w.stepWorldTicks(1);
      p.w.stepShipPowerTicks(2);
      return currentShipPower({ db: p.db }, p.shipId)!.generationW;
    };
  const plain = given();
  expect(plain).toBeGreaterThan(0);
  push(p, "reactor-2");
  expect(given() / plain).toBeCloseTo(ABILITY_RULES.pushed, 3);

  const speed = (...pushed: string[]) => {
    const p = world();
    p.w.stepShipPowerTicks(40);
    sitAtHelm(p);
    push(p, ...pushed);
    for (let i = 1n; i <= 20n; i++) {
      p.call((ctx) =>
        worldModule.setIntent(ctx, {
          sequence: i,
          ...{ throttle: 1, turn: 0, dx: 0, dy: 0, sprint: false },
        }),
      );
      p.w.stepWorldTicks(1);
    }
    const { vx, vy } = shipMotionOf<ShipMotionRow>(p.db, p.shipId)!;
    return Math.hypot(vx, vy);
  };
  const gain = speed("xl-p", "xl-s") / speed();
  expect(gain).toBeGreaterThan(1.1);
  expect(gain).toBeLessThan(1.3);
});

/** Put somebody into space, so many metres straight out from the first outside door. */
function outside(p: ReturnType<typeof world>, id: string, metres: number) {
  const door = shipPrefabBinding(p.db, p.shipId)!.eva.entries[0]!,
    ship = p.db.shipWorldMotion.shipId.find(p.shipId),
    [x, y] = shipToWorld(ship, [
      door.outside[0] + door.normal[0] * metres,
      door.outside[1] + door.normal[1] * metres,
    ]);
  p.operator((ctx) => {
    ctx.db.constructionLocation.characterId.delete(id);
    ctx.db.evaBody.insert({
      ...{ characterId: id, owner: ctx.db.character.id.find(id).owner },
      ...{ systemId: ship.systemId, cellX: ship.cellX, cellY: ship.cellY },
      ...{ phase: "free", x, y, vx: ship.vx, vy: ship.vy, heading: 0 },
      ...{ anchorShipId: "", localX: 0, localY: 0, localHeading: 0 },
      ...{ refShipId: p.shipId, refVx: 0, refVy: 0, forward: 0, strafe: 0 },
      ...{ turn: 0, walking: false, exitShipId: "", visitId: "", deckId: "" },
      ...{ returnEndsMicros: 0n, serverTick: 0n, revision: 0n },
    });
  });
  return door;
}
/** Open one outside door, whoever may do so. */
function openDoor(p: ReturnType<typeof world>, doorId: string) {
  const binding = shipPrefabBinding(p.db, p.shipId)!;
  p.operator((ctx) => {
    const deviceId = binding.logic!.doors.find(
        (d) => d.doorId === doorId,
      )!.deviceId,
      key = `${p.shipId}/${deviceId}`,
      row = {
        ...{ key, shipId: p.shipId, deviceId, kind: "door" },
        instanceRevision: ctx.db.constructionInstance.id.find(p.shipId)
          .revision,
        stateJson: JSON.stringify({
          ...logicDeviceState(ctx.db, binding, deviceId)!,
          open: true,
        }),
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      };
    if (ctx.db.shipLogicState.key.find(key))
      ctx.db.shipLogicState.key.update(row);
    else ctx.db.shipLogicState.insert(row);
  });
}
const offerIn = (rows: any[], ability: string) =>
  rows.find((row) => row.ability === ability && row.name);

test("Map Swap needs both people beside each other until it is mastered", () => {
  const p = world("deep-breath", "map-swap"),
    friend = p.friend("Mapper", 9),
    take = () =>
      p.callAs(friend, (ctx) =>
        worldModule.acceptMapOffer(ctx, { characterId: p.me }),
      ),
    offer = () =>
      offerIn(p.seenBy(friend, "visibleAbilityCues"), "map-swap")?.name;
  expect(p.use("map-swap")).toBe("");
  expect(take()).toBe("Stand within 4 m");
  expect(offer()).toBeUndefined();
  p.learn("map-swap+");
  // Out of sight too: the offer still names whoever makes it.
  outside(p, friend, 30);
  expect(offer()).toBe("Skilled");
  expect(take()).not.toMatch(/Stand|Nobody/);
});

test("Throw a Line reels a person outside to the open door, once they take it", () => {
  const p = world("deep-breath", "throw-line"),
    friend = p.friend("Drifter", 1),
    door = outside(p, friend, 25),
    take = () =>
      p.callAs(friend, (ctx) =>
        worldModule.acceptLineOffer(ctx, { characterId: p.me }),
      ),
    apart = () => {
      const body = p.db.evaBody.characterId.find(friend),
        [x, y] = shipToWorld(
          p.db.shipWorldMotion.shipId.find(p.shipId),
          door.hatch,
        );
      return body && Math.hypot(body.x - x, body.y - y);
    };
  p.stand(...door.inside);
  expect(p.use("throw-line")).toBe("Stand at an open airlock of a ship");
  openDoor(p, door.id);
  expect(take()).toBe("Nobody throws you a line");
  expect(p.use("throw-line")).toBe("");
  expect(
    offerIn(p.seenBy(friend, "visibleAbilityCues"), "throw-line"),
  ).toMatchObject({ characterId: p.me, name: "Skilled" });
  // Nothing pulls at them before they agree.
  expect(p.db.evaTetherLink.id.find(friend)).toBeFalsy();
  const from = apart()!;
  expect(take()).toBe("");
  p.seconds(4);
  expect(from - apart()!).toBeGreaterThan(8);
  p.seconds(8);
  // They have no right to enter this ship, so the line lets go at the door.
  expect(p.db.evaTetherLink.id.find(friend)).toBeFalsy();
  expect(apart()!).toBeLessThan(3);
});

test("A line helps the owner of the ship all the way in", () => {
  const p = world(),
    friend = p.friend("Thrower", 1),
    door = outside(p, p.me, 12);
  openDoor(p, door.id);
  p.operator((ctx) => {
    for (const node of ["deep-breath", "throw-line"])
      ctx.db.characterTalent.insert({
        key: JSON.stringify([friend, node]),
        characterId: friend,
        node,
        learnedMicros: 0n,
      });
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(friend),
      localX: door.inside[0],
      localY: door.inside[1],
    });
  });
  expect(
    p.callAs(friend, (ctx) =>
      worldModule.useAbility(ctx, { ability: "throw-line", aim: 0 }),
    ),
  ).toBe("");
  expect(
    p.call((ctx) => worldModule.acceptLineOffer(ctx, { characterId: friend })),
  ).toBe("");
  p.seconds(5);
  expect(p.db.evaBody.characterId.find(p.me)).toBeFalsy();
  expect(p.db.constructionLocation.characterId.find(p.me)?.instanceId).toBe(
    p.shipId,
  );
});

test("Called Shot sends near hits to the marked part, and mastery frees the next mark when it breaks", () => {
  const p = world("cool-hands", "called-shot"),
    prey = p.w.enterPlayer(p.w.connectDevPlayer("Prey"), "Prey").shipId;
  sitAtHelm(p);
  p.operator((ctx) => {
    const own = shipMotionOf<ShipMotionRow>(ctx.db, p.shipId)!;
    for (const [id, ahead] of [
      [p.shipId, 0],
      [prey, 120],
    ] as const) {
      const at = {
        ...shipMotionOf<ShipMotionRow>(ctx.db, id)!,
        ...{ systemId: own.systemId, x: 5_000, y: 5_000 + ahead },
        ...{ vx: 0, vy: 0, omega: 0, heading: 0 },
      };
      const { cellX, cellY } = spatialCell(at);
      saveShipMotion(ctx.db, {
        ...at,
        ...{ cellX: BigInt(cellX), cellY: BigInt(cellY) },
      });
    }
  });
  expect(p.use("called-shot", Math.PI)).toBe("Aim at a ship you can see");
  expect(p.use("called-shot")).toBe("");
  const target = () => p.see("visibleAbilityCues")[0]?.target as string,
    [ship, marked] = target().split("|");
  expect(ship).toBe(prey);
  // A point that is nearer to another part, but still within reach of the mark.
  const { doc, catalog } = shipPrefabBinding(p.db, prey)!,
    parts = prefabShipObjects(doc, catalog),
    part = parts.find((o) => o.id === marked)!,
    [ox, oy] = prefabOrigin(doc);
  const spots: [number, number][] = [];
  for (let fore = part.min[0] - 6; fore <= part.max[0] + 6; fore += 0.25)
    for (let port = part.min[1] - 6; port <= part.max[1] + 6; port += 0.25) {
      const at: [number, number] = [oy - port, fore - ox];
      if (impactedMount(doc, parts, at, new Set()) !== marked) spots.push(at);
    }
  const far = (at: [number, number]) => partDistanceM(doc, part, at),
    near = spots.find((at) => far(at) > 0.5 && far(at) < 1.9)!,
    outOf = spots.find((at) => far(at) > 2.2)!;
  const strike = (at: [number, number], amount: number, id = marked) => {
    const damage = () => p.db.shipComponentDamage.id.find(`${prey}|${id}`)?.hp;
    p.operator((ctx) => {
      for (const row of [...ctx.db.shieldSector.by_ship.filter(prey)])
        ctx.db.shieldSector.key.update({ ...row, chargeHp: 0 });
      applyShipStrike(ctx, p.shipId, prey, at, amount, "kinetic", "test");
    });
    return damage();
  };
  expect(strike(outOf, 200)).toBeUndefined();
  const left = strike(near, 200);
  expect(left).toBeGreaterThan(0);
  // Without the mastery a broken part only ends the mark.
  for (let i = 0; i < 40 && strike(near, 4_000) !== 0; i++);
  expect(target()).toBeUndefined();
  expect(p.use("called-shot")).toMatch(/^Called Shot again in \d+ s$/);
  p.learn("called-shot+");
  p.seconds(31);
  expect(p.use("called-shot")).toBe("");
  const next = target().split("|")[1]!,
    { min, max } = parts.find((o) => o.id === next)!,
    middle: [number, number] = [
      oy - (min[1] + max[1]) / 2,
      (min[0] + max[0]) / 2 - ox,
    ];
  expect(next).not.toBe(marked);
  for (let i = 0; i < 40 && strike(middle, 4_000, next) !== 0; i++);
  expect(target()).toBeUndefined();
  expect(p.use("called-shot")).toBe("");
});
