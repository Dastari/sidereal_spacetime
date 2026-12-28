import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import { tables, type DbConnection } from "@sidereal/net";

type Intel = {
  tier: number;
  condition: string;
  shieldPercent: number;
  hullPercent?: number;
};
/** Bars over a ship. Classification (tier 2) is the first level with values. */
export function contactVitals(key: string, intel?: Intel) {
  if (!intel || intel.tier < 2 || !key.startsWith("space:ship:")) return;
  return { shield: intel.shieldPercent, hull: intel.hullPercent };
}
/** The passive scan of a contact from this ship, never one left over from
 * another ship or system. */
export function targetIntel(
  { db }: DbConnection,
  key: string,
  shipId: string,
  systemId: string,
) {
  const row = db.ownTargetIntel.key.find(key);
  return row?.sourceId === shipId && row.systemId === systemId
    ? row
    : undefined;
}
type Iff = { hostile: boolean; atWar: boolean; faction: string };
/** What the scanner of this ship has found out about a ship or a missile. */
export function contactPanel(
  key: string,
  intel?: Intel,
  iff?: Iff,
  /** Size and make, which only a medium scanner tells. */
  type?: string,
  payload?: string,
): Pick<ObjectDetailsState, "stats" | "summary" | "status"> {
  const tier = intel?.tier ?? 0;
  const locked = "Scan required";
  const stats: ObjectDetailsState["stats"][number][] = [];
  const add = (label: string, value: string, meter?: number) =>
    stats.push({
      label,
      value,
      meter,
      ...(value === locked ? { unknown: true } : {}),
    });
  if (key.startsWith("space:ship:")) {
    if (tier >= 2 && intel && intel.shieldPercent >= 0)
      add("Shields", intel.shieldPercent + "%", intel.shieldPercent / 100);
    else add("Shields", locked);
    if (tier >= 2 && intel?.hullPercent !== undefined && intel.hullPercent >= 0)
      add("Hull", intel.hullPercent + "%", intel.hullPercent / 100);
    else if (tier < 2) add("Hull", locked);
    add("Faction", tier >= 1 && iff ? iff.faction : locked);
    if (type) add("Class", tier >= 2 ? type : locked);
    add("Condition", tier >= 2 && intel?.condition ? intel.condition : locked);
  }
  if (payload) add("Warhead", tier >= 2 ? payload.toUpperCase() : locked);
  if (tier < 3) add("Speed", locked);
  return {
    stats,
    summary: [
      "Bring the contact into scanner coverage.",
      "Medium scanner unlocks classification.",
      "Large scanner unlocks telemetry.",
      "Live scanner telemetry.",
    ][tier],
    status: ["Visual contact", "IFF", "Classified", "Telemetry"][tier],
  };
}

export function observeIntel(c: DbConnection, refresh: () => void) {
  const table = c.db.ownTargetIntel;
  let closed = false;
  table.onInsert(refresh);
  table.onUpdate(refresh);
  table.onDelete(refresh);
  const sub = c
    .subscriptionBuilder()
    .onApplied(() => {
      if (closed) sub.unsubscribe();
      else refresh();
    })
    .subscribe([tables.ownTargetIntel]);
  return () => {
    closed = true;
    table.removeOnInsert(refresh);
    table.removeOnUpdate(refresh);
    table.removeOnDelete(refresh);
    if (sub.isActive()) sub.unsubscribe();
  };
}
