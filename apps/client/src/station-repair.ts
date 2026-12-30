import {
  createRepairWindow,
  creditsText,
  type StationRepair,
} from "@sidereal/canvas-ui/station-repair";
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { DbConnection } from "@sidereal/net";
import { activeCharacter } from "./character-roster";
import { gameAudio } from "./game-audio";
import { createOperationId } from "./operation-id";
import { repairStep } from "./ship-trouble";
import { createOrders } from "./station-shop-service";

const nameOf = (id: string) => inventoryDefinition(id).name.toLowerCase();

/** What the station asks for mending this ship at its berth (#1442). */
export function stationRepairOffer(
  db: Pick<DbConnection["db"], "ownStationRepairOffer" | "ownCharacterWallet">,
  shipId: string,
): StationRepair | undefined {
  const row = [...db.ownStationRepairOffer.iter()].find(
    (r) => r.shipId === shipId,
  );
  if (!row) return;
  const goods = JSON.parse(row.goodsJson) as Record<string, number>,
    short = JSON.parse(row.shortJson) as string[];
  const [wallet] = db.ownCharacterWallet.iter();
  return {
    ...row,
    creditGap:
      wallet && row.affordable < row.possible
        ? Math.max(0, row.possibleCredits - Number(wallet.credits))
        : undefined,
    goods: Object.entries(goods).map(([id, quantity]) => ({
      name: (id.startsWith("part.") ? "new " : "") + nameOf(id),
      quantity,
    })),
    short: short.map(nameOf),
    excluded: row.excluded.map((group) => ({
      ...group,
      missing: group.missing.map(nameOf),
    })),
  };
}

type RepairReport = Parameters<
  Parameters<DbConnection["db"]["ownStationRepairReport"]["onInsert"]>[0]
>[1];

export function repairResult(row: RepairReport) {
  const status =
    row.outcome === "complete"
      ? "Complete"
      : row.outcome === "stopped"
        ? "Stopped"
        : "Partial";
  const cost = creditsText(row.charged);
  return {
    status,
    endedMicros: row.endedMicros,
    text:
      `${row.repaired} of ${row.requested} repaired · ${cost} ` +
      (row.refunded
        ? `charged · ${creditsText(row.refunded)} returned`
        : "paid"),
  };
}
export function lastRepair(
  db: Pick<DbConnection["db"], "ownStationRepairReport">,
  shipId: string,
) {
  const row = db.ownStationRepairReport.shipId.find(shipId);
  if (row) return repairResult(row);
}

/** Only announce new results. Initial rows are available as history on the repair panel. */
export function watchRepairResults(
  db: DbConnection["db"],
  announce: (title: string, detail: string) => void,
) {
  const show = (row: RepairReport) => {
    const { status, text } = repairResult(row);
    announce(
      `${db.ownShips.id.find(row.shipId)?.name || "Repair"} · ${status}`,
      text,
    );
  };
  const inserted = (_: unknown, row: RepairReport) => show(row);
  const updated = (_: unknown, old: RepairReport, row: RepairReport) => {
    if (old.endedMicros !== row.endedMicros) show(row);
  };
  const reports = db.ownStationRepairReport;
  reports.onInsert(inserted);
  reports.onUpdate(updated);
  return () => {
    reports.removeOnInsert(inserted);
    reports.removeOnUpdate(updated);
  };
}

/** An absent offer alone says nothing about the condition of a ship. */
export function repairProgress(
  db: Pick<DbConnection["db"], "ownShipBuildQueue">,
  shipId: string,
) {
  const q = db.ownShipBuildQueue.shipId.find(shipId);
  const step = q && repairStep(q);
  if (!q || !step) return;
  const paused = q.status !== "active";
  return {
    paused,
    text: paused
      ? `Paused · ${q.statusReason || q.currentLabel}`
      : `Repair ${step}`,
  };
}

/** Always cap the order at the sum displayed, even if a new offer just arrived. */
export async function buyStationRepair(
  connection: DbConnection,
  shipId: string,
  credits: number,
): Promise<void> {
  const offer = stationRepairOffer(connection.db, shipId);
  if (!offer) throw Error("No repair quote. Check the berth and drone queue.");
  const buyer = activeCharacter(connection.db);
  gameAudio.prepare("buy");
  await connection.reducers.buyShipRepair({
    ...{ shipId, stationId: offer.stationId },
    mostCredits: credits,
    operationId: createOperationId(),
  });
  // The accepted order starts a queue. The repair crew already sounds its
  // own work and completion, so acknowledge only the purchase here.
  const current = connection.isActive && activeCharacter(connection.db);
  if (
    current &&
    current.connected &&
    current.id === buyer?.id &&
    // Aboard, or on foot beside it at the bench of the hangar.
    (current.shipId === shipId || current.shipId === offer.stationId)
  )
    gameAudio.play("buy", 0.6);
}

/** The own ship that a bench at this station can mend now, and what it is called. */
export function benchWork(
  db: Pick<DbConnection["db"], "ownStationRepairOffer" | "ownShips">,
  stationId: string,
): { shipId: string; name: string } | undefined {
  const row = [...db.ownStationRepairOffer.iter()].find(
    (r) => r.stationId === stationId,
  );
  return (
    row && {
      shipId: row.shipId,
      name: db.ownShips.id.find(row.shipId)?.name || "your ship",
    }
  );
}
export function openBenchRepair(
  connection: DbConnection,
  stationId: string,
  host: { close(): void; invalidate(): void },
) {
  const { db } = connection,
    orders = createOrders(connection, host);
  const ship = benchWork(db, stationId);
  const display = createRepairWindow(
    () => {
      return {
        ship: ship?.name ?? "Your ship",
        ...orders.state(),
        connected: connection.isActive,
        offer: ship && stationRepairOffer(db, ship.shipId),
        report: ship && lastRepair(db, ship.shipId),
        progress: ship && repairProgress(db, ship.shipId)?.text,
      };
    },
    {
      pay(credits) {
        const { shipId } = ship ?? {};
        if (shipId)
          void orders.send("", () =>
            buyStationRepair(connection, shipId, credits),
          );
      },
      close: host.close,
    },
  );
  const tables = [
    db.ownStationRepairOffer,
    db.ownStationRepairReport,
    db.ownShipBuildQueue,
    db.ownCharacterWallet,
  ];
  for (const t of tables) {
    t.onInsert(host.invalidate);
    t.onDelete(host.invalidate);
    t.onUpdate(host.invalidate);
  }
  return {
    display,
    dispose() {
      orders.dispose();
      for (const t of tables) {
        t.removeOnInsert(host.invalidate);
        t.removeOnDelete(host.invalidate);
        t.removeOnUpdate(host.invalidate);
      }
    },
  };
}
