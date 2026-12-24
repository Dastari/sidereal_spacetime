/**
 * Client service for the personal tractor beam (#977): reads server-filtered
 * targets and active links, previews range/mass/grid refusals, and sends
 * authoritative `engageTractorBeam`, `updateTractorTarget`,
 * `snapTractorCargoToGrid`, and `releaseTractorBeam` intents.
 */
import {
  createTractorBeamWindow,
  type TractorBeamState,
  type TractorHeldState,
  type TractorTargetItem,
} from "@sidereal/canvas-ui/tractor-beam-window";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { DbConnection } from "@sidereal/net";
import type { EvaTetherSceneState } from "@sidereal/render";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  crateNames,
  findStackedCargoAbove,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import { conditionOf } from "@sidereal/sim/combat-damage";
import { type ShipPose, worldToShip } from "@sidereal/sim/eva";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import {
  evaluateTractorEngage,
  snapPositionToHalfMeterGrid,
  TRACTOR_BEAM_LIMITS,
  type TractorTargetKind,
} from "@sidereal/sim/tractor-beam";
import { createOperationId } from "./operation-id";

const PULL_DISTANCE_M = 2.0;

function cleanError(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.replace(/^(?:Uncaught )?(?:Sender)?Error:\s*/i, "");
}

function ownActor(db: DbConnection["db"]) {
  return [...(db.ownCharacters?.iter() ?? [])].find((c) => c.connected);
}

export function ownTractorLink(db: DbConnection["db"]) {
  return [...(db.ownTractorBeamLinks?.iter() ?? [])].find((l) => l.active);
}

