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
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { shipToWorld } from "@sidereal/sim/eva";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { logicDeviceState, shipPrefabBinding } from "./ship-logic";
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
  /** Put a ship somewhere else in its system. */
  const place = (id: string, x: number, y: number) =>
    operator((ctx) => {
      const { cellX, cellY } = spatialCell({ x, y });
      saveShipMotion(ctx.db, {
        ...shipMotionOf<ShipMotionRow>(ctx.db, id)!,
        ...{ x, y, cellX: BigInt(cellX), cellY: BigInt(cellY) },
      });
    });
  /** Somebody else in a ship of their own, so many metres beside this one. */
  const wingman = (name: string, metres: number) => {
    const other = w.connectDevPlayer(name),
      { characterId: id, shipId: theirs } = w.enterPlayer(other, name);
    others.set(id, other);
    expect(
      call(other.auth, (ctx) => worldModule.claimInputControl(ctx, {})),
    ).toBe("");
    operator((ctx) => {
      const own = shipMotionOf<ShipMotionRow>(ctx.db, shipId)!;
      saveShipMotion(ctx.db, {
        ...shipMotionOf<ShipMotionRow>(ctx.db, theirs)!,
        ...{ systemId: own.systemId, vx: own.vx, vy: own.vy },
      });
    });
    const { x, y } = shipMotionOf<ShipMotionRow>(db, shipId)!;
    place(theirs, x + metres, y);
    return { id, shipId: theirs };
  };
  return {
    ...{
      w,
      db,
      me,
      shipId,
      operator,
      learn,
      stand,
      vitals,
      friend,
      wingman,
      place,
    },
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

type Skilled = ReturnType<typeof skilledWorld>;
/** Put somebody into space, so many metres straight out from the first outside door. */
export function outside(p: Skilled, id: string, metres: number) {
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
export function openDoor(p: Skilled, doorId: string) {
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
/** Take the pilot's seat of the own ship. */
export function sitAtHelm(p: Skilled, other?: { id: string; shipId: string }) {
  const { doc, catalog } = shipPrefabBinding(p.db, other?.shipId ?? p.shipId)!;
  const [x, y] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  p.operator((ctx) =>
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(other?.id ?? p.me),
      localX: x,
      localY: y,
    }),
  );
  p.w.stepWorldTicks(1);
  const [seat] = other
    ? p.seenBy(other.id, "ownAuthoredFlights")
    : p.see("ownAuthoredFlights");
  expect(
    (other ? (act: (ctx: any) => void) => p.callAs(other.id, act) : p.call)(
      (ctx) =>
        worldModule.enterAuthoredPilot(ctx, {
          stationId: seat.stationId,
          expectedStationRevision: BigInt(
            String(seat.stationRevision).replace("n", ""),
          ),
          operationId: "abilities-helm" + (other?.id ?? ""),
        }),
    ),
  ).toBe("");
}
