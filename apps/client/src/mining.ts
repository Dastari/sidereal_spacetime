import type { ContextNotice } from "@sidereal/canvas-ui";
import { HOLD_REFUSAL } from "@sidereal/sim/salvage";
import { parseSalvageReceiptEnvelope } from "@sidereal/sim/salvage-receipt";
import { gradeMark } from "@sidereal/content/material-stock";
/**
 * Client-side helpers for asteroid mining tooltips and cargo-full notices (#1180, #1045).
 * No modal windows: uses the existing canvas tooltip offers and HUD context notice line.
 */
import type { DbConnection } from "@sidereal/net";
import type { EvaTetherSceneState } from "@sidereal/render";
import { shipToWorld, worldToShip, type ShipPose } from "@sidereal/sim/eva";
import { MINING_LIMITS, type MiningLaserMount } from "@sidereal/sim/mining";
import { reachToRock } from "@sidereal/sim/rock-bands";
import { CARVING } from "@sidereal/sim/rock-carving";
import { boxAt, type TipObject } from "./object-tip";

export interface FieldRockRow {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly radius: number;
}

export interface RockVeinRow {
  readonly rockId: string;
  readonly primaryMaterialId: string;
  readonly veinAppearance: string;
  readonly remainingUnits: number;
  readonly totalUnits: number;
  readonly hasFind: boolean;
  readonly findKind: string;
  readonly findClaimed: boolean;
  /** False: only its first ore is known, not how much there is. */
  readonly known?: boolean;
  readonly selectedUnits?: number;
}
/** There is ore in it, or somebody who only looks at it would think so. */
export const showsOre = (vein: RockVeinRow) =>
  vein.remainingUnits > 0 ||
  (vein.known === false && vein.veinAppearance !== "none");

export interface MiningBeamRow {
  readonly mountKey: string;
  readonly shipId: string;
  readonly mountId: string;
  readonly rockId: string;
  readonly materialId: string;
  readonly rockX?: number;
  readonly rockY?: number;
}

