/**
 * Personal tractor beam client controller (#977): uses the existing object
 * tooltip, action rows, refusal lines, and 3D beam rendering (no separate
 * window). The server authoritatively checks every reducer call.
 */
import type { DbConnection } from "@sidereal/net";
import type { EvaTetherSceneState } from "@sidereal/render";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  findStackedCargoAbove,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import { type ShipPose, worldToShip } from "@sidereal/sim/eva";
import {
  evaluateTractorEngage,
  snapPositionToHalfMeterGrid,
  TRACTOR_BEAM_LIMITS,
  type TractorTargetKind,
} from "@sidereal/sim/tractor-beam";
import type { TipOffer } from "./object-tip";
import { createOperationId } from "./operation-id";

const PULL_DISTANCE_M = 2.0;

function ownActor(db: DbConnection["db"]) {
  return [...(db.ownCharacters?.iter() ?? [])].find((c) => c.connected);
}

export function ownTractorLink(db: DbConnection["db"]) {
  return [...(db.ownTractorBeamLinks?.iter() ?? [])].find((l) => l.active);
}

/** Build tooltip offers (and refusal lines) for a ship cargo crate. */
export function crateTractorOffers(input: {
  db: DbConnection["db"];
  crateId: string;
  shipId: string;
  distanceM: number;
}): TipOffer[] {
  const { db, crateId, shipId, distanceM } = input;
  const link = ownTractorLink(db);
  const heldByMe =
    link?.targetKind === "cargo_crate" && link.targetId === crateId;
  const actor = ownActor(db);
  const crates = [...(db.ownShipCargoContainers?.iter() ?? [])].filter(
    (c) => c.shipId === shipId,
  );
  const crate = crates.find((c) => c.id === crateId);
  if (!crate) return [];

  if (heldByMe && link) {
    const snapped = snapPositionToHalfMeterGrid(
      link.holdX,
      link.holdY,
      Math.round(link.holdRotation / (Math.PI / 2)),
    );
    const placed = validateCargoGridPlacement({
      containerId: crate.id,
      deckId: crate.deckId,
      sizeClass: crate.sizeClass,
      x: snapped.x,
      y: snapped.y,
      quarterTurns: snapped.rotationQuarterTurns,
      bounds: { minX: -50, maxX: 50, minY: -50, maxY: 50 },
      existing: crates,
    });
    const rangeOk =
      !actor ||
      Math.hypot(link.holdX - actor.localX, link.holdY - actor.localY) <=
        TRACTOR_BEAM_LIMITS.maxRangeM + 1e-6;
    const snapRefusal = !rangeOk
      ? `Out of range (max ${TRACTOR_BEAM_LIMITS.maxRangeM} m)`
      : !placed.ok
        ? placed.message
        : undefined;
    return [
      {
        id: "tractor-pull",
        verb: "salvage",
        label: "Pull closer",
        distanceM,
        reachM: TRACTOR_BEAM_LIMITS.maxRangeM,
        run: {
          kind: "tractor",
          action: "pull",
          targetKind: "cargo_crate",
          targetId: crateId,
        },
      },
      {
        id: "tractor-rotate",
        verb: "salvage",
        label: "Turn 90°",
        distanceM,
        reachM: TRACTOR_BEAM_LIMITS.maxRangeM,
        run: {
          kind: "tractor",
          action: "rotate",
          targetKind: "cargo_crate",
          targetId: crateId,
        },
      },
      {
        id: "tractor-snap",
        verb: "salvage",
        label: "Set down on grid",
        distanceM,
        reachM: TRACTOR_BEAM_LIMITS.maxRangeM,
        refusal: snapRefusal,
        run: {
          kind: "tractor",
          action: "snap",
          targetKind: "cargo_crate",
          targetId: crateId,
        },
      },
      {
        id: "tractor-release",
        verb: "salvage",
        label: "Let go",
        distanceM,
        reachM: TRACTOR_BEAM_LIMITS.maxRangeM,
        run: {
          kind: "tractor",
          action: "release",
          targetKind: "cargo_crate",
          targetId: crateId,
        },
      },
    ];
  }

  const suit = actor
    ? [...(db.ownEvaSuit?.iter() ?? [])].find((s) => s.characterId === actor.id)
    : undefined;
  const spec = cargoContainerSpec(crate.sizeClass);
  const fp = spec
    ? cargoFootprintForRotation(spec, crate.quarterTurns)
    : undefined;
  const cx = crate.x + (fp?.width ?? 1) / 2;
  const cy = crate.y + (fp?.height ?? 1) / 2;
  const massKg = spec?.tareMassKg ?? 100;
  const actorPos = { x: actor?.localX ?? 0, y: actor?.localY ?? 0, z: 0 };
  const check = evaluateTractorEngage(actorPos, { x: cx, y: cy, z: 0 }, massKg);
  const heldByOther = [...(db.visibleTractorBeamLinks?.iter() ?? [])].some(
    (l) =>
      l.active &&
      l.characterId !== actor?.id &&
      l.targetKind === "cargo_crate" &&
      l.targetId === crateId,
  );
  const stackedAbove = findStackedCargoAbove(crate.id, crates).length > 0;

  let refusal: string | undefined;
  if (link) refusal = "Release current tractor target first";
  else if (suit && suit.powerJ <= 0) refusal = "No suit power";
  else if (heldByOther) refusal = "Held by another beam";
  else if (stackedAbove) refusal = "Take cargo on top first";
  else if (!check.ok && check.reason === "mass_exceeded")
    refusal = `Too heavy (max ${TRACTOR_BEAM_LIMITS.maxTargetMassKg} kg)`;
  else if (!check.ok && check.reason === "out_of_range")
    refusal = `Out of range (${check.distanceM.toFixed(1)} / ${TRACTOR_BEAM_LIMITS.maxRangeM} m)`;

  return [
    {
      id: "tractor-crate",
      verb: "salvage",
      label: "Tractor beam",
      distanceM,
      reachM: TRACTOR_BEAM_LIMITS.maxRangeM,
      refusal,
      run: {
        kind: "tractor",
        action: "engage",
        targetKind: "cargo_crate",
        targetId: crateId,
      },
    },
  ];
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
  const own = new Set(
    [...(db.ownTractorBeamLinks?.iter() ?? [])].map((l) => l.characterId),
  );
  const out: EvaTetherSceneState[] = [];
  for (const link of seen.values()) {
    if (inEva) {
      if (link.shipId || !shipPose) continue;
      // The own beam on a pile follows the pile itself: beamForScene draws it.
      if (link.targetKind === "salvage_container" && own.has(link.characterId))
        continue;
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

export async function pullPersonalTractorCloser(c: DbConnection) {
  const link = ownTractorLink(c.db);
  const actor = ownActor(c.db);
  const eva = [...(c.db.ownEvaBody?.iter() ?? [])][0];
  if (!link || (!actor && !eva)) return;
  const ax = eva ? eva.x : actor!.localX;
  const ay = eva ? eva.y : actor!.localY;
  const dx = link.holdX - ax;
  const dy = link.holdY - ay;
  const dist = Math.hypot(dx, dy);
  const share = dist > 1e-4 ? Math.min(1, PULL_DISTANCE_M / dist) : 0;
  await c.reducers.updateTractorTarget({
    holdX: ax + dx * share,
    holdY: ay + dy * share,
    holdZ: link.holdZ,
    holdRotation: link.holdRotation,
    expectedRevision: link.revision,
    operationId: createOperationId(),
  });
}

export async function rotatePersonalTractor(c: DbConnection) {
  const link = ownTractorLink(c.db);
  if (!link) return;
  const nextTurn =
    (((Math.round(link.holdRotation / (Math.PI / 2)) + 1) % 4) + 4) % 4;
  await c.reducers.updateTractorTarget({
    holdX: link.holdX,
    holdY: link.holdY,
    holdZ: link.holdZ,
    holdRotation: (nextTurn * Math.PI) / 2,
    expectedRevision: link.revision,
    operationId: createOperationId(),
  });
}

export async function snapPersonalTractorToGrid(c: DbConnection) {
  const link = ownTractorLink(c.db);
  if (!link || link.targetKind !== "cargo_crate") return;
  const crate = [...(c.db.ownShipCargoContainers?.iter() ?? [])].find(
    (row) => row.id === link.targetId,
  );
  if (!crate) throw new Error("Cargo container not found");
  const snapped = snapPositionToHalfMeterGrid(
    link.holdX,
    link.holdY,
    Math.round(link.holdRotation / (Math.PI / 2)),
  );
  await c.reducers.snapTractorCargoToGrid({
    containerId: crate.id,
    gridX: snapped.x,
    gridY: snapped.y,
    quarterTurns: snapped.rotationQuarterTurns,
    expectedRevision: crate.revision,
    operationId: createOperationId(),
  });
  return true;
}

export async function releasePersonalTractor(c: DbConnection) {
  const link = ownTractorLink(c.db);
  if (!link) return;
  await c.reducers.releaseTractorBeam({
    expectedRevision: link.revision,
    operationId: createOperationId(),
  });
}
