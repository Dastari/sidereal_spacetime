import { readStationDeckId } from "@sidereal/sim/station-structure";
import { constructionInstances } from "@sidereal/net/visited-ship";
import { tables, type DbConnection } from "@sidereal/net";
import type { Bill } from "@sidereal/content/industry-core";
import { addBills, buildRooms, inBox } from "@sidereal/sim/factory-build";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { prefabShipOf } from "./prefab-objects";

/** What lies in the crates of the cargo room that a line stands in (#1251). Asked for
 * only while the window of a machine is open: the server looks into every crate. */
export function watchRoomCrates(connection: DbConnection) {
  const { db } = connection;
  let disposed = false;
  const rows = connection
    .subscriptionBuilder()
    .onApplied(() => {
      if (disposed) rows.unsubscribe();
    })
    .subscribe([tables.ownBuildingMetal, tables.ownFactoryBatches]);
  let read: string | undefined;
  let rooms: ReturnType<typeof buildRooms> = [];
  return {
    goods(line: FactoryLineRow): Bill {
      const station = readStationDeckId(line.deckId);
      if (station) {
        const summary = [...db.ownBuildingMetal.iter()].find(
          (c) => c.containerId === station.stationId,
        );
        return summary?.deckId === line.deckId
          ? (JSON.parse(summary.goodsJson) as Bill)
          : {};
      }
      const document = constructionInstances(db).find(
        ({ id }) => id === line.instanceId,
      )?.documentJson;
      if (document !== read) {
        read = document;
        const ship = prefabShipOf(document);
        rooms = ship ? buildRooms(ship.doc, ship.catalog) : [];
      }
      const { bounds } = JSON.parse(line.layoutJson) as FactoryLayout;
      const room = rooms.find((r) =>
        inBox(
          r,
          line.x + (bounds.x0 + bounds.x1) / 2,
          line.y + (bounds.y0 + bounds.y1) / 2,
        ),
      );
      if (!room) return {};
      return addBills(
        [...db.ownBuildingMetal.iter()]
          .filter((c) => c.deckId === line.deckId && inBox(room, c.x, c.y))
          .map((c) => JSON.parse(c.goodsJson) as Bill),
      );
    },
    dispose() {
      disposed = true;
      if (rows.isActive()) rows.unsubscribe();
    },
  };
}
