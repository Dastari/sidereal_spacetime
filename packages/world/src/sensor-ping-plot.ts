import type { Infer, InferSchema, ViewCtx } from "spacetimedb/server";
import { SPACE_DISCOVERY_RADIUS_METERS as EYES } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import type { scannerPlotProjection } from "./faction-relations-tables";
import type { ShipMotionRow } from "./ship-motion";
import type { shipSensorPing, shipSensorReturns } from "./sensor-ping-tables";
import { sightPastGiants } from "./giant-asteroids";

type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Pulse = Infer<typeof shipSensorPing.rowType>;
type Hit = Infer<typeof shipSensorReturns.rowType>["hits"][number];
export const micros = (s: number) => BigInt(Math.round(s * 1e6));
export const arrival = (p: Pulse, h: Hit) =>
  p.startMicros + micros(h.distance / p.speedMs);
type Echo = Infer<typeof scannerPlotProjection>["echoes"][number];
/** Reuse scanner marks so a stronger passive fix wins. No action can use
 * these ids. Beyond visual range even the emission is just a rough bearing. */
export function addPingEchoes(
  ctx: Read,
  source: ShipMotionRow,
  mark: ((key: string) => string) | undefined,
  echoes: Echo[],
) {
  const { db } = ctx;
  if (!mark || !db.shipSensorPing?.count()) return echoes;
  const known = new Map(echoes.map((e) => [e.contactId, e]));
  const past = sightPastGiants(db, source.systemId, () => source, true);
  const add = (
    key: string,
    channel: string,
    x: number,
    y: number,
    pingedUntilMs?: number,
  ) => {
    const contactId = mark(key);
    const previous = known.get(contactId);
    if (previous) {
      if (pingedUntilMs) previous.pingedUntilMs = pingedUntilMs;
      return;
    }
    const echo = {
      contactId,
      channel,
      x,
      y,
      station: false,
      faction: "Unknown",
      hostile: false,
      atWar: false,
      platform: false,
      pingedUntilMs,
    };
    known.set(contactId, echo);
    echoes.push(echo);
  };
  for (const p of db.shipSensorPing.by_system.filter(source.systemId)) {
    if (!p.active || (past && !past(p))) continue;
    if (p.shipId === source.shipId) {
      const w = db.shipSensorWindow.shipId.find(p.shipId);
      if (w && w.first < w.end) {
        const hits = db.shipSensorReturns.shipId.find(p.shipId)?.hits ?? [];
        for (const h of hits.slice(w.first, w.end))
          add(
            h.key,
            h.channel,
            h.x,
            h.y,
            Number(arrival(p, h) + micros(p.holdSeconds)) / 1000,
          );
      }
    } else {
      const distance = Math.hypot(source.x - p.x, source.y - p.y);
      if (distance > EYES && distance <= p.loudRangeM)
        add(
          p.shipId,
          "EM",
          Math.round(p.x / 100) * 100 || 0,
          Math.round(p.y / 100) * 100 || 0,
        );
    }
  }
  return echoes;
}
