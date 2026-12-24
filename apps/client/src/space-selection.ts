import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import { tables, type DbConnection } from "@sidereal/net";
import { bodyDestinations } from "./shared-body-presentation";

type Motion = { x: number; y: number; vx: number; vy: number; heading: number };
type Body = Motion & {
  id: string;
  key: string;
  kind: string;
  appearance: string;
  radius: number;
};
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
export function contactPanel(
  placementId: string,
  source: Motion,
  target: Motion,
  name: string,
  category: string,
  intel?: Intel,
  iff?: Iff,
  radius?: number,
  payload?: string,
): ObjectDetailsState {
  const x = target.x - source.x,
    y = target.y - source.y;
  const c = Math.cos(source.heading),
    s = Math.sin(source.heading);
  const distance = Math.hypot(x, y);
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
  const heading = (angle: number) =>
    (((Math.round((-angle * 180) / Math.PI) % 360) + 360) % 360) + "°";
  add(
    "Range",
    distance >= 1000
      ? (distance / 1000).toFixed(2) + " km"
      : distance.toFixed(1) + " m",
  );
  add("Bearing", heading(Math.atan2(-x, y)));
  if (radius !== undefined)
    add("Diameter", (radius * 2).toLocaleString() + " m");
  if (placementId.startsWith("space:ship:")) {
    add("Faction", tier >= 1 && iff ? iff.faction : locked);
    add(
      "Disposition",
      tier >= 1 && iff
        ? iff.atWar
          ? "At war"
          : iff.hostile
            ? "Hostile"
            : "Neutral"
        : locked,
    );
    add("Condition", tier >= 2 && intel?.condition ? intel.condition : locked);
    if (tier >= 2 && intel && intel.shieldPercent >= 0)
      add("Shields", intel.shieldPercent + "%", intel.shieldPercent / 100);
    else add("Shields", locked);
  }
  if (payload) add("Warhead", tier >= 2 ? payload.toUpperCase() : locked);
  add(
    "Speed",
    tier >= 3 ? Math.hypot(target.vx, target.vy).toFixed(1) + " m/s" : locked,
  );
  add("Heading", tier >= 3 ? heading(target.heading) : locked);
  return {
    placementId,
    name,
    category,
    stats,
    position: { x: target.x, y: target.y },
    vitals: contactVitals(placementId, intel),
    relativePosition: { x: x * c + y * s, y: -x * s + y * c },
    summary: [
      "Bring the contact into scanner coverage.",
      "Medium scanner unlocks classification.",
      "Large scanner unlocks telemetry.",
      "Live scanner telemetry.",
    ][tier],
    status: ["Visual contact", "IFF", "Classified", "Telemetry"][tier],
    actions: [],
  };
}

export function spaceDetails(
  c: DbConnection,
  key: string,
  ship: Motion & { id: string },
  systemId: string,
  bodies: readonly Body[],
) {
  const { db } = c;
  const intel = targetIntel(c, key, ship.id, systemId);
  const id = key.slice(key.indexOf(":", 6) + 1);
  if (key.startsWith("space:ship:")) {
    const pose = db.visibleShipMotion.shipId.find(id);
    if (!pose || pose.systemId !== systemId || id === ship.id) return;
    const desc = db.visibleShipDescriptions.shipId.find(id);
    const iff = db.ownScannerContacts.shipId.find(id);
    const contact = iff?.sourceId === ship.id ? iff : undefined;
    return contactPanel(
      key,
      ship,
      pose,
      desc?.displayName || "Contact",
      contact?.platform ||
        desc?.publishedExteriorAssetId === "prefab:fed.s.sentinel"
        ? "Defense station"
        : db.visibleShipTows.shipId.find(id)
          ? "Ship · Waits for a tow home"
          : "Ship",
      intel,
      contact,
    );
  }
  if (key.startsWith("space:missile:")) {
    const m = db.visibleMissiles.id.find(id);
    if (!m || m.systemId !== systemId) return;
    return contactPanel(
      key,
      ship,
      { ...m, heading: Math.atan2(-m.vx, m.vy) },
      "Missile",
      intel && intel.tier >= 2 ? m.variant : "Ordnance",
      intel,
      undefined,
      undefined,
      m.payload,
    );
  }
  const body = bodies.find((b) => b.id === id);
  if (body)
    return contactPanel(
      key,
      ship,
      body,
      bodyDestinations([body])[0]?.name ?? body.key,
      body.kind,
      intel,
      undefined,
      body.radius,
    );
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
