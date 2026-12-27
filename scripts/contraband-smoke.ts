/**
 * Contraband and the law about it (#718) over real websockets: a player finds
 * the hidden place that sells, buys and drinks, sells at the other place, is
 * found out at the arches, and answers three times: goods, fine, wait. A second
 * player on the same floor learns nothing of any of it.
 */
import { onCameraShift } from "@sidereal/sim/station-posts";
import assert from "node:assert/strict";
import { STARTING_CREDITS } from "../packages/content/src/currencies";
import { KEYSTONE_PLAN } from "../packages/content/src/station-plan";
import { tables } from "../packages/net/src/generated";
import {
  stationStructure,
  wingToStation,
} from "../packages/sim/src/station-structure";
import { HIDDEN_CONTACTS } from "../packages/world/src/contraband-places";
import {
  leaveStationCleanly,
  placeKeystone,
  putAboard,
  shuttleHome,
  stationPlayer,
  type StationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
const KEYSTONE = stationStructure("keystone", 3)!;
const BILGEFIRE = "contraband-bilgefire";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function contrabandSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  sql: (query: string) => void,
) {
  const [p, other] = await Promise.all([
    stationPlayer(client, wait, "Goods Check"),
    stationPlayer(client, wait, "Goods Witness"),
  ]);
  try {
    // Earlier steps moved the station to their own ships.
    const ship = p.c.db.visibleShipMotion.shipId.find(p.actor().shipId)!;
    placeKeystone(operator, ship, ship.systemId, [
      p.actor().id,
      other.actor().id,
    ]);
    await wait(() => p.c.db.visibleStations.count() === 1n, "station seen");
    const { stationId } = [...p.c.db.visibleStations.iter()][0]!;
    for (const q of [p, other]) {
      let applied = false;
      q.c
        .subscriptionBuilder()
        .onApplied(() => (applied = true))
        .subscribe([
          tables.ownContrabandOffers,
          tables.ownLawCase,
          tables.ownSubstanceState,
          tables.ownCharacterWallet,
          tables.ownInventoryState,
          tables.ownInventoryItems,
        ]);
      await wait(() => applied, "contraband views");
    }
    await putAboard(operator, p, wait, stationId);

    const { db, reducers } = p.c,
      me = p.actor().id,
      run = `goods-${Date.now()}`;
    let n = 0;
    const order = () => ({
        expectedRevision: [...db.ownInventoryState.iter()][0]!.revision,
        operationId: `${run}-${++n}`,
      }),
      credits = () => Number([...db.ownCharacterWallet.iter()][0]?.credits),
      goods = () =>
        [...db.ownInventoryItems.iter()].filter(
          (i) => i.definitionId === BILGEFIRE,
        ),
      gear = () => [...db.ownInventoryItems.iter()].length - goods().length,
      offer = () => [...db.ownContrabandOffers.iter()][0],
      lawCase = () => [...db.ownLawCase.iter()][0],
      effect = () => [...db.ownSubstanceState.iter()][0];
    /** Into the room as an operator, then to a point of it. */
    const putAt = async (room: string, at: readonly [number, number]) => {
      if (roomNow() !== room)
        await putAboard(operator, p, wait, stationId, room);
      const wing = KEYSTONE_PLAN.wings.find(
          ({ id }) =>
            id === KEYSTONE_PLAN.rooms.find((r) => r.id === room)!.wing,
        )!,
        [x, y] = wingToStation(wing, [...at]);
      sql(
        `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${me}'`,
      );
    };
    const roomNow = () =>
      KEYSTONE.roomAt(
        [...db.ownStationVisit.iter()][0]?.deck ?? 2,
        ...(p.at() as [number, number]),
      )?.id;
    // The patrol finds a bottle now and then, and then nobody trades with them.
    // It has just looked and found nothing, so only the arches roll here.
    sql(
      `INSERT INTO scan_pass (id, load, at_micros) VALUES ('${me}|patrol', 1000, ${BigInt(Date.now()) * 1000n})`,
    );
    const [seller, buyer] = HIDDEN_CONTACTS.keystone!;
    await reducers.claimTestAllowance({ operationId: `${run}-allowance` });
    await wait(() => credits() > STARTING_CREDITS, "test credits");

    // Nothing to see, and nothing to be told, until one stands right beside it.
    assert.equal(db.ownContrabandOffers.count(), 0n);
    const buy = async () => {
      const had = goods().length,
        left = credits();
      await reducers.buyContraband({
        definitionId: BILGEFIRE,
        expectedPrice: BigInt(seller!.offers[0]!.price),
        ...order(),
      });
      await wait(
        () =>
          goods().length === had + 1 &&
          credits() === left - seller!.offers[0]!.price,
        "bottle and wallet move together",
      );
    };
    await assert.rejects(buy(), /nothing here/);
    const stock = async (bottles: number) => {
      await putAt(seller!.room, seller!.stand);
      await wait(() => offer()?.sells === true, "the hidden seller is found");
      while (goods().length < bottles) await buy();
    };
    await stock(3);
    const drink = () =>
      reducers.useInventoryItem({
        itemId: goods()[0]!.id,
        targetItemId: "",
        ...order(),
      });
    await drink();
    await wait(() => !!effect() && goods().length === 2, "the boost starts");
    await assert.rejects(drink(), "no second one while the first works");

    await putAt(buyer!.room, buyer!.stand);
    assert(!lawCase(), "a scan rang before the sale");
    await wait(() => offer()?.sells === false, "the hidden buyer is found");
    const before = credits();
    await reducers.sellContraband({
      itemId: goods()[0]!.id,
      expectedPrice: BigInt(buyer!.offers[0]!.price),
      ...order(),
    });
    await wait(
      () => credits() === before + buyer!.offers[0]!.price,
      "sold for credits",
    );

    // Through the arches until they ring. A scan that finds nothing remembers
    // the goods for half an hour; here that is forgotten at once.
    const own = gear();
    const caught = async (finds: number) => {
      // An arch without a staffed desk has nobody to receive the scan.
      const deadline = Date.now() + 65000;
      while (!onCameraShift(Date.now()) || !onCameraShift(Date.now() + 13000)) {
        assert(Date.now() < deadline, "desk did not reopen");
        await sleep(500);
      }
      for (let tries = 0; !lawCase(); tries++) {
        assert(tries < 12, "the arches never found a bottle");
        sql(`DELETE FROM scan_pass WHERE id = '${me}|arch'`);
        for (const y of [105, 102]) {
          await putAt("security", [128.3, y]);
          await sleep(500);
        }
      }
      assert.equal(lawCase()!.finds, finds);
    };
    await caught(1);
    await assert.rejects(
      reducers.dropInventoryItem({ itemId: goods()[0]!.id, ...order() }),
      /Common Watch/,
    );
    const answer = (choice: string) =>
      reducers.answerLaw({ choice, ...order() });
    await assert.rejects(answer("pay"));
    await answer("hand-over");
    await wait(() => !lawCase() && !goods().length, "goods handed over");

    await stock(1);
    await caught(2);
    const { fine } = lawCase()!,
      had = credits();
    assert(fine > 0);
    await answer("pay");
    await wait(() => !lawCase() && credits() === had - fine, "fined once");

    await stock(1);
    await caught(3);
    await answer("wait");
    await wait(() => lawCase()?.stage === "waiting", "in the interview room");
    const waited = lawCase()!.waitLeftMs;
    await wait(() => lawCase()!.waitLeftMs < waited, "the time runs");
    sql(`UPDATE law_case SET wait_left_ms = 1000 WHERE character_id = '${me}'`);
    await wait(() => !lawCase(), "wait served");
    assert.equal(goods().length, 0);
    assert.equal(gear(), own, "everything else stays theirs");

    const learnt = (q: StationPlayer) =>
      Number(
        q.c.db.ownContrabandOffers.count() +
          q.c.db.ownLawCase.count() +
          q.c.db.ownSubstanceState.count(),
      );
    assert.equal(learnt(other), 0, "nobody else is told");
    // The next step moves the station, and needs it empty.
    await shuttleHome(operator, p, wait, ship.shipId);
    return { bought: 5, sold: 1, answers: ["hand-over", "pay", "wait"], fine };
  } finally {
    for (const q of [p, other]) {
      await leaveStationCleanly(operator, q, wait);
      q.c.disconnect();
    }
  }
}