function materialLabel(id: string): string {
  const text = id.replaceAll("-", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A rock that is carved, not broken: a massive one, or a large part of one. */
export const isCarvedRock = (
  { id, radius }: Pick<FieldRockRow, "id" | "radius">,
  shapes: readonly { rockId: string; minerals?: string }[],
) =>
  radius > CARVING.pieceRadiusM &&
  shapes.some(({ rockId, minerals }) => rockId === id && !!minerals);

/** What is left in a rock and what lies hidden in it: "Iron Ore (30/50) · wreck". */
export function rockContents(
  rock: Pick<FieldRockRow, "id" | "radius">,
  vein: RockVeinRow | undefined,
  shapes: readonly { rockId: string; minerals?: string }[],
): string {
  if (!vein) return "";
  const parts: string[] = [];
  if (showsOre(vein)) {
    // Of a massive rock every ore is named that was cut free.
    const kinds = (
      (isCarvedRock(rock, shapes) &&
        shapes.find((s) => s.rockId === rock.id)?.minerals) ||
      ""
    )
      .split(",")
      .filter((kind) => kind && kind !== "none");
    const ores = kinds.length > 1 ? kinds : [vein.primaryMaterialId];
    parts.push(
      `${ores.map((id) => materialLabel(id) + (vein.known === false ? "" : gradeMark(id, vein.selectedUnits === vein.remainingUnits && vein.selectedUnits && id === vein.primaryMaterialId ? 2 : 1))).join(", ")} (${
        vein.known === false
          ? "amount not scanned"
          : vein.remainingUnits === vein.totalUnits
            ? `${vein.totalUnits.toLocaleString("en-US")} kg`
            : `${vein.remainingUnits.toLocaleString("en-US")} of ${vein.totalUnits.toLocaleString("en-US")} kg`
      })`,
    );
    if (vein.known && vein.selectedUnits)
      parts.push("G2 " + vein.selectedUnits + " kg");
  }
  if (vein.hasFind && !vein.findClaimed)
    parts.push(vein.findKind.replace("-", " "));
  return parts.join(" · ");
}

/** Tooltip offers for nearby asteroid rocks with visible veins or unclaimed finds. */
export function shipMiningTips(input: {
  ship: ShipPose & { id: string };
  lasers: readonly MiningLaserMount[];
  rocks: readonly FieldRockRow[];
  veins: readonly RockVeinRow[];
  beams: readonly MiningBeamRow[];
  shapes?: readonly { rockId: string; minerals?: string }[];
}): TipObject[] {
  const { ship, lasers, rocks, veins, beams, shapes = [] } = input;
  const veinByRock = new Map(veins.map((v) => [v.rockId, v]));
  const ownBeams = beams.filter((b) => b.shipId === ship.id);
  const out: TipObject[] = [];

  for (const rock of rocks) {
    const vein = veinByRock.get(rock.id);
    if (!vein) continue;
    const hasOre = showsOre(vein);
    const hasUnclaimedFind = vein.hasFind && !vein.findClaimed;
    const carved = isCarvedRock(rock, shapes);
    if (!hasOre && !hasUnclaimedFind && !carved) continue;

    const offers: TipObject["offers"][number][] = [];
    const activeBeam = ownBeams.find((b) => b.rockId === rock.id);

    if (lasers.length && (hasOre || activeBeam || carved)) {
      const from = lasers.map((l) => {
        const [lx, ly] = shipToWorld(ship, l.at);
        return {
          distanceM: Math.max(0, reachToRock({ x: lx, y: ly }, rock)),
          reachM: l.rangeM,
        };
      });
      const best = from.find((p) => p.distanceM <= p.reachM) ?? from[0]!;
      if (carved)
        offers.push({
          id: "carve",
          verb: "salvage",
          label: "Carve toward here",
          distanceM: best.distanceM,
          reachM: best.reachM,
          run: { kind: "carve", rockId: rock.id },
        });
      if (activeBeam) {
        offers.push({
          id: "mine-stop",
          verb: "salvage",
          label: carved ? "Stop carving" : "Stop mining",
          distanceM: best.distanceM,
          reachM: best.reachM,
          // All of them, as one press started all.
          run: { kind: "mine-stop" },
        });
      } else if (!carved) {
        offers.push({
          id: "mine-start",
          verb: "salvage",
          label: `Mine ${materialLabel(vein.primaryMaterialId)}${vein.known === false ? "" : gradeMark(vein.primaryMaterialId, vein.selectedUnits === vein.remainingUnits && vein.selectedUnits ? 2 : 1)}`,
          distanceM: best.distanceM,
          reachM: best.reachM,
          run: { kind: "mine-start", rockId: rock.id },
        });
      }
    }

    if (hasUnclaimedFind) {
      const dist = Math.max(
        0,
        Math.hypot(rock.x - ship.x, rock.y - ship.y) - rock.radius,
      );
      const findLabel =
        vein.findKind === "loot-crate"
          ? "Search loot crate"
          : vein.findKind === "wreck"
            ? "Search wreck"
            : "Search scrap";
      offers.push({
        id: "mine-find",
        verb: "salvage",
        label: findLabel,
        distanceM: dist,
        reachM: MINING_LIMITS.revealFindRangeM,
        run: { kind: "mine-find", rockId: rock.id },
      });
    }

    if (!offers.length) continue;
    out.push({
      id: `asteroid:${rock.id}`,
      name: carved ? "Massive asteroid" : "Asteroid",
      note: rockContents(rock, vein, shapes),
      box: boxAt(
        ...worldToShip(ship, [rock.x, rock.y]),
        rock.radius,
        rock.height,
        rock.height + 2,
      ),
      quiet: true,
      farOff: true,
      offers,
    });
  }
  return out;
}

/** Active mining laser beams rendered as continuous glowing beams from mount to rock surface. */
export function miningBeamsForScene(input: {
  ownShip?: ShipPose & { id: string };
  ownLasers: readonly MiningLaserMount[];
  beams: readonly MiningBeamRow[];
  ships: readonly (ShipPose & { shipId: string })[];
}): EvaTetherSceneState[] {
  const { ownShip, ownLasers, beams, ships } = input;
  const laserByMount = new Map(ownLasers.map((l) => [l.mountId, l]));
  const shipById = new Map(ships.map((s) => [s.shipId, s]));
  const out: EvaTetherSceneState[] = [];
  for (const beam of beams) {
    if (beam.rockX === undefined || beam.rockY === undefined) continue;
    let fromX: number;
    let fromY: number;
    if (ownShip && beam.shipId === ownShip.id) {
      const mount = laserByMount.get(beam.mountId);
      const [wx, wy] = mount
        ? shipToWorld(ownShip, mount.at)
        : [ownShip.x, ownShip.y];
      fromX = wx;
      fromY = wy;
    } else {
      const other = shipById.get(beam.shipId);
      if (!other) continue;
      fromX = other.x;
      fromY = other.y;
    }
    out.push({
      sourceCharacterId: `mining-beam:${beam.mountKey}`,
      targetKind: "salvage",
      targetId: beam.rockId,
      mode: "tow",
      maxLengthM: 400,
      width: 18,
      fromWorld: { x: fromX, y: fromY },
      toWorld: { x: beam.rockX, y: beam.rockY },
    });
  }
  return out;
}

/** What to do about a notice, by a word in it. */
const NOTICE_HELP: readonly (readonly [word: string, help: string])[] = [
  [HOLD_REFUSAL.space, "Clear space on the cargo grid for floating ore."],
  [HOLD_REFUSAL.weight, "Make room by unloading heavy goods."],
  [HOLD_REFUSAL.ammo, "Cargo manager → Place a container on the cargo grid."],
  [HOLD_REFUSAL.missing, "Place a dry crate on the cargo grid."],
  ["charged crystals", "Free one square in a container on the cargo grid."],
  ["take up a charge", "4 kg a minute, for as long as the ship stays here."],
];
const RECEIPT_SEEN_MAX = 16;
const receiptSeenAtMs = new Map<string, number>();

function receiptDisplayActive(
  shipId: string,
  receiptId: string,
  lifetimeMs: number,
  nowMs: number,
): boolean {
  const key = `${shipId}:${receiptId}`;
  let first = receiptSeenAtMs.get(key);
  if (first === undefined) {
    first = nowMs;
    receiptSeenAtMs.set(key, first);
    if (receiptSeenAtMs.size > RECEIPT_SEEN_MAX) {
      const oldest = receiptSeenAtMs.keys().next().value;
      if (oldest !== undefined) receiptSeenAtMs.delete(oldest);
    }
  }
  return nowMs - first < lifetimeMs;
}

/** Active server mining/salvage notice for the player's ship. */
export function activeMiningNotice(
  db: DbConnection["db"] | null | undefined,
  shipId: string | undefined,
  nowMs = Date.now(),
): ContextNotice | undefined {
  if (!db?.ownShipMiningNotice || !shipId) return undefined;
  const row = [...db.ownShipMiningNotice.iter()].find(
    (n) => n.shipId === shipId,
  );
  if (!row || !row.message) return undefined;
  const receipt = parseSalvageReceiptEnvelope(row.message);
  if (receipt && receipt.shipId === shipId) {
    const latest = receipt.entries[receipt.entries.length - 1];
    if (!latest) return undefined;
    // If multiple drones/beams completed on the exact same tick, show all their
    // concise summaries together so none are visually skipped.
    const sameTick = receipt.entries.filter(
      (entry) => entry.atMicros === latest.atMicros,
    );
    const lines =
      sameTick.length > 1
        ? sameTick.map((entry) => entry.detail)
        : [latest.detail];
    const allGood = sameTick.every((entry) => entry.outcome === "success");
    const seconds = allGood ? 6 : 8;
    // Release the notice slot once the client display lifetime elapses so
    // lower-priority notices (e.g. door/tractor cycling) can surface cleanly
    // before the 15 s server ring-buffer row expires.
    if (!receiptDisplayActive(shipId, latest.id, seconds * 1000, nowMs))
      return undefined;
    return {
      id: "salvage-receipt:" + latest.id,
      event: true,
      title:
        sameTick.length > 1 && allGood
          ? `${sameTick.length} salvage loads stored`
          : latest.title,
      lines,
      short: lines[0],
      icon: "cargo",
      tone: allGood ? "good" : "warning",
      seconds,
      knownS: 0,
    };
  }
  const match = NOTICE_HELP.find(([word]) => row.message.includes(word));
  // It stays full for a long time. Said once, and not again for as long as nothing changes.
  return {
    ...{
      title: row.message,
      lines: match ? [match[1]] : [],
      icon: "cargo",
      tone: "warning",
    },
    ...{ seconds: 10, knownS: 180 },
  };
}
