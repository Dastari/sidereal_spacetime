import type { DbConnection } from "@sidereal/net";
import { cargoFailure } from "./scoped-cargo";

type Helm = { c: DbConnection; shipId: string };

/** A local marquee preview and a mirror of the private computer readout.
 * No timers or equipment state here may issue another order. */
export function createPickupQueue(changed: () => void) {
  let preview = new Set<string>(),
    remaining = new Set<string>(),
    message = "",
    status = "",
    generation = 0;
  const clear = () => {
    generation++;
    preview.clear();
    remaining.clear();
    message = status = "";
    changed();
  };
  function listen({ c, shipId }: Helm) {
    const table = c.db.ownShipPickupQueue;
    const update = () => {
      const row = table.shipId.find(shipId);
      if (!row) {
        remaining.clear();
        status = "";
        changed();
        return;
      }
      remaining = new Set(row.remaining.map((id) => "salvage:" + id));
      if (remaining.size) preview.clear();
      status = [
        row.status,
        row.total &&
          (remaining.size || row.status === "Queue ended") &&
          row.total - remaining.size + "/" + row.total,
        row.skipped && row.skipped + " skipped",
        row.reason,
      ]
        .filter(Boolean)
        .join(" · ");
      changed();
    };
    table.onInsert(update);
    table.onDelete(update);
    table.onUpdate(update);
    update();
    return () => {
      table.removeOnInsert(update);
      table.removeOnDelete(update);
      table.removeOnUpdate(update);
      clear();
    };
  }
  function request(result: Promise<unknown>, success = "") {
    const token = ++generation;
    const show = (s: string) => {
      if (token !== generation) return;
      message = s;
      changed();
    };
    show("Sending order…");
    void result.then(
      () => show(success),
      (e: unknown) => show(cargoFailure(e)),
    );
  }
  return {
    listen,
    clear,
    select(keys: readonly string[]) {
      preview = new Set(keys);
      message = preview.size ? "" : "No pickups or rocks in box";
      changed();
    },
    start(
      { c, shipId }: Helm,
      method: "tractor" | "drone",
      keys: readonly string[],
    ) {
      const salvageIds = [
        ...new Set(
          keys
            .filter((k) => k.startsWith("salvage:"))
            .map((k) => k.slice("salvage:".length)),
        ),
      ];
      const rocks = keys.some((k) => k.startsWith("asteroid:"));
      preview.clear();
      if (!salvageIds.length) {
        message = rocks
          ? "Mine rocks first"
          : "Point at a pickup or drag a box";
        changed();
        return;
      }
      request(
        c.reducers.orderShipPickups({
          shipId,
          salvageIds,
          drone: method === "drone",
        }),
      );
    },
    cancel(ctx?: Helm) {
      if (!ctx || !remaining.size) return clear();
      request(
        ctx.c.reducers.cancelShipPickups({ shipId: ctx.shipId }),
        "Stopped · current pickup may finish",
      );
    },
    get selected(): ReadonlySet<string> {
      return remaining.size ? remaining : preview;
    },
    get running() {
      return !!remaining.size;
    },
    get message() {
      return message || status;
    },
  };
}
