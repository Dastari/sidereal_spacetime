import assert from "node:assert/strict";
import { tables, type DbConnection } from "../packages/net/src/generated";
import { planToShip } from "../packages/sim/src/prefab-cargo-sockets";
import { STARTER_PREFAB } from "./native-starter-smoke";
import type { visitorRoomsSmoke } from "./visitor-rooms-smoke";

/** The private fixture moves the two players and switches on the draft. All hits come from
 * ordinary fire commands. The observer stays subscribed through revocation. */
export async function sharedPane(
  host: DbConnection,
  spy: DbConnection,
  fixture: Parameters<typeof visitorRoomsSmoke>[0],
) {
  const { write, wait, sql } = fixture;
  const captain = [...host.db.ownCharacters.iter()][0]!;
  const guest = [...spy.db.ownCharacters.iter()][0]!;
  const state = () => [...host.db.ownCombat.iter()][0]!;
  const rows = (c: DbConnection) =>
    [...c.db.visibleSurfaceDamage.iter()].filter(
      (r) => r.shipId === captain.shipId && !r.side,
    );
  const pane = (c: DbConnection) => rows(c).flatMap((r) => r.panes)[0];
  const [old] = sql(["key"], "economy_state WHERE id = 0");
  const update = () =>
    write(
      "UPDATE economy_state SET key = '" +
        crypto.randomUUID() +
        "' WHERE id = 0",
    );
  write(
    "INSERT INTO economy_factor (definition_id, price, stock, swing, comes, goes) VALUES ('setting:battle-marks:enabled', 2, 1, 1, 1, 1)",
  );
  if (old) update();
  else
    write(
      "INSERT INTO economy_state (id, key, changed_micros) VALUES (0, 'marks-smoke', 1)",
    );
  const fire = async (
    aimAngle: number,
    aimDistance: number,
    aimHeight: number,
  ) => {
    const before = state();
    await host.reducers.fireWeaponAt({
      itemId: before.weaponItemId,
      expectedRevision: before.revision,
      operationId: crypto.randomUUID(),
      aimAngle,
      aimDistance,
      aimHeight,
    });
    await wait(
      () => state().shotSequence > before.shotSequence,
      "accepted pistol shot",
    );
    await new Promise((resolve) => setTimeout(resolve, before.cooldownMs + 60));
  };
  try {
    const subscribe = () =>
      host
        .subscriptionBuilder()
        .subscribe([tables.visibleSurfaceDamage, tables.ownCombatImpact]);
    const initial = subscribe();
    await host.reducers.claimStarterKit({});
    const pistol = () =>
      [...host.db.ownInventoryItems.iter()].find(
        (i) => i.definitionId === "compact-pistol",
      );
    await wait(() => !!pistol(), "starter pistol");
    await host.reducers.equipInventoryItem({
      itemId: pistol()!.id,
      expectedRevision: [...host.db.ownInventoryState.iter()][0]!.revision,
      operationId: crypto.randomUUID(),
    });
    await wait(() => state().weaponItemId === pistol()?.id, "pistol in hand");
    const [x, y] = planToShip(STARTER_PREFAB)(4.65, 1.5);
    write(
      `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${captain.id}'`,
    );
    write(
      `UPDATE character SET local_x = ${x + 1}, local_y = ${y + 0.5} WHERE id = '${guest.id}'`,
    );
    await fire(0, 0.2, 0);
    await wait(
      () => rows(host).some((r) => r.marks.length > 0),
      "captain sees deck mark",
    );
    for (let hits = 1; hits <= 3; hits++) {
      await fire(Math.PI, 1.1, 1.3);
      const impact = [...host.db.ownCombatImpact.iter()][0]!;
      assert.equal(
        impact.kind,
        "glass",
        JSON.stringify([impact.kind, impact.targetId, rows(host)]),
      );
      assert.equal(pane(host)?.hits, hits, JSON.stringify(rows(host)));
      await wait(
        () => pane(spy)?.hits === hits,
        "guest sees the same pane stage " + hits,
      );
    }
    assert.deepEqual(rows(spy), rows(host));
    await new Promise<void>((done) => initial.unsubscribeThen(() => done()));
    subscribe();
    await wait(
      () => pane(host)?.hits === 3,
      "broken pane survives a fresh subscription",
    );
    assert.deepEqual(rows(host), rows(spy));
    await fire(Math.PI, 1.1, 1.3);
    assert.notEqual(
      [...host.db.ownCombatImpact.iter()][0]?.kind,
      "glass",
      "next shot passes",
    );
    return async () => {
      try {
        await wait(() => !rows(spy).length, "guest loses every interior hit");
        await fire(0, 0.2, 0);
        assert.equal(
          rows(host)
            .flatMap((r) => r.marks)
            .find((m) => m.kind === "floor")?.hits,
          2,
        );
        assert.deepEqual(rows(spy), [], "no further damage after leaving");
      } finally {
        reset();
      }
    };
  } catch (error) {
    reset();
    throw error;
  }
  function reset() {
    write(
      "DELETE FROM economy_factor WHERE definition_id = 'setting:battle-marks:enabled'",
    );
    if (old) update();
    else write("DELETE FROM economy_state WHERE id = 0");
  }
}
