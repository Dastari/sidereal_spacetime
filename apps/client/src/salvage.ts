/**
 * What a lost ship leaves in space (#981). The beam of the suit pulls it in, and
 * then it opens like a crate, to take things out only. The server checks reach,
 * room and weight of every command again.
 */
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import type { InventoryState } from "@sidereal/canvas-ui";
import type { DbConnection } from "@sidereal/net";
import type {
  EvaTetherSceneState,
  SalvageDroneSceneState,
  SalvagePileSceneState,
} from "@sidereal/render";
import {
  hullSurfaceAt,
  type P2,
  type ShipPose,
  shipToWorld,
  worldToShip,
} from "@sidereal/sim/eva";
import { CARRY_REACH_M } from "@sidereal/sim/carry-load";
import { SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import {
  SALVAGE_DRONE_ENEMY_RADIUS_M,
  salvageDroneBays,
  type SalvageDroneBay,
} from "@sidereal/sim/salvage-drone";
import {
  salvageProjectors,
  type SalvageProjector,
} from "@sidereal/sim/salvage-projector";
import { TRACTOR_BEAM_LIMITS } from "@sidereal/sim/tractor-beam";
import { minedFind } from "./mining-scene";
import { enterOnFreshPower } from "./pilot-power";
import { boxAt, type TipObject } from "./object-tip";
import { shipModels } from "./station-docking";
import { droneRoute, pullPathOf, pullPlace } from "./tractor-scene";
import { createOperationId } from "./operation-id";

type Point = { x: number; y: number };
type Pile = Point & {
  id: string;
  containerId: string;
  sourceName: string;
  kind?: string;
  shipId?: string;
  deckId?: string;
  expiresMicros?: bigint;
};
type ShipPile = Pile & {
  pulledBy: string;
  oreRock?: string;
  looseKg?: number;
  pullPath?: string;
  pullStartMicros?: bigint;
};
type SalvageDroneClaim = {
  salvageId: string;
  shipId: string;
  mountId: string;
};
/** Where the beam brings a pile to: near enough to take things out. */
const HOLD_M = 2.5;
/** Later than any pull takes, so that a pile which is stuck does not drain the suit. */
const PULL_MS = 8000;
const CORPSE_MAX_MASS_KG = 500;
const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

const inSpace = (db: DbConnection["db"]) => [...db.ownEvaBody.iter()][0];
export const pilesInSpace = (db: DbConnection["db"]) =>
  [...db.visibleSalvageContainers.iter()].filter((row) => !row.shipId);
/** Bodies or salvage lying on the player's current ship or station deck. */
export const salvageOnDeck = (
  db: DbConnection["db"],
  shipId: string,
  deckId = "",
) =>
  shipId
    ? [...db.visibleSalvageContainers.iter()].filter(
        (row) =>
          row.shipId === shipId &&
          (!deckId || !row.deckId || row.deckId === deckId),
      )
    : [];
/** Those the player can take things out of now (wrecks/bodies in EVA, or bodies on foot). */
export function openPiles(db: DbConnection["db"]) {
  const body = inSpace(db);
  if (body)
    return pilesInSpace(db).filter(
      (pile) =>
        !pile.id.startsWith("load:") &&
        between(pile, body) <= SALVAGE_LIMITS.maxReachEvaM,
    );
  const actor = [...(db.ownCharacters?.iter() ?? [])].find((c) => c.connected);
  if (!actor || !actor.shipId) return [];
  const deckId =
    [...(db.ownConstructionLocation?.iter() ?? [])].find(
      (loc) => loc.characterId === actor.id,
    )?.deckId ?? "";
  return salvageOnDeck(db, actor.shipId, deckId).filter(
    (pile) =>
      between(pile, { x: actor.localX, y: actor.localY }) <=
      SALVAGE_LIMITS.maxReachAboardM,
  );
}
/** Like a thing on the floor: nothing goes in, and there is nowhere to drop it. */
export const pileContainer = (
  pile: Pile,
): InventoryState["containers"][number] => ({
  id: pile.containerId,
  parentItemId: "",
  kind: "grid",
  name: pile.sourceName,
  width: SALVAGE_LIMITS.gridWidth,
  height: SALVAGE_LIMITS.gridHeight,
  maxMassKg:
    pile.kind === "corpse" ? CORPSE_MAX_MASS_KG : SALVAGE_LIMITS.maxMassKg,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
  placementId: `ground:${pile.id}`,
  scopedCargo: true,
  takeOnly: true,
  salvageKind: pile.kind === "corpse" ? "corpse" : "ship_wreck",
  ...(pile.expiresMicros !== undefined && {
    expiresAtMs: Number(pile.expiresMicros / 1000n),
  }),
  carried: false,
});

/** The same words as in the window. */
const TAKE_ALL = { id: "take-all", label: "Take all" } as const;

/** Tooltip offers for bodies and salvage lying on a ship or station deck. */
export function deckSalvageTips(input: {
  at: Point;
  piles: readonly Pile[];
}): TipObject[] {
  return input.piles.map((pile): TipObject => {
    const distanceM = between(pile, input.at);
    return {
      id: `salvage:${pile.id}`,
      name: pile.sourceName,
      box: boxAt(pile.x, pile.y, 0.55, 0, 0.7),
      offers: [
        {
          id: "open",
          verb: "crate",
          label: "Open",
          object: pile.sourceName,
          distanceM,
          reachM: SALVAGE_LIMITS.maxReachAboardM,
          run: { kind: "container", id: pile.containerId },
        },
        {
          ...TAKE_ALL,
          verb: "crate",
          distanceM,
          reachM: SALVAGE_LIMITS.maxReachAboardM,
          run: { kind: "take-all", id: pile.containerId },
        },
      ],
    };
  });
}

export function salvageTips(input: {
  /** The picture is drawn from this ship. */
  ship: ShipPose;
  body: Point;
  piles: readonly Pile[];
  /** The pile in the beam. */
  held?: string;
}): TipObject[] {
  return input.piles.flatMap((pile): TipObject[] => {
    const distanceM = between(pile, input.body);
    if (distanceM > TRACTOR_BEAM_LIMITS.maxRangeM) return [];
    const held = pile.id === input.held,
      beam = {
        id: "beam",
        verb: "salvage" as const,
        label: held ? "Let go" : "Pull in",
        object: pile.sourceName,
        spoken: held
          ? `Let go of ${pile.sourceName.toLowerCase()}`
          : `Pull ${pile.sourceName.toLowerCase()} in`,
        distanceM,
        reachM: TRACTOR_BEAM_LIMITS.maxRangeM,
        run: { kind: "beam" as const, pile: held ? "" : pile.id },
      },
      open = {
        id: "open",
        verb: "salvage" as const,
        label: "Open",
        object: pile.sourceName,
        distanceM,
        reachM: SALVAGE_LIMITS.maxReachEvaM,
        run: { kind: "container" as const, id: pile.containerId },
      },
      all = {
        ...TAKE_ALL,
        verb: "salvage" as const,
        distanceM,
        reachM: SALVAGE_LIMITS.maxReachEvaM,
        run: { kind: "take-all" as const, id: pile.containerId },
      };
    return [
      {
        id: `salvage:${pile.id}`,
        name: pile.sourceName,
        held,
        farOff: true,
        box: boxAt(...worldToShip(input.ship, [pile.x, pile.y]), 1.2, 0, 1.8),
        offers: pile.id.startsWith("load:")
          ? [
              {
                id: "catch",
                verb: "salvage",
                label: "Catch",
                object: pile.sourceName,
                distanceM,
                reachM: CARRY_REACH_M,
                run: {
                  kind: "carry",
                  action: "lift",
                  what: pile.id.startsWith("load:crate:") ? "crate" : "item",
                  id: pile.id,
                },
              },
              beam,
            ]
          : distanceM > SALVAGE_LIMITS.maxReachEvaM
            ? [beam]
            : held
              ? [open, all, beam]
              : [open, all],
      },
    ];
  });
}

/** Continue only when the server removed the last piece from our beam. A broken
 * beam, loss of reach or leaving the helm ends the order. The server still
 * checks the pilot, hold, projector, line of sight and range for every pull. */
export function oreCollector() {
  let order: { rock: string; pile: string } | undefined;
  const stop = () => {
    order = undefined;
  };
  async function pull(c: DbConnection, shipId: string, salvageId: string) {
    const pending = order?.pile === salvageId ? order : undefined;
    const send = () => c.reducers.collectSalvage({ shipId, salvageId });
    if (!pending) return send();
    try {
      // Cargo changes can leave the power calculation one tick behind.
      await enterOnFreshPower(send, () => {
        const row = c.db.visibleSalvageContainers.id.find(salvageId);
        return (
          pending === order && row?.oreRock === pending.rock && !row.pulledBy
        );
      });
    } catch (error) {
      if (pending !== order) return;
      stop();
      throw error;
    }
  }
  return {
    stop,
    active: () => order?.rock,
    async collect(c: DbConnection, shipId: string, id: string) {
      const rock = c.db.visibleSalvageContainers.id.find(id)?.oreRock;
      if (rock && order?.rock === rock) return stop();
      if (rock) order = { rock, pile: id };
      await pull(c, shipId, id);
    },
    listen(c: DbConnection, shipId: string, failed: (error: unknown) => void) {
      const table = c.db.visibleSalvageContainers;
      const released = (_: unknown, old: ShipPile, row: ShipPile) => {
        if (
          order?.pile === old.id &&
          (!row.oreRock || (old.pulledBy === shipId && row.pulledBy !== shipId))
        )
          stop();
      };
      const removed = (_: unknown, row: ShipPile) => {
        if (!order || row.id !== order.pile) return;
        if (row.pulledBy !== shipId) return stop();
        const drones = new Set(
          [...c.db.visibleShipSalvageDrones.iter()].map((d) => d.salvageId),
        );
        const next = pilesInSpace(c.db).find(
          (p) =>
            p.id !== row.id &&
            p.oreRock === order?.rock &&
            !p.pulledBy &&
            !drones.has(p.id),
        );
        if (!next) return stop();
        order = { rock: next.oreRock, pile: next.id };
        void pull(c, shipId, next.id).catch(failed);
      };
      table.onUpdate(released);
      table.onDelete(removed);
      return () => {
        stop();
        table.removeOnUpdate(released);
        table.removeOnDelete(removed);
      };
    },
  };
}

/** What the pilot can bring in with a projector or drone bay of the ship. Only for the pointer:
 * the key belongs to the helm until something is meant. */
export function shipSalvageTips(input: {
  ship: ShipPose & { id: string };
  projectors: readonly SalvageProjector[];
  droneBays?: readonly SalvageDroneBay[];
  drones?: readonly SalvageDroneClaim[];
  piles: readonly ShipPile[];
  collecting?: string;
  veins?: Iterable<{ rockId: string; remainingUnits: number; known?: boolean }>;
  /** A wreck may contain ammunition. Its contents stay private until opened. */
  hold?: { all?: string; ore?: string };
  /** Hostile ship within threat radius of the ship. */
  enemyNear?: boolean;
}): TipObject[] {
  const {
    ship,
    projectors,
    droneBays = [],
    drones = [],
    piles,
    hold,
    enemyNear = false,
  } = input;
  const droneByPile = new Map(drones.map((d) => [d.salvageId, d]));
  const loose = new Map<string, number>();
  for (const p of piles) {
    if (p.oreRock && !p.pulledBy && !droneByPile.has(p.id))
      loose.set(p.oreRock, (loose.get(p.oreRock) ?? 0) + (p.looseKg ?? 0));
  }
  const left = new Map<string, number>();
  if (loose.size)
    for (const vein of input.veins ?? []) {
      const root = vein.rockId.split("~", 1)[0]!;
      if (vein.known !== false)
        left.set(root, (left.get(root) ?? 0) + vein.remainingUnits);
    }
  const usedByMount = new Map<string, number>();
  for (const d of drones) {
    if (d.shipId !== ship.id) continue;
    usedByMount.set(d.mountId, (usedByMount.get(d.mountId) ?? 0) + 1);
  }
  return piles.map((row): TipObject => {
    const offers: TipObject["offers"][number][] = [];
    // The words stay with a load on its way in.
    const path = pullPathOf(row),
      pile =
        path?.shipId === ship.id
          ? { ...row, ...xy(shipToWorld(ship, pullPlace(row, path))) }
          : row;
    const claimedByDrone = droneByPile.get(pile.id);
    const rock = pile.oreRock,
      collecting = rock && rock === input.collecting;
    const inRock = rock && left.get(rock);
    const blocked = pile.id.startsWith("load:crate:")
      ? undefined
      : (hold?.all ?? (pile.kind === "ore_chunk" ? hold?.ore : undefined));
    if (projectors.length) {
      const from = projectors.map((p) => ({
          distanceM: between(pile, xy(shipToWorld(ship, p.at))),
          reachM: p.rangeM,
        })),
        { distanceM, reachM } =
          from.find((p) => p.distanceM <= p.reachM) ?? from[0]!;
      offers.push({
        id: "collect",
        verb: "salvage",
        label: collecting
          ? "Stop after this piece"
          : rock
            ? "Bring loose ore aboard"
            : "Bring it aboard",
        distanceM,
        reachM,
        run: { kind: "collect", pile: pile.id },
        ...(collecting
          ? {}
          : pile.pulledBy
            ? {
                refusal:
                  pile.pulledBy === ship.id
                    ? "On its way"
                    : "Another beam has it",
              }
            : claimedByDrone
              ? {
                  refusal:
                    claimedByDrone.shipId === ship.id
                      ? "Drone on its way"
                      : "Another collector has it",
                }
              : blocked
                ? { refusal: blocked }
                : {}),
      });
    }
    if (droneBays.length) {
      const from = droneBays.map((b) => ({
          bay: b,
          distanceM: between(pile, xy(shipToWorld(ship, b.at))),
          reachM: b.rangeM,
          free: (usedByMount.get(b.mountId) ?? 0) < b.slots,
        })),
        best =
          from.find((p) => p.distanceM <= p.reachM && p.free) ??
          from.find((p) => p.distanceM <= p.reachM) ??
          from[0]!;
      const refusal = claimedByDrone
        ? claimedByDrone.shipId === ship.id
          ? "Drone on its way"
          : "Another collector has it"
        : pile.pulledBy
          ? pile.pulledBy === ship.id
            ? "On its way"
            : "Another collector has it"
          : (blocked ??
            (enemyNear
              ? "Enemy near"
              : !best.free
                ? "All drones are busy"
                : undefined));
      offers.push({
        id: "drone-collect",
        verb: "salvage",
        label: "Send salvage drone",
        distanceM: best.distanceM,
        reachM: best.reachM,
        run: { kind: "drone-collect", pile: pile.id },
        ...(refusal ? { refusal } : {}),
      });
    }
    // Say what is missing instead of nothing at all.
    if (!offers.length)
      offers.push({
        id: "collect",
        verb: "salvage",
        label: "Bring it aboard",
        distanceM: 0,
        reachM: 1,
        run: { kind: "collect", pile: pile.id },
        refusal: "Needs a tractor projector",
      });
    return {
      id: `salvage:${pile.id}`,
      name: pile.sourceName,
      ...(rock && {
        note: `${loose.get(rock) ?? 0} kg loose${inRock ? ", " + inRock + " kg in the rock" : ""}`,
      }),
      box: boxAt(...worldToShip(ship, [pile.x, pile.y]), 1.2, 0, 1.8),
      quiet: true,
      farOff: true,
      offers,
    };
  });
}
const xy = ([x, y]: readonly [number, number]): Point => ({ x, y });

/** Which crate of a hold floats there. The marker of one has its name and its container. */
function looseCrate({ id, sourceName, containerId }: Pile) {
  const spec =
    id.startsWith("load:crate:") &&
    Object.values(CARGO_CONTAINER_SPECS).find(
      ({ displayName }) => displayName === sourceName,
    );
  return spec ? { crate: { kind: spec.sizeClass, id: containerId } } : {};
}
/** The piles as the picture draws them. One in the beam of a ship flies to its projector. */
export function pilesForScene(
  db: DbConnection["db"],
  own: (ShipPose & { id: string }) | undefined,
  _ownProjectors: readonly SalvageProjector[],
  /** The door of the own ship that a thrown line comes from. */
  doorAt: (mountId: string) => readonly [number, number] | undefined = () =>
    undefined,
): SalvagePileSceneState[] {
  return pilesInSpace(db).map((row) => {
    const { id, x, y, theme, debris, pulledBy, pulledMount, pullSeconds } = row,
      mined = id.startsWith("load:")
        ? { find: "crate" as const, ...looseCrate(row) }
        : minedFind(row),
      ship =
        pulledBy &&
        (pulledBy === own?.id
          ? own
          : [...db.visibleShipMotion.iter()].find(
              (m) => m.shipId === pulledBy,
            ));
    if (!ship) return { id, x, y, theme, debris, ...mined };
    // On the way that the server plans it is drawn by the beam itself (`./tractor-scene`).
    const path = pullPathOf(row);
    if (path) {
      const at = xy(shipToWorld(ship, pullPlace(row, path)));
      return { id, ...at, theme, debris, ...mined };
    }
    // Only an actual thrown line belongs in the tether renderer. The mount pass resolves projector lenses.
    const at =
      pulledBy === own?.id && pulledMount.startsWith("line:")
        ? doorAt(pulledMount)
        : undefined;
    if (!at) return { id, x, y, theme, debris, ...mined };
    return {
      id,
      x,
      y,
      theme,
      debris,
      ...mined,
      pull: {
        ...xy(shipToWorld(ship, at)),
        seconds: pullSeconds,
        line: true,
      },
    };
  });
}
export { salvageProjectors, salvageDroneBays, SALVAGE_DRONE_ENEMY_RADIUS_M };

/** Active salvage drones visible in space, paired with their home bay's live world position. */
export function salvageDronesForScene(
  db: DbConnection["db"],
  own: (ShipPose & { id: string }) | undefined,
  ownBays: readonly SalvageDroneBay[],
): SalvageDroneSceneState[] {
  const rows = db.visibleShipSalvageDrones
    ? [...db.visibleShipSalvageDrones.iter()]
    : [];
  if (!rows.length) return [];
  const motions = [...db.visibleShipMotion.iter()];
  return rows.map((row) => {
    const ship =
      row.shipId === own?.id
        ? own
        : motions.find((m) => m.shipId === row.shipId);
    const load = db.visibleSalvageContainers.id.find(row.salvageId);
    const route = droneRoute(row, load ?? undefined);
    const models = ship && !route ? shipModels(db, row.shipId) : undefined;
    const eva = models?.eva;
    const roof = eva && Math.max(0, ...eva.hull.map((part) => part.roofM));
    const bays =
      row.shipId === own?.id
        ? ownBays
        : models?.plan && salvageDroneBays(models.plan.doc);
    // The optional #3031 fit data is already rotated into ship coordinates.
    // Keep the shared fit centre intact for all non-flight uses.
    const bay:
      | (SalvageDroneBay & {
          anchorZM?: number;
          bayH?: number;
          liftOffsets?: readonly P2[];
        })
      | undefined = bays?.find((b) => b.mountId === row.mountId);
    const lifts = bay?.liftOffsets;
    const offset = lifts?.length ? lifts[row.slot % lifts.length] : undefined;
    const localBay: P2 | undefined =
      bay && offset ? [bay.at[0] + offset[0], bay.at[1] + offset[1]] : bay?.at;
    const [bayX, bayY] =
      ship && localBay ? shipToWorld(ship, localBay) : [row.fromX, row.fromY];
    const bayRoof = eva && localBay ? hullSurfaceAt(eva, localBay) : undefined;
    // The fitted seat is published by the #3031 simulation helper.
    const bayH = bay?.bayH ?? Math.max(1.8, (bayRoof ?? roof ?? 0) + 1.1);
    return {
      salvageId: row.salvageId,
      shipId: row.shipId,
      mountId: row.mountId,
      slot: row.slot,
      fromX: row.fromX,
      fromY: row.fromY,
      targetX: row.targetX,
      targetY: row.targetY,
      bayX,
      bayY,
      startMicros: row.startMicros,
      arriveMicros: row.arriveMicros,
      departMicros: row.departMicros,
      returnMicros: row.returnMicros,
      route,
      launch:
        roof === undefined
          ? undefined
          : {
              bay: bayH,
              cruise: Math.max(
                2.4,
                roof + 2.5,
                (bay?.anchorZM ?? bayRoof ?? roof) + 3,
                bayH + 1,
              ),
            },
    };
  });
}
/** The beams of ships, as lines that are being reeled in. */
export const shipSalvageBeams = (
  piles: readonly SalvagePileSceneState[],
): EvaTetherSceneState[] =>
  piles
    .filter(({ pull }) => pull?.line)
    .map(({ id }) => ({
      sourceCharacterId: `ship-beam:${id}`,
      targetKind: "salvage",
      targetId: id,
      mode: "reel_in",
      maxLengthM: 400,
      width: 1.6,
    }));

export const beamOf = (db: DbConnection["db"]) =>
  [...db.ownTractorBeamLinks.iter()].find(
    (link) => link.active && link.targetKind === "salvage_container",
  );
/** The beam as the picture draws it: a line that is being reeled in. */
export function beamForScene(db: DbConnection["db"]): EvaTetherSceneState[] {
  const link = beamOf(db),
    pile = link && pilesInSpace(db).find(({ id }) => id === link.targetId);
  if (!link || !pile) return [];
  return [
    {
      sourceCharacterId: link.characterId,
      targetKind: "salvage",
      targetId: pile.id,
      mode: "reel_in",
      maxLengthM: TRACTOR_BEAM_LIMITS.maxRangeM,
    },
  ];
}

export async function letGo(c: DbConnection, expectedRevision?: bigint) {
  const link = beamOf(c.db);
  if (!link || (expectedRevision ?? link.revision) !== link.revision) return;
  await c.reducers.releaseTractorBeam({
    expectedRevision: link.revision,
    operationId: createOperationId(),
  });
}
/** Brings the pile to the player. The beam goes out by itself when it is there. */
export async function pullIn(c: DbConnection, pileId: string) {
  const body = inSpace(c.db),
    pile = pilesInSpace(c.db).find(({ id }) => id === pileId);
  if (!body || !pile) throw Error("It is no longer there.");
  const { revision = 0n } = [...c.db.ownTractorBeamLinks.iter()][0] ?? {},
    share = Math.min(1, HOLD_M / between(pile, body));
  await c.reducers.engageTractorBeam({
    targetKind: "salvage_container",
    targetId: pileId,
    expectedRevision: revision,
    operationId: createOperationId(),
  });
  await c.reducers.updateTractorTarget({
    holdX: body.x + (pile.x - body.x) * share,
    holdY: body.y + (pile.y - body.y) * share,
    holdZ: 0,
    holdRotation: 0,
    expectedRevision: revision + 1n,
    operationId: createOperationId(),
  });
  void letGoWhenHere(c, pileId, revision + 2n).catch(() => {});
}
async function letGoWhenHere(
  c: DbConnection,
  pileId: string,
  revision: bigint,
) {
  for (const until = Date.now() + PULL_MS; c.isActive && Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const link = beamOf(c.db),
      pile = pilesInSpace(c.db).find(({ id }) => id === pileId);
    // Not here yet, or the player has let go.
    if (!link && Date.now() > until - PULL_MS + 1000) return;
    if (
      link &&
      (!pile || between(pile, { x: link.holdX, y: link.holdY }) < 0.4)
    )
      break;
  }
  await letGo(c, revision);
}