/** Targets currently in view for the actor's personal tractor beam. */
export function readTractorBeamView(
  db: DbConnection["db"],
  draft: {
    holdX?: number;
    holdY?: number;
    quarterTurns?: 0 | 1 | 2 | 3;
    error: string;
    notice: string;
    pending: boolean;
    connected: boolean;
  },
): TractorBeamState {
  const actor = ownActor(db);
  const eva = [...(db.ownEvaBody?.iter() ?? [])][0];
  const mode: "aboard" | "eva" = eva ? "eva" : "aboard";
  const loc = actor
    ? [...(db.ownConstructionLocation?.iter() ?? [])].find(
        (l) => l.characterId === actor.id,
      )
    : undefined;
  const suit = actor
    ? [...(db.ownEvaSuit?.iter() ?? [])].find((s) => s.characterId === actor.id)
    : undefined;
  const vitals = actor
    ? [...(db.ownCharacterVitals?.iter() ?? [])].find(
        (v) => v.characterId === actor.id,
      )
    : undefined;

  let refusal: string | undefined;
  if (!actor) refusal = "Connect a character to use the tractor beam.";
  else if (vitals && conditionOf(vitals.state) === "dead")
    refusal = "Unavailable while incapacitated.";
  else if (suit && suit.powerJ <= 0)
    refusal = "Insufficient suit power to engage the tractor beam.";

  const actorPos = eva
    ? { x: eva.x, y: eva.y, z: 0 }
    : { x: actor?.localX ?? 0, y: actor?.localY ?? 0, z: 0 };

  const otherHeld = new Set<string>();
  for (const link of db.visibleTractorBeamLinks?.iter() ?? []) {
    if (link.active && link.characterId !== actor?.id)
      otherHeld.add(`${link.targetKind}:${link.targetId}`);
  }

  const targets: TractorTargetItem[] = [];
  const crates = [...(db.ownShipCargoContainers?.iter() ?? [])];
  const names = crateNames(crates);

  if (mode === "aboard" && actor?.shipId) {
    const shipCrates = crates.filter(
      (c) =>
        c.shipId === actor.shipId &&
        (!loc?.deckId || !c.deckId || c.deckId === loc.deckId),
    );
    for (const crate of shipCrates) {
      const spec = cargoContainerSpec(crate.sizeClass);
      const fp = spec
        ? cargoFootprintForRotation(spec, crate.quarterTurns)
        : undefined;
      const cx = crate.x + (fp?.width ?? 1) / 2;
      const cy = crate.y + (fp?.height ?? 1) / 2;
      const massKg = spec?.tareMassKg ?? 100;
      const check = evaluateTractorEngage(
        actorPos,
        { x: cx, y: cy, z: 0 },
        massKg,
      );
      const stackedAbove =
        findStackedCargoAbove(crate.id, shipCrates).length > 0;
      const heldByOther = otherHeld.has(`cargo_crate:${crate.id}`);
      const targetRefusal = stackedAbove
        ? "Take the cargo on top of this crate first"
        : !check.ok
          ? check.reason === "out_of_range"
            ? `Out of range (${check.distanceM.toFixed(1)} / ${TRACTOR_BEAM_LIMITS.maxRangeM} m)`
            : `Too heavy (${Math.round(massKg)} / ${TRACTOR_BEAM_LIMITS.maxTargetMassKg} kg)`
          : undefined;
      targets.push({
        kind: "cargo_crate",
        id: crate.id,
        name: names.get(crate.id) ?? `${crate.sizeClass} Crate`,
        distanceM: check.distanceM,
        massKg,
        heldByOther,
        refusal: targetRefusal,
      });
    }

    for (const item of db.visibleGroundItems?.iter() ?? []) {
      if (loc?.deckId && item.deckId && item.deckId !== loc.deckId) continue;
      const def = itemDefinitionOf(item);
      const massKg = (def?.massKg ?? 1) * (item.quantity ?? 1);
      const check = evaluateTractorEngage(
        actorPos,
        { x: item.localX, y: item.localY, z: 0 },
        massKg,
      );
      targets.push({
        kind: "ground_item",
        id: item.id,
        name: def?.name ?? item.definitionId,
        distanceM: check.distanceM,
        massKg,
        heldByOther: otherHeld.has(`ground_item:${item.id}`),
        refusal: !check.ok
          ? check.reason === "out_of_range"
            ? `Out of range (${check.distanceM.toFixed(1)} / ${TRACTOR_BEAM_LIMITS.maxRangeM} m)`
            : `Too heavy (${Math.round(massKg)} / ${TRACTOR_BEAM_LIMITS.maxTargetMassKg} kg)`
          : undefined,
      });
    }
  }

  for (const pile of db.visibleSalvageContainers?.iter() ?? []) {
    const matchesPlace =
      mode === "eva"
        ? !pile.shipId
        : Boolean(actor?.shipId) &&
          pile.shipId === actor!.shipId &&
          (!loc?.deckId || !pile.deckId || pile.deckId === loc.deckId);
    if (!matchesPlace) continue;
    const massKg = pile.kind === "ship_wreck" ? 450 : 80;
    const check = evaluateTractorEngage(
      actorPos,
      { x: pile.x, y: pile.y, z: 0 },
      massKg,
    );
    targets.push({
      kind: "salvage_container",
      id: pile.id,
      name: pile.sourceName,
      distanceM: check.distanceM,
      massKg,
      heldByOther: otherHeld.has(`salvage_container:${pile.id}`),
      refusal: !check.ok
        ? check.reason === "out_of_range"
          ? `Out of range (${check.distanceM.toFixed(1)} / ${TRACTOR_BEAM_LIMITS.maxRangeM} m)`
          : `Too heavy (${Math.round(massKg)} / ${TRACTOR_BEAM_LIMITS.maxTargetMassKg} kg)`
        : undefined,
    });
  }

  targets.sort((a, b) => a.distanceM - b.distanceM);

  const link = ownTractorLink(db);
  let held: TractorHeldState | undefined;
  if (link) {
    const matched = targets.find(
      (t) => t.kind === link.targetKind && t.id === link.targetId,
    );
    const holdX = draft.holdX ?? link.holdX;
    const holdY = draft.holdY ?? link.holdY;
    const quarterTurns =
      draft.quarterTurns ??
      ((((Math.round(link.holdRotation / (Math.PI / 2)) % 4) + 4) % 4) as
        0 | 1 | 2 | 3);
    const dist = Math.hypot(holdX - actorPos.x, holdY - actorPos.y);
    const isCrate = link.targetKind === "cargo_crate" && mode === "aboard";
    let snapGridX: number | undefined;
    let snapGridY: number | undefined;
    let landingValid = dist <= TRACTOR_BEAM_LIMITS.maxRangeM + 1e-6;
    let landingRefusal: string | undefined = landingValid
      ? undefined
      : `Exceeds tractor beam range (${TRACTOR_BEAM_LIMITS.maxRangeM} m)`;

    if (isCrate) {
      const crate = crates.find((c) => c.id === link.targetId);
      const snapped = snapPositionToHalfMeterGrid(holdX, holdY, quarterTurns);
      snapGridX = snapped.x;
      snapGridY = snapped.y;
      if (crate && landingValid) {
        const placed = validateCargoGridPlacement({
          containerId: crate.id,
          deckId: crate.deckId,
          sizeClass: crate.sizeClass,
          x: snapped.x,
          y: snapped.y,
          quarterTurns: snapped.rotationQuarterTurns,
          bounds: { minX: -50, maxX: 50, minY: -50, maxY: 50 },
          existing: crates.filter((c) => c.shipId === crate.shipId),
        });
        if (!placed.ok) {
          landingValid = false;
          landingRefusal = placed.message;
        }
      }
    }

    held = {
      kind: link.targetKind as TractorTargetKind,
      id: link.targetId,
      name: matched?.name ?? link.targetId,
      distanceM: dist,
      holdX,
      holdY,
      holdZ: link.holdZ,
      quarterTurns,
      canSnapToGrid: isCrate,
      snapGridX,
      snapGridY,
      landingValid,
      landingRefusal,
    };
  }

  return {
    connected: draft.connected,
    pending: draft.pending,
    mode,
    maxRangeM: TRACTOR_BEAM_LIMITS.maxRangeM,
    maxMassKg: TRACTOR_BEAM_LIMITS.maxTargetMassKg,
    ...(suit && {
      suitPowerJ: suit.powerJ,
      suitMaxPowerJ: EVA_SUIT_RESOURCES.maxPowerJ,
    }),
    refusal,
    error: draft.error,
    notice: draft.notice,
    held,
    targets,
  };
}

