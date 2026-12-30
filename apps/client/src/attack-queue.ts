/**
 * Client-side Ctrl-drag hit-testing and HUD view model for the ship computer
 * attack queue (#3182).
 *
 * The client never dispatches weapons directly or assumes target authorization:
 * it hit-tests genuinely visible contacts in the displayed camera view and sends
 * target/action intent to server reducers, which own validation, queueing, and
 * weapon assignment.
 */
import type { AttackQueueHudState } from "@sidereal/canvas-ui/attack-queue";
import { rangeLabel } from "@sidereal/canvas-ui/target-window";
import { gateLookOfPlan } from "@sidereal/content/jump-gates";
import type { DbConnection } from "@sidereal/net";
import {
  selectContactsInScreenBox,
  type ProjectedAttackCandidate,
  type ScreenBox,
} from "@sidereal/sim/attack-queue";
import { middleOf } from "./places";
import { attackers, type Observer } from "./space-targets";

export interface ProjectedTrackInput {
  readonly key: string;
  readonly x: number;
  readonly y: number;
}

export interface ProjectedScreenFrame {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

type Db = DbConnection["db"];

export interface AttackBoxCandidate {
  readonly targetId: string;
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly distanceM: number;
}

/**
 * Collect contacts that this client currently perceives as hostile/attackable in the
 * active system. The server revalidates every submitted target authoritatively.
 */
export function eligibleAttackCandidates(
  db: Db,
  observer: Observer,
  nowMs = Date.now(),
): AttackBoxCandidate[] {
  const out: AttackBoxCandidate[] = [];
  const activeAttackers = attackers(db, observer, nowMs);

  for (const row of db.visibleShipMotion.iter()) {
    if (row.shipId === observer.shipId || row.systemId !== observer.systemId) {
      continue;
    }
    const ownStation = db.visibleOwnStations?.shipId.find(row.shipId);
    if (ownStation?.mine) continue;
    if (db.ownPirateNotices?.shipId.find(row.shipId)?.stage === "beaten") {
      continue;
    }
    if (db.visibleShipTows?.shipId.find(row.shipId)) continue;

    const key = "space:ship:" + row.shipId;
    const isAttacker = activeAttackers.has(key);
    const scan = db.ownScannerContacts?.shipId.find(row.shipId);
    const isHostileScan =
      scan?.sourceId === observer.shipId && (scan.hostile || scan.atWar);
    const isDark = !!db.visibleShipsRunningDark?.shipId.find(row.shipId);

    if (!isAttacker && (isDark || !isHostileScan)) continue;

    out.push({
      targetId: row.shipId,
      key,
      x: row.x,
      y: row.y,
      distanceM: Math.hypot(row.x - observer.x, row.y - observer.y),
    });
  }

  const hostileFactions = new Set(
    [...(db.ownFactions?.iter() ?? [])]
      .filter((f) => f.hostile || f.yourWar || f.theirWar)
      .map((f) => f.id),
  );
  if (hostileFactions.size) {
    for (const st of db.visibleStations.iter()) {
      if (st.systemId !== observer.systemId || gateLookOfPlan(st.planId)) {
        continue;
      }
      if (!hostileFactions.has(st.factionId)) continue;
      const center = middleOf(st);
      out.push({
        targetId: "station:" + st.stationId,
        key: "space:station:" + st.stationId,
        x: center.x,
        y: center.y,
        distanceM: Math.hypot(center.x - observer.x, center.y - observer.y),
      });
    }
  }

  return out;
}

/**
 * Hit-test genuinely visible projected contacts against a canvas CSS-pixel selection
 * rectangle `{x, y, w, h}` using the displayed camera's `targetFrames` projection.
 */
export function hitTestAttackBox(
  box: ScreenBox,
  viewport: { readonly width: number; readonly height: number },
  candidates: readonly AttackBoxCandidate[],
  projectFrames: (
    tracks: readonly ProjectedTrackInput[],
  ) => readonly (ProjectedScreenFrame | "gone" | undefined)[] | undefined,
): string[] {
  if (!candidates.length) return [];
  const frames = projectFrames(
    candidates.map(({ key, x, y }) => ({ key, x, y })),
  );
  if (!frames) return [];

  const projected: ProjectedAttackCandidate[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const frame = frames[i];
    if (!frame || frame === "gone") continue;
    const c = candidates[i]!;
    projected.push({
      id: c.targetId,
      cx: frame.x * viewport.width,
      cy: frame.y * viewport.height,
      radiusPx: (frame.size * viewport.height) / 2,
      distanceM: c.distanceM,
    });
  }
  return selectContactsInScreenBox(box, viewport, projected);
}

export function attackTargetSpaceKey(targetId: string): string {
  return targetId.startsWith("station:")
    ? "space:" + targetId
    : "space:ship:" + targetId;
}

function describeQueuedTarget(
  db: Db,
  targetId: string,
  systemId: string,
  ownPos: { readonly x: number; readonly y: number } | undefined,
) {
  if (targetId.startsWith("station:")) {
    const stationId = targetId.slice("station:".length);
    const st = db.visibleStations.stationId.find(stationId);
    const pos = st && st.systemId === systemId ? middleOf(st) : undefined;
    return {
      id: targetId,
      name: st?.name ?? "Hostile station",
      distance:
        pos && ownPos
          ? rangeLabel(Math.hypot(pos.x - ownPos.x, pos.y - ownPos.y))
          : undefined,
    };
  }
  const desc = db.visibleShipDescriptions.shipId.find(targetId);
  const motion = db.visibleShipMotion.shipId.find(targetId);
  return {
    id: targetId,
    name: desc?.displayName || "Hostile contact",
    distance:
      motion && motion.systemId === systemId && ownPos
        ? rangeLabel(Math.hypot(motion.x - ownPos.x, motion.y - ownPos.y))
        : undefined,
  };
}

/**
 * Project the private `ownShipAttackQueue` table row into the compact HUD model.
 */
export function buildAttackQueueHud(
  db: Db,
  shipId: string,
  systemId: string,
  ownPos: { readonly x: number; readonly y: number } | undefined,
  localNote?: string,
): AttackQueueHudState | undefined {
  const row = db.ownShipAttackQueue?.shipId.find(shipId);
  const targetIds = row?.targetIds ?? [];
  const total = targetIds.length;
  const note = localNote || row?.lastNote || undefined;
  if (!total && !note) return undefined;

  const activeId = row?.activeTargetId || targetIds[0];
  const nextId = targetIds.find((id) => id !== activeId);
  return {
    active: activeId
      ? describeQueuedTarget(db, activeId, systemId, ownPos)
      : undefined,
    next: nextId
      ? describeQueuedTarget(db, nextId, systemId, ownPos)
      : undefined,
    remainingCount: Math.max(0, total - (activeId ? 1 : 0)),
    total,
    status: row?.status || (total ? "Tracking" : "Idle"),
    assignedCount: row?.assignedMounts.length ?? 0,
    note,
  };
}
