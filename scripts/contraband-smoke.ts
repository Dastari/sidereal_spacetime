/**
 * Contraband and the law about it (#718) over real websockets: a player finds
 * the hidden place that sells, buys and drinks, sells at the other place, is
 * found out at the arches, and answers three times: goods, fine, wait. A second
 * player on the same floor learns nothing of any of it.
 */
import assert from "node:assert/strict";
import { KEYSTONE_PLAN } from "../packages/content/src/station-plan";
import { tables } from "../packages/net/src/generated";
import { wingToStation } from "../packages/sim/src/station-structure";
import { HIDDEN_CONTACTS } from "../packages/world/src/contraband-places";
import {
  placeKeystone,
  stationPlayer,
  type StationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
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
    await p.c.reducers.enterStation({ stationId });
    await wait(() => p.actor().shipId === stationId, "aboard");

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
    // The deck first: the place is then written last, whatever a step between
    // the two makes of somebody inside a wall.
    const put = (deck: number, [x, y]: readonly [number, number]) => {
      sql(
        `UPDATE station_visit SET deck = ${deck} WHERE character_id = '${me}'`,
      );
      sql(
        `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${me}'`,
      );
    };
    const putAt = (room: string, at: readonly [number, number]) => {
      const r = KEYSTONE_PLAN.rooms.find(({ id }) => id === room)!,
        wing = KEYSTONE_PLAN.wings.find(({ id }) => id === r.wing)!;
      put(r.deck, wingToStation(wing, [...at]) as [number, number]);
    };
    const [seller, buyer] = HIDDEN_CONTACTS.keystone!;
    await reducers.claimTestAllowance({ operationId: `${run}-allowance` });
    await wait(() => credits() > 0, "test credits");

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
      putAt(seller!.room, seller!.stand);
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

    putAt(buyer!.room, buyer!.stand);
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
      for (let tries = 0; !lawCase(); tries++) {
        assert(tries < 12, "the arches never found a bottle");
        sql(`DELETE FROM scan_pass WHERE id = '${me}|arch'`);
        for (const y of [105, 102]) {
          putAt("security", [128.3, y]);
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
    await wait(() => !lawCase(), "let out by itself");
    assert.equal(goods().length, 0);
    assert.equal(gear(), own, "everything else stays theirs");

    const learnt = (q: StationPlayer) =>
      Number(
        q.c.db.ownContrabandOffers.count() +
          q.c.db.ownLawCase.count() +
          q.c.db.ownSubstanceState.count(),
      );
    assert.equal(learnt(other), 0, "nobody else is told");
    return { bought: 5, sold: 1, answers: ["hand-over", "pay", "wait"], fine };
  } finally {
    for (const q of [p, other]) q.c.disconnect();
  }
}
