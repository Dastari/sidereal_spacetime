import type { DbConnection } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import {
  CHARACTER_HIT_RADIUS_M,
  SHIELD_OFFSET_M,
} from "@sidereal/sim/combat-damage";
import { rotate } from "@sidereal/sim/eva";

/** A scanner identification without a current visible position is not an opponent. */
export function musicContacts(
  db: DbConnection["db"],
  shipId: string,
  systemId: string,
) {
  const notices = new Map(
    [...db.ownPirateNotices.iter()].map((n) => [n.shipId, n.stage]),
  );
  return [...db.visibleShipMotion.iter()].flatMap((m) => {
    if (
      m.systemId !== systemId ||
      m.shipId === shipId ||
      notices.get(m.shipId) === "beaten"
    )
      return [];
    const iff = db.ownScannerContacts.shipId.find(m.shipId);
    const intel = db.ownTargetIntel.key.find("space:ship:" + m.shipId);
    if (
      intel?.sourceId === shipId &&
      intel.systemId === systemId &&
      intel.condition === "Disabled"
    )
      return [];
    return [
      {
        id: m.shipId,
        x: m.x,
        y: m.y,
        heading: m.heading,
        hostile:
          notices.get(m.shipId) === "attack" ||
          (iff?.sourceId === shipId && (iff.hostile || iff.atWar)),
      },
    ];
  });
}

export type Battle = {
  ships?: ReturnType<typeof musicContacts>;
  radius?: number;
  incoming?: boolean;
  damage?: number;
  struck?: bigint;
  pursued?: bigint;
};
type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Only rays directed at the listener count. A shot stopped short by cover doesn't. */
function aimed(from: Point, to: Point, at: Point, radius: number) {
  const x = to.x - from.x,
    y = to.y - from.y;
  const length = x * x + y * y;
  if (!length) return false;
  const t = Math.min(1, ((at.x - from.x) * x + (at.y - from.y) * y) / length);
  return (
    t > 0 && Math.hypot(from.x + x * t - at.x, from.y + y * t - at.y) <= radius
  );
}

/** An identified opponent lets the combat layer release as soon as it leaves.
 * An anonymous weapon hit can only start the normal short timeout. */
