import assert from "node:assert/strict";
import { tables, type DbConnection } from "../packages/net/src/generated";
import { stationDeckId } from "../packages/sim/src/station-structure";
import type { StationPlayer } from "./station-smoke";

/** Keep the same sockets as one visitor steps into a closed room and the other stays by the kiosk. */
export async function wharfVisibility(
  walker: StationPlayer,
  neighbour: StationPlayer,
  outside: StationPlayer,
  stationId: string,
  wait: (test: () => boolean, label: string) => Promise<void>,
  write: (sql: string) => void,
) {
  const people = [walker, neighbour, outside];
  let ready = 0;
  for (const { c } of people)
    c.subscriptionBuilder()
      .onApplied(() => ready++)
      .subscribe([
        tables.visibleSalvageItems,
        tables.visibleSecondHand,
        tables.ownItemEffects,
      ]);
  await wait(() => ready === people.length, "station inventory views applied");
  const pile = crypto.randomUUID(),
    item = crypto.randomUUID(),
    sale = crypto.randomUUID();
  const [x, y] = walker.at(),
    deck = stationDeckId(stationId, 2);
  const sees = ({ db }: DbConnection) => ({
    pile: [...db.visibleSalvageContainers.iter()].some((r) => r.id === pile),
    loot: [...db.visibleSalvageItems.iter()].some((r) => r.id === item),
    listing: [...db.visibleSecondHand.iter()].some((r) => r.itemId === sale),
    effect: [...db.ownItemEffects.iter()].some((r) => r.itemId === sale),
  });
  const empty = { pile: false, loot: false, listing: false, effect: false };
  const clean = () => {
    write(`DELETE FROM station_second_hand WHERE item_id = '${sale}'`);
    write(`DELETE FROM item_effect WHERE item_id = '${sale}'`);
    write(`DELETE FROM salvage_container WHERE id = '${pile}'`);
    write(`DELETE FROM salvage_expiry_schedule WHERE salvage_id = '${pile}'`);
    write(`DELETE FROM inventory_item WHERE id = '${item}'`);
  };
  try {
    // Fixtures in the isolated smoke database, on an already populated station.
    write(
      `INSERT INTO inventory_item (id, character_id, definition_id, container_id, equipment_slot, x, y, rotated, quantity, grade) VALUES ('${item}', '', 'medkit', '${pile}', '', 0, 0, false, 1, 1)`,
    );
    write(
      `INSERT INTO salvage_container (id,kind,source_id,source_name,system_id,ship_id,deck_id,x,y,cell_x,cell_y,container_id,expires_micros,revision,theme,debris) VALUES ('${pile}','corpse','','Smoke','','${stationId}','${deck}',${x},${y},0,0,'${pile}',${(Date.now() + 600000) * 1000},1,'','')`,
    );
    write(
      `INSERT INTO item_effect (item_id,effects_json,rule_revision) VALUES ('${sale}', '[]', 1)`,
    );
    write(
      `INSERT INTO station_second_hand (item_id,station_id,shop_id,definition_id,sold_micros) VALUES ('${sale}','${stationId}','kiosk-2','medkit',1)`,
    );
    await wait(
      () =>
        Object.values(sees(walker.c)).every(Boolean) &&
        sees(neighbour.c).effect,
      "kiosk and salvage in the Wharf",
    );
    assert.deepEqual(sees(outside.c), empty);
    return {
      async closed() {
        await wait(
          () => !sees(walker.c).pile && !sees(walker.c).listing,
          "the door closes on the Wharf",
        );
        assert.deepEqual(sees(walker.c), empty);
        assert(sees(neighbour.c).pile && sees(neighbour.c).effect);
        write(`UPDATE salvage_container SET revision = 2 WHERE id = '${pile}'`);
        await wait(
          () =>
            [...neighbour.c.db.visibleSalvageContainers.iter()].some(
              (r) => r.id === pile && r.revision === 2n,
            ),
          "only the person still in the Wharf receives the update",
        );
        assert.deepEqual(sees(walker.c), empty);
        assert.deepEqual(sees(outside.c), empty);
      },
      async returned() {
        await wait(
          () =>
            sees(walker.c).pile &&
            sees(walker.c).listing &&
            sees(walker.c).effect,
          "the visitor sees the kiosk again",
        );
      },
      clean,
    };
  } catch (error) {
    clean();
    throw error;
  }
}
