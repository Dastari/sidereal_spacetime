/** A player with skills on the real module, for the tests of the skill tree (#471). */
import { expect } from "vitest";
import * as worldModule from "./index";
import { damageCharacter } from "./combat-damage";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { freshVitals } from "@sidereal/sim/combat-damage";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { saveCharacter } from "./character-place";
import { answer } from "./view-scenario-test-support";

/** The module remembers compiled ships by id, across test worlds. */
let worlds = 0;
export function skilledWorld(...nodes: string[]) {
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
