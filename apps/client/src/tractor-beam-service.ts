/**
 * Personal tractor beam client controller (#977): uses the existing object
 * tooltip, action rows, refusal lines, and 3D beam rendering (no separate
 * window). The server authoritatively checks every reducer call.
 */
import type { DbConnection } from "@sidereal/net";
import type { EvaTetherSceneState } from "@sidereal/render";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  effectiveDeckClearHeightM,
  findStackedCargoAbove,
  projectCargoFootprintToShipLocal,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import { type ShipPose, worldToShip } from "@sidereal/sim/eva";
import {
  evaluateTractorEngage,
  snapPositionToHalfMeterGrid,
  TRACTOR_BEAM_LIMITS,
  type TractorTargetKind,
} from "@sidereal/sim/tractor-beam";
import { shipPlan } from "./grid-storage";
import type { TipOffer } from "./object-tip";
import { createOperationId } from "./operation-id";

const PULL_DISTANCE_M = 2.0;

function ownActor(db: DbConnection["db"]) {
  return [...(db.ownCharacters?.iter() ?? [])].find((c) => c.connected);
}

export function ownTractorLink(db: DbConnection["db"]) {
  return [...(db.ownTractorBeamLinks?.iter() ?? [])].find((l) => l.active);
}

/** Whether a crate with its middle at `middle`, in metres of the ship, can stand in the nearest
 * half metres there, how high, and why not. The server asks the same. */
export function cratePlace<
  C extends { id: string; shipId: string; deckId: string; sizeClass: string },
>(
  db: DbConnection["db"],
  crate: C,
  middle: readonly [x: number, y: number],
  turns: number,
  rangeM: number,
) {
  const spec = cargoContainerSpec(crate.sizeClass);
  if (!spec) return;
  const quarterTurns = ((turns % 4) + 4) % 4;
  const { width, height } = cargoFootprintForRotation(spec, quarterTurns)!;
  const plan = shipPlan(db, crate.shipId);
  const [u, v] = plan?.toPlan?.([middle[0], middle[1]]) ?? middle;
  const { x, y } = snapPositionToHalfMeterGrid(
    u - width / 2,
    v - height / 2,
    quarterTurns,
  );
  const deck = [...(db.ownConstructionDecks?.iter() ?? [])].find(
    (d) => d.id === crate.deckId,
  );
  const placed = validateCargoGridPlacement({
    containerId: crate.id,
    deckId: crate.deckId,
    sizeClass: crate.sizeClass,
    x,
    y,
    quarterTurns,
    bounds:
      plan && deck
        ? plan.bounds(deck)
        : { minX: -50, maxX: 50, minY: -50, maxY: 50 },
    existing: [...(db.ownShipCargoContainers?.iter() ?? [])].flatMap((row) =>
      row.shipId === crate.shipId ? [{ ...row, baseZM: row.baseZm }] : [],
    ),
    deckClearHeightM: deck
      ? effectiveDeckClearHeightM(deck.ceiling, !!plan?.isPrefab)
      : undefined,
  });
  const actor = ownActor(db);
  const { centreM } = projectCargoFootprintToShipLocal({
    x,
    y,
    width,
    height,
    quarterTurns,
    prefabOriginM: plan?.origin,
  });
  const clear =
    plan && deck && actor
      ? plan.clearance(
          deck,
          actor.localX,
          actor.localY,
          width,
          height,
          quarterTurns,
        )
      : undefined;
  const refusal =
    actor &&
    Math.hypot(centreM[0] - actor.localX, centreM[1] - actor.localY) >
      rangeM + 1e-6
      ? `Out of range (max ${rangeM} m)`
      : !placed.ok
        ? placed.message
        : clear && !clear(x, y)
          ? "Choose clear floor away from crew and fittings."
          : undefined;
  return {
    refusal,
    centreM,
    row: {
      ...crate,
      x,
      y,
      quarterTurns,
      baseZM: placed.ok ? placed.baseZM : (placed.previewBaseZM ?? 0),
    },
  };
}

