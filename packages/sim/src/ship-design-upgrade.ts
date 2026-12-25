/**
 * Plan and replay a player's Ship Hall changes onto a newer revision of the same prefab design (#1065).
 * Pure simulation rules so both the Ship Hall window and server upgrade/rebuild paths agree on
 * what is new in the design, what merges cleanly, and what conflicts before anything changes.
 */
import { G } from "@sidereal/content/construction-grammar";
import { CABIN_FURNITURE } from "@sidereal/content/cabin-furniture";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import {
  prefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { newBuildProblem } from "./ship-build-check";
import { fighterModuleWords } from "./fighter-modules";
import { lookChanges, lookLabel, shipLookOf } from "./ship-look";
import { orderCommands } from "./ship-order";
import { UNDER_FLOOR } from "./vessel-lines";
import { wallWords } from "./vessel-walls";
import {
  editVessel,
  PLAYER_PROFILE,
  vesselPieces,
  type VesselCommand,
} from "./vessel-edit";

export interface DesignUpgradeConflict {
  readonly command: VesselCommand;
  readonly label: string;
  readonly reason: string;
}

/** Compact summary sent by `shipsAtCounter` to the Ship Hall window. */
export interface ShipDesignUpdate {
  readonly fromRevision: number;
  readonly toRevision: number;
  readonly whatsNew: readonly string[];
  readonly canApply: boolean;
  readonly conflicts: readonly {
    readonly label: string;
    readonly reason: string;
  }[];
  readonly buildProblem?: string;
}

export interface DesignUpgradePlan extends ShipDesignUpdate {
  readonly prefabId: string;
  /** Player commands that applied cleanly onto `latest`. */
  readonly applied: readonly VesselCommand[];
  /** Resulting merged design (valid when `canApply` is true). */
  readonly merged: ShipPrefabDocumentV1;
}

const furnitureName = new Map<string, string>(
  CABIN_FURNITURE.map((f) => [f.id, f.name]),
);

function pieceLabel(what: string, catalog: PrefabComponentCatalog): string {
  return catalog.get(what)?.label ?? furnitureName.get(what) ?? what;
}

function describeCommand(
  cmd: VesselCommand,
  current: ShipPrefabDocumentV1,
  latest: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string {
  const findName = (id: string) =>
    vesselPieces(current, catalog).find((p) => p.id === id)?.name ??
    vesselPieces(latest, catalog).find((p) => p.id === id)?.name ??
    id;
  switch (cmd.do) {
    case "place":
      return `Add ${pieceLabel(cmd.what, catalog)}`;
    case "replace":
      return `Replace ${findName(cmd.id)} with ${pieceLabel(cmd.what, catalog)}`;
    case "move":
      return `Move ${findName(cmd.id)}`;
    case "remove":
      return `Remove ${findName(cmd.id)}`;
    case "restore":
      return `Restore ${cmd.piece.id}`;
    case "hull-add":
      return cmd.shape && cmd.shape !== "square"
        ? `Add ${G.shapeTiles[cmd.shape].label} hull tile`
        : "Add hull tile";
    case "hull-remove":
      return "Remove hull tile";
    case "look":
      return lookLabel(lookChanges(shipLookOf(current), cmd.look));
    case "module":
      return fighterModuleWords(cmd);
    case "under-floor":
      return UNDER_FLOOR;
    case "room-stamp":
      return `Add ${shipRoomStamp(cmd.stamp)?.name ?? "room"}`;
    case "room-move":
      return `Move ${current.rooms.find((r) => r.id === cmd.id)?.label ?? latest.rooms.find((r) => r.id === cmd.id)?.label ?? "room"}`;
    case "room-remove":
      return `Remove ${current.rooms.find((r) => r.id === cmd.id)?.label ?? latest.rooms.find((r) => r.id === cmd.id)?.label ?? "room"}`;
    case "room-restore":
      return `Restore ${cmd.room.label}`;
    case "wall":
    case "room-part":
    case "walls-restore":
      return wallWords(cmd);
  }
  return "Change piece";
}

/** Concise plain-English summary of what changed between the old and new design revisions. */
export function describeDesignChanges(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): string[] {
  const notes: string[] = [];
  const beforeRooms = new Map(before.rooms.map((r) => [r.id, r]));
  const afterRooms = new Map(after.rooms.map((r) => [r.id, r]));
  const addedRooms = after.rooms.filter((r) => !beforeRooms.has(r.id));
  const removedRooms = before.rooms.filter((r) => !afterRooms.has(r.id));
  const resizedRooms = after.rooms.filter((r) => {
    const prev = beforeRooms.get(r.id);
    return prev && prev.rect.join(",") !== r.rect.join(",");
  });
  if (addedRooms.length)
    notes.push(`New rooms: ${addedRooms.map((r) => r.label).join(", ")}`);
  if (removedRooms.length)
    notes.push(`Removed rooms: ${removedRooms.map((r) => r.label).join(", ")}`);
  if (resizedRooms.length)
    notes.push(`Updated rooms: ${resizedRooms.map((r) => r.label).join(", ")}`);

  const beforeStats = prefabStats(before, catalog);
  const afterStats = prefabStats(after, catalog);
  if (afterStats.powerGenerationW !== beforeStats.powerGenerationW) {
    const delta = Math.round(
      (afterStats.powerGenerationW - beforeStats.powerGenerationW) / 1000,
    );
    notes.push(`Power ${delta > 0 ? `+${delta}` : delta} kW`);
  }
  if (afterStats.heatDissipationW !== beforeStats.heatDissipationW) {
    const delta = Math.round(
      (afterStats.heatDissipationW - beforeStats.heatDissipationW) / 1000,
    );
    notes.push(`Cooling ${delta > 0 ? `+${delta}` : delta} kW`);
  }
  if (afterStats.cargoCells !== beforeStats.cargoCells) {
    const delta = afterStats.cargoCells - beforeStats.cargoCells;
    notes.push(`Cargo floor ${delta > 0 ? `+${delta}` : delta} m²`);
  }
  if (afterStats.crew !== beforeStats.crew) {
    const delta = afterStats.crew - beforeStats.crew;
    notes.push(`Beds ${delta > 0 ? `+${delta}` : delta}`);
  }
  if (!notes.length) {
    const beforeMounts = new Map(before.mounts.map((m) => [m.id, m.component]));
    const changedMounts = after.mounts.filter(
      (m) => beforeMounts.get(m.id) !== m.component,
    );
    if (changedMounts.length)
      notes.push(
        `Updated fittings (${changedMounts
          .map((m) => pieceLabel(m.component, catalog))
          .slice(0, 3)
          .join(", ")})`,
      );
  }
  if (!notes.length)
    notes.push(`Design revision ${after.revision} hull and layout updates`);
  return notes;
}

/**
 * Plan merging a ship's player customizations onto `latest` (a newer revision of the same prefab).
 * Uses `orderCommands(base, current, catalog)` when the ship's base revision is known so reverted
 * historical edits do not create phantom conflicts; otherwise replays the recorded `history`.
 */
export function planDesignUpgrade({
  current,
  latest,
  catalog,
  base,
  history = [],
}: {
  current: ShipPrefabDocumentV1;
  latest: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  /** Bundled developer prefab for `current.revision`, when available. */
  base?: ShipPrefabDocumentV1;
  /** Recorded `ship_build` command batches in chronological order. */
  history?: readonly (readonly VesselCommand[])[];
}): DesignUpgradePlan | undefined {
  if (latest.id !== current.id || latest.revision <= current.revision)
    return undefined;
  // A room that was parted (#1494) cannot be told from the two designs, only from its history.
  const parted = history.flat().some((c) => c.do === "room-part");
  const commands: readonly VesselCommand[] =
    base && !parted ? orderCommands(base, current, catalog) : history.flat();
  let working = latest;
  const applied: VesselCommand[] = [];
  const conflicts: DesignUpgradeConflict[] = [];

  // Fast path: apply the full batch atomically (preserves linked mounts and move/place order).
  const whole = commands.length
    ? editVessel(latest, commands, { catalog, profile: PLAYER_PROFILE })
    : { ok: true as const, document: latest };
  if (whole.ok) {
    working = whole.document;
    applied.push(...commands);
  } else {
    // Isolate conflicts while keeping linked replacements (same target component) grouped together.
    const groups: VesselCommand[][] = [];
    const seen = new Set<number>();
    for (let i = 0; i < commands.length; i++) {
      if (seen.has(i)) continue;
      const cmd = commands[i]!;
      if (cmd.do === "replace") {
        const group: VesselCommand[] = [cmd];
        seen.add(i);
        for (let j = i + 1; j < commands.length; j++) {
          const other = commands[j]!;
          if (
            !seen.has(j) &&
            other.do === "replace" &&
            other.what === cmd.what
          ) {
            group.push(other);
            seen.add(j);
          }
        }
        groups.push(group);
      } else {
        seen.add(i);
        groups.push([cmd]);
      }
    }
    for (const group of groups) {
      const step = editVessel(working, group, {
        catalog,
        profile: PLAYER_PROFILE,
      });
      if (step.ok) {
        working = step.document;
        applied.push(...group);
      } else {
        for (const command of group) {
          conflicts.push({
            command,
            label: describeCommand(command, current, latest, catalog),
            reason:
              step.problems[0]?.text ?? "No longer fits in the new design",
          });
        }
      }
    }
  }
  const buildProblem = newBuildProblem(latest, working, catalog);
  return {
    prefabId: latest.id,
    fromRevision: current.revision,
    toRevision: latest.revision,
    whatsNew: describeDesignChanges(base ?? current, latest, catalog),
    applied,
    conflicts: conflicts.map(({ label, reason }) => ({ label, reason })),
    ...(buildProblem ? { buildProblem } : {}),
    canApply: conflicts.length === 0 && !buildProblem,
    merged: working,
  };
}

export function summarizeDesignUpdate(
  plan: DesignUpgradePlan,
): ShipDesignUpdate {
  return {
    fromRevision: plan.fromRevision,
    toRevision: plan.toRevision,
    whatsNew: plan.whatsNew,
    canApply: plan.canApply,
    conflicts: plan.conflicts,
    ...(plan.buildProblem ? { buildProblem: plan.buildProblem } : {}),
  };
}