export function exchange(
  s: SceneState,
  prev: SceneState,
  info: Battle,
  old: Battle,
  now: number,
) {
  if (s.dead || s.practice || s.jump) return;
  const timely = (at: bigint) => Math.abs(Number(at) / 1000 - now) < 1500;
  const radius = info.radius ?? 0;
  let visible: Battle["ships"];
  const contacts = () => (visible ??= info.ships ?? []);
  if (s.mountShipId && !s.eva && !s.stationWays) {
    for (const e of s.mountEvents ?? []) {
      if (
        !timely(e.activatedMicros) ||
        prev.mountEvents?.some(
          (p) => p.key === e.key && p.sequence === e.sequence,
        )
      )
        continue;
      const ships = contacts();
      if (e.shipId === s.mountShipId) {
        const mount = s.pilotMounts?.find((m) => m.mount === e.mountId);
        const [x, y] = rotate([mount?.x ?? 0, mount?.y ?? 0], s.heading);
        const from = { x: s.x + x, y: s.y + y };
        const reach = mount?.rangeM || e.distanceM || 0;
        const opponent = ships.find(
          (t) => t.hostile && distance(from, t) <= reach,
        );
        if (opponent) return opponent.id;
        // A hit alone can also mean a rock. A simultaneous shield hit identifies a victim.
        const victim =
          e.hit &&
          ships.find((t) =>
            s.shieldImpacts?.some(
              (h) =>
                h.shipId === t.id && h.activatedMicros === e.activatedMicros,
            ),
          );
        if (victim) return victim.id;
        if (e.hit && info.damage && ships.length)
          return ships.length === 1 ? ships[0]!.id : "";
      } else {
        const source = ships.find((t) => t.id === e.shipId);
        if (!source || e.localHeading === undefined || !e.distanceM) continue;
        const angle = source.heading + e.localHeading;
        if (
          aimed(
            source,
            {
              x: source.x - Math.sin(angle) * e.distanceM,
              y: source.y + Math.cos(angle) * e.distanceM,
            },
            s,
            radius + SHIELD_OFFSET_M,
          )
        )
          return source.id;
      }
    }
    if (
      (info.incoming && !old.incoming) ||
      (info.pursued &&
        info.pursued !== old.pursued &&
        Number(info.pursued) / 1000 > now)
    )
      return "";
    for (const e of s.ordnanceImpacts ?? []) {
      if (
        !e.hit ||
        !timely(e.impactMicros) ||
        prev.ordnanceImpacts?.some((p) => p.id === e.id) ||
        e.payload === "intercept"
      )
        continue;
      const ships = contacts();
      if (e.shipId !== s.mountShipId && distance(e, s) <= e.radiusM + radius)
        return ships.find((t) => t.id === e.shipId)?.id ?? "";
      if (e.shipId === s.mountShipId) {
        const target = ships.find((t) => distance(t, e) <= e.radiusM);
        if (target) return target.id;
      }
    }
    // Lightning, field effects and shield transfers can also flash the shield.
    if (
      s.shieldImpacts?.some(
        (e) =>
          e.shipId === s.mountShipId &&
          timely(e.activatedMicros) &&
          ["kinetic", "explosive", "thermal", "plasma", "pdc", "flak"].includes(
            e.kind,
          ) &&
          !prev.shieldImpacts?.some(
            (p) => p.key === e.key && p.sequence === e.sequence,
          ),
      )
    )
      return "";
  }
  if (!s.interior && !s.eva) return;
  const body = { x: s.localX, y: s.localY };
  const toward = (
    x: number,
    y: number,
    points: readonly (readonly [number, number, ...unknown[]])[],
  ) =>
    points.some(([a, b]) =>
      aimed({ x, y }, { x: a, y: b }, body, CHARACTER_HIT_RADIUS_M + 0.01),
    );
  const combat = s.combat,
    shot = combat?.impact;
  if (
    shot &&
    (shot.shotSequence !== prev.combat?.impact?.shotSequence ||
      combat.itemId !== prev.combat?.itemId) &&
    shot.shotSequence === combat.shotSequence
  ) {
    if (shot.kind === "drone")
      return s.drones?.find((d) => d.health > 0 && distance(d, shot) < 1)?.id;
    if (shot.kind === "character")
      return (
        s.crewmates?.find(
          (c) =>
            !c.dead && Math.hypot(c.localX - shot.x, c.localY - shot.y) < 1,
        )?.id ?? ""
      );
    if (shot.kind === "ship" && s.eva) return "";
    if (shot.kind === "none") {
      const enemy = s.drones?.find(
        (d) =>
          d.health > 0 &&
          (d.intent === "lock" || d.intent === "fire" || d.intent === "aim") &&
          distance(body, d) <= combat.range,
      );
      if (enemy) return enemy.id;
    }
  }
  for (const a of s.combatActions ?? []) {
    if (a.characterId === s.selfCharacterId || !a.shotSequence) continue;
    const last = prev.combatActions?.find(
      (p) => p.characterId === a.characterId,
    );
    if (
      a.shotMicros
        ? !timely(a.shotMicros) || last?.shotMicros === a.shotMicros
        : !last || last.shotSequence === a.shotSequence
    )
      continue;
    if (toward(a.originX, a.originY, a.points)) return a.characterId;
  }
  for (const d of s.drones ?? []) {
    if (
      d.health > 0 &&
      d.shotSequence &&
      prev.drones?.some(
        (p) => p.id === d.id && p.shotSequence !== d.shotSequence,
      ) &&
      toward(d.x, d.y, JSON.parse(d.raysJson))
    )
      return d.id;
  }
  if (info.struck && info.struck !== old.struck && timely(info.struck))
    return "";
}

export function stillHere(id: string, s: SceneState, info: Battle) {
  return (
    !s.dead &&
    !s.jump &&
    !!(
      s.drones?.some((d) => d.id === id && d.health > 0) ||
      s.crewmates?.some((c) => c.id === id && !c.dead) ||
      info.ships?.some((t) => t.id === id)
    )
  );
}
