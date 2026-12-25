/** The skills with a button on the real module (#471): who may use them, what they do, what ends. */
import { ABILITY_RULES } from "@sidereal/content/progression";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { damageCharacter } from "./combat-damage";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { saveCharacter } from "./character-place";
import { shipPrefabBinding } from "./ship-logic";
import { answer } from "./view-scenario-test-support";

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
  return {
    ...{ w, db, me, shipId, operator, learn, stand, vitals },
    call: (act: (ctx: any) => void) => call(session.auth, act),
    upgrade: () => ({ session } = w.upgradeBastionToRepairBay(session, shipId)),
    use: (ability: string, aim = 0) =>
      call(session.auth, (ctx) =>
        worldModule.useAbility(ctx, { ability, aim }),
      ),
    seconds: (n: number) => w.stepWorldTicks(Math.round(n * 20)),
    health: (health: number) =>
      operator((ctx) =>
        ctx.db.characterVitals.characterId.update({
          ...ctx.db.characterVitals.characterId.find(me),
          health,
        }),
      ),
    hit: (amount: number) =>
      operator(
        (ctx) => void damageCharacter(ctx, me, amount, { causationId: "test" }),
      ),
    see: (view: string) => {
      const shown = answer(view, w.harness.viewContext(session.auth));
      return shown ? shown.split("\n").map((row) => JSON.parse(row)) : [];
    },
  };
}

test("Brace has to be learned, holds the body still, softens hits and then needs its wait", () => {
  const p = world();
  expect(p.use("brace")).toBe("Learn Brace first");
  const plain = p.vitals().health;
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
  // Nothing at once: it grows while the player stays out of the fight.
  expect(p.vitals().health - early).toBeCloseTo(dose.perSecond * 2, 0);
  p.hit(1);
  expect(p.db.slowDose.characterId.find(p.me)).toBeFalsy();
  expect(p.see("visibleAbilityCues")).toEqual([]);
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
          catalog,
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

test("Shift Shields needs the helm and moves half the far side without making charge", () => {
  const p = world("cool-hands", "shift-shields", "shift-shields+");
  p.w.stepShipPowerTicks(40);
  expect(p.use("shift-shields")).toBe("Occupy the helm first");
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