/** Active personal tractor beams rendered in 3D (both own and other visible players). */
export function tractorBeamsForScene(
  shipPose: ShipPose | undefined,
  db: DbConnection["db"],
  inEva: boolean,
): EvaTetherSceneState[] {
  const seen = new Map<
    string,
    {
      characterId: string;
      shipId: string;
      targetKind: string;
      targetId: string;
      holdX: number;
      holdY: number;
    }
  >();
  for (const link of [
    ...(db.ownTractorBeamLinks?.iter() ?? []),
    ...(db.visibleTractorBeamLinks?.iter() ?? []),
  ]) {
    if (link.active) seen.set(link.characterId, link);
  }
  const out: EvaTetherSceneState[] = [];
  for (const link of seen.values()) {
    if (inEva) {
      if (link.shipId || !shipPose) continue;
      const [localX, localY] = worldToShip(shipPose, [link.holdX, link.holdY]);
      out.push({
        sourceCharacterId: link.characterId,
        targetKind: "salvage",
        targetId: link.targetId,
        mode: "reel_in",
        maxLengthM: TRACTOR_BEAM_LIMITS.maxRangeM,
        anchor: { localX, localY },
      });
    } else {
      if (!link.shipId) continue;
      out.push({
        sourceCharacterId: link.characterId,
        targetKind: "salvage",
        targetId: link.targetId,
        mode: "reel_in",
        maxLengthM: TRACTOR_BEAM_LIMITS.maxRangeM,
        anchor: { localX: link.holdX, localY: link.holdY },
      });
    }
  }
  return out;
}

export async function engagePersonalTractor(
  c: DbConnection,
  targetKind: TractorTargetKind,
  targetId: string,
) {
  const existing = [...(c.db.ownTractorBeamLinks?.iter() ?? [])][0];
  await c.reducers.engageTractorBeam({
    targetKind,
    targetId,
    expectedRevision: existing?.revision ?? 0n,
    operationId: createOperationId(),
  });
}

export async function releasePersonalTractor(c: DbConnection) {
  const link = ownTractorLink(c.db);
  if (!link) return;
  await c.reducers.releaseTractorBeam({
    expectedRevision: link.revision,
    operationId: createOperationId(),
  });
}