/** Where a crate in the own beam stands when it is set down now. The picture, the
 * reason and the command all use this one place. */
export function tractorLanding(db: DbConnection["db"]) {
  const link = ownTractorLink(db);
  if (link?.targetKind !== "cargo_crate") return;
  const crate = [...(db.ownShipCargoContainers?.iter() ?? [])].find(
    (c) => c.id === link.targetId,
  );
  return (
    crate &&
    cratePlace(
      db,
      crate,
      // The beam holds the middle of the crate, and counts its turns from the way it stood.
      [link.holdX, link.holdY],
      crate.quarterTurns + Math.round(link.holdRotation / (Math.PI / 2)),
      TRACTOR_BEAM_LIMITS.maxRangeM,
    )
  );
}

/** The crate in the own beam, for the tooltip. */
export function carriedCrate(db: DbConnection["db"]) {
  const link = ownTractorLink(db);
  if (link?.targetKind !== "cargo_crate") return;
  const crate = [...(db.ownShipCargoContainers?.iter() ?? [])].find(
    ({ id }) => id === link.targetId,
  );
  return (
    crate && {
      id: crate.id,
      name: crate.label || "Crate",
      x: link.holdX,
      y: link.holdY,
    }
  );
}

/** Total mass of disclosed items inside a crate (0 when empty; undefined if contents not disclosed). */
export function knownCrateContentsMassKg(
  db: DbConnection["db"],
  crateId: string,
): number | undefined {
  const containers = db.ownReachableCargoContainers;
  const items = db.ownReachableCargoItems;
  if (!items) return undefined;
  const disclosed =
    !containers || [...containers.iter()].some((c) => c.id === crateId);
  let massKg = 0;
  let sawAny = false;
  for (const item of items.iter()) {
    const root =
      (item as { rootContainerId?: string }).rootContainerId ??
      item.containerId;
    if (root !== crateId && item.containerId !== crateId) continue;
    sawAny = true;
    const def = itemDefinitionOf(item);
    if (def) massKg += def.massKg * Math.max(1, item.quantity);
  }
  return disclosed || sawAny ? massKg : undefined;
}

/** True when another crate rests directly on top of `crateId` on `shipId`. */
export function isCrateStackedAbove(
  db: DbConnection["db"],
  shipId: string,
  crateId: string,
): boolean {
  const crates = [...(db.ownShipCargoContainers?.iter() ?? [])].filter(
    (c) => c.shipId === shipId,
  );
  return findStackedCargoAbove(crateId, crates).length > 0;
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
    const snapRefusal = tractorLanding(db)?.refusal;
    return [
      {
        id: "tractor-snap",
        verb: "crate",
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
        id: "tractor-rotate",
        verb: "crate",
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
        id: "tractor-pull",
        verb: "crate",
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
        id: "tractor-release",
        verb: "crate",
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
  const { centreM } = projectCargoFootprintToShipLocal({
    x: crate.x,
    y: crate.y,
    width: fp?.width ?? 1,
    height: fp?.height ?? 1,
    quarterTurns: crate.quarterTurns,
    prefabOriginM: shipPlan(db, shipId)?.origin,
  });
  const contentsMassKg = knownCrateContentsMassKg(db, crateId) ?? 0;
  const massKg = (spec?.tareMassKg ?? 100) + contentsMassKg;
  const actorPos = { x: actor?.localX ?? 0, y: actor?.localY ?? 0, z: 0 };
  const check = evaluateTractorEngage(
    actorPos,
    { x: centreM[0], y: centreM[1], z: 0 },
    massKg,
  );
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
      verb: "crate",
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
  const landing = tractorLanding(c.db);
  if (!landing) throw new Error("Cargo container not found");
  const { id, x, y, quarterTurns, revision } = landing.row;
  await c.reducers.snapTractorCargoToGrid({
    containerId: id,
    gridX: x,
    gridY: y,
    quarterTurns,
    expectedRevision: revision,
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