export function openTractorBeamService(
  c: DbConnection,
  close: () => void,
  invalidate: () => void,
) {
  let pending = false;
  let error = "";
  let notice = "";
  let holdX: number | undefined;
  let holdY: number | undefined;
  let quarterTurns: 0 | 1 | 2 | 3 | undefined;

  const run = async (fn: () => Promise<void>, okNotice?: string) => {
    if (pending) return;
    pending = true;
    error = "";
    notice = "";
    invalidate();
    try {
      await fn();
      if (okNotice) notice = okNotice;
    } catch (e) {
      error = cleanError(e);
    } finally {
      pending = false;
      invalidate();
    }
  };

  const display = createTractorBeamWindow(
    () =>
      readTractorBeamView(c.db, {
        holdX,
        holdY,
        quarterTurns,
        error,
        notice,
        pending,
        connected: c.isActive,
      }),
    {
      engage(kind, id) {
        holdX = undefined;
        holdY = undefined;
        quarterTurns = undefined;
        void run(
          () => engagePersonalTractor(c, kind, id),
          "Tractor beam engaged.",
        );
      },
      pullCloser() {
        const link = ownTractorLink(c.db);
        const actor = ownActor(c.db);
        const eva = [...(c.db.ownEvaBody?.iter() ?? [])][0];
        if (!link || (!actor && !eva)) return;
        const ax = eva ? eva.x : actor!.localX;
        const ay = eva ? eva.y : actor!.localY;
        const dx = (holdX ?? link.holdX) - ax;
        const dy = (holdY ?? link.holdY) - ay;
        const dist = Math.hypot(dx, dy);
        const share = dist > 1e-4 ? Math.min(1, PULL_DISTANCE_M / dist) : 0;
        const nextX = ax + dx * share;
        const nextY = ay + dy * share;
        holdX = nextX;
        holdY = nextY;
        void run(async () => {
          await c.reducers.updateTractorTarget({
            holdX: nextX,
            holdY: nextY,
            holdZ: link.holdZ,
            holdRotation: ((quarterTurns ?? 0) * Math.PI) / 2,
            expectedRevision: link.revision,
            operationId: createOperationId(),
          });
        }, "Pulling target closer.");
      },
      nudge(dx, dy) {
        const link = ownTractorLink(c.db);
        if (!link) return;
        const nextX = (holdX ?? link.holdX) + dx;
        const nextY = (holdY ?? link.holdY) + dy;
        holdX = nextX;
        holdY = nextY;
        void run(async () => {
          await c.reducers.updateTractorTarget({
            holdX: nextX,
            holdY: nextY,
            holdZ: link.holdZ,
            holdRotation: ((quarterTurns ?? 0) * Math.PI) / 2,
            expectedRevision: link.revision,
            operationId: createOperationId(),
          });
        });
      },
      rotate(qt) {
        const link = ownTractorLink(c.db);
        if (!link) return;
        quarterTurns = qt;
        const nextX = holdX ?? link.holdX;
        const nextY = holdY ?? link.holdY;
        void run(async () => {
          await c.reducers.updateTractorTarget({
            holdX: nextX,
            holdY: nextY,
            holdZ: link.holdZ,
            holdRotation: (qt * Math.PI) / 2,
            expectedRevision: link.revision,
            operationId: createOperationId(),
          });
        });
      },
      snapToGrid() {
        const link = ownTractorLink(c.db);
        if (!link || link.targetKind !== "cargo_crate") return;
        const crate = [...(c.db.ownShipCargoContainers?.iter() ?? [])].find(
          (row) => row.id === link.targetId,
        );
        if (!crate) return;
        const snapped = snapPositionToHalfMeterGrid(
          holdX ?? link.holdX,
          holdY ?? link.holdY,
          quarterTurns ?? 0,
        );
        void run(
          async () => {
            await c.reducers.snapTractorCargoToGrid({
              containerId: crate.id,
              gridX: snapped.x,
              gridY: snapped.y,
              quarterTurns: snapped.rotationQuarterTurns,
              expectedRevision: crate.revision,
              operationId: createOperationId(),
            });
            holdX = undefined;
            holdY = undefined;
            quarterTurns = undefined;
          },
          `Set down at ${snapped.x.toFixed(1)} m, ${snapped.y.toFixed(1)} m.`,
        );
      },
      release() {
        holdX = undefined;
        holdY = undefined;
        quarterTurns = undefined;
        void run(() => releasePersonalTractor(c), "Tractor beam released.");
      },
      close,
    },
  );

  return {
    display,
    dispose() {},
  };
}
