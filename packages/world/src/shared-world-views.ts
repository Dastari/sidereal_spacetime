import { sightPastGiants } from "./giant-asteroids";
import { EXHAUST_LEVELS } from "@sidereal/sim/exhaust-levels";
import {
  exhaustForViews,
  shownExhaust,
  type ShownExhaust,
} from "./shown-figures";
import {
  activeCharacterFor,
  type ActiveCharacterReadDb,
} from "./active-character";
import { SOLAR_SYSTEM_BODY_LIMIT } from "@sidereal/content/shared-system";
import {
  acceptedPassengerAccess,
  type PassengerAccessDatabase,
} from "./construction-passenger-access";
import {
  hasAcceptedAuthoredFlight,
  type AcceptedFlightContext,
} from "./construction-flight-views";
import { t } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import {
  neighboringSpatialCells,
  spatialCell,
  withinSpaceDiscovery,
} from "@sidereal/sim/spatial-cells";
import { FED_SENTINEL } from "@sidereal/content/prefabs";
import { isWatchShip } from "./faction-relations";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import {
  HATCH_RANGE_M,
  placedCellOf,
  rememberedContacts,
  remembers,
} from "./ship-place";
import { TRUSTED_PREFAB_BLUEPRINT_PREFIX } from "@sidereal/sim/game-ship-access";
import {
  prefabExteriorAssetId,
  UNPUBLISHED_EXTERIOR_ID,
} from "@sidereal/sim/ship-exterior";
import type {
  SharedWorldReadDatabase,
  ShipMotionRow,
  BodyMotionRow,
  SystemBodyRow,
  AdmissionRow,
} from "./shared-world";
import {
  shipsBelow,
  shipMotionOf,
  shipMotionsAt,
  shipsForViews,
} from "./ship-motion";
import { sightFromStation } from "./space-sight";
import { shipsInHangarsOf } from "./station-hangars";
export interface SharedViewContext {
  sender: Identity;
  db: SharedWorldReadDatabase &
    PassengerAccessDatabase &
    AcceptedFlightContext["db"] & {
      ship: {
        id: {
          find(id: string): { id: string; name: string } | null | undefined;
        };
      };
      character: {
        id: {
          find(id: string):
            | {
                id: string;
                owner: Identity;
                shipId: string;
                connected: boolean;
              }
            | null
            | undefined;
        };
        by_owner?: {
          filter(owner: Identity): Iterable<{
            id: string;
            owner: Identity;
            shipId: string;
            connected: boolean;
          }>;
        };
      };
      stationVisit?: {
        characterId: {
          find(
            id: string,
          ): { stationId: string; returnShipId: string } | null | undefined;
        };
      };
      stationPlanHost?: {
        stationId: {
          find(
            id: string,
          ):
            | (Parameters<typeof sightFromStation>[1] & { systemId: string })
            | null
            | undefined;
        };
      };
      activeCharacterSession?: ActiveCharacterReadDb["activeCharacterSession"];
      constructionLocation: { characterId: { find(id: string): unknown } };
      authSession: {
        by_owner: { filter(owner: Identity): Iterable<{ game: boolean }> };
      };
      retiredIdentity: { source: { find(owner: Identity): unknown } };
    };
}
export type PublishedExteriorResolver = (
  shipId: string,
) =>
  { publishedExteriorAssetId: string; appearanceRevision: bigint } | undefined;

/** Private rows that name a ship's hull (read inside views only; never delivered). */
export interface ExteriorReadDatabase {
  gameShipAccess: {
    shipId: {
      find(id: string): { instanceId: string } | null | undefined;
    };
  };
  constructionInstance: {
    id: {
      find(
        id: string,
      ): { blueprintId: string; workspaceId?: string } | null | undefined;
    };
  };
  shipExterior?: {
    shipId: {
      find(
        id: string,
      ):
        | { publishedExteriorAssetId: string; appearanceRevision: bigint }
        | null
        | undefined;
    };
  };
}
/** `trusted-prefab:<prefabId>:r<revision>` (prefab-ship-authority.ts `blueprintRevisionId`). */
const TRUSTED_PREFAB_BLUEPRINT = new RegExp(
  "^" +
    TRUSTED_PREFAB_BLUEPRINT_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
    "([a-z0-9][a-z0-9.-]{2,63}):r([0-9]{1,9})$",
);
/** The gun platform of the Federation is drawn from its own row. */
const isUnownedGameShip = (
  stored: { blueprintId: string; workspaceId?: string } | null | undefined,
) =>
  stored?.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE &&
  !stored.blueprintId.startsWith(
    `${TRUSTED_PREFAB_BLUEPRINT_PREFIX}${FED_SENTINEL.id}:`,
  );
/**
 * The public exterior of a perceived ship (wiki `Architecture/Visibility and Interest
 * Management`, hard rule 6). A game-owned ship built from a trusted developer prefab is named by
 * its blueprint pin only: `prefab:<prefabId>` plus the prefab document revision. Nothing from the
 * instance (layout document, rooms, modules, containers, items, crew, damage) is disclosed; the
 * client draws the exterior of the published developer prefab. Any other ship is "unpublished"
 * and is drawn as a marker.
 */
export function publishedShipExterior(
  db: ExteriorReadDatabase,
  shipId: string,
): { publishedExteriorAssetId: string; appearanceRevision: bigint } {
  const access = db.gameShipAccess.shipId.find(shipId),
    stored = db.constructionInstance.id.find(access?.instanceId ?? shipId);
  // A ship of nobody has no access row: the Watch's, or one from developer mode (#876).
  const instance =
    access || isWatchShip({ db }, shipId) || isUnownedGameShip(stored)
      ? stored
      : undefined;
  const match = instance
    ? TRUSTED_PREFAB_BLUEPRINT.exec(instance.blueprintId)
    : null;
  if (!match)
    return {
      publishedExteriorAssetId: UNPUBLISHED_EXTERIOR_ID,
      appearanceRevision: 0n,
    };
  const custom = db.shipExterior?.shipId.find(shipId);
  return custom
    ? {
        publishedExteriorAssetId: custom.publishedExteriorAssetId,
        appearanceRevision: custom.appearanceRevision,
      }
    : {
        publishedExteriorAssetId: prefabExteriorAssetId(match[1]),
        appearanceRevision: BigInt(match[2]),
      };
}
/**
 * Server work bound of one ship-contact evaluation: motion rows examined in the observer's nine
 * cells. It is far above any physical density (hulls cannot overlap) and it only bounds work: past
 * it the evaluation keeps what it has found (centre cell first) and always the observer's own
 * ship. It never returns nothing, and it is not a visibility cap (hard rule 5).
 */
export const SHIP_CONTACT_CANDIDATE_BUDGET = 4096;
const motionFields = {
  systemId: t.string(),
  cellX: t.i64(),
  cellY: t.i64(),
  x: t.f64(),
  y: t.f64(),
  vx: t.f64(),
  vy: t.f64(),
  heading: t.f64(),
  omega: t.f64(),
  serverTick: t.u64(),
};
export const visibleShipMotionProjection = t.row("SharedShipMotionProjection", {
  shipId: t.string().primaryKey(),
  ...motionFields,
});
export const visibleBodyMotionProjection = t.row("SharedBodyMotionProjection", {
  bodyId: t.string().primaryKey(),
  ...motionFields,
});
export const visibleShipDescriptionProjection = t.row(
  "SharedShipDescriptionProjection",
  {
    shipId: t.string().primaryKey(),
    publishedExteriorAssetId: t.string(),
    appearanceRevision: t.u64(),
    displayName: t.string(),
  },
);
export const visibleBodyDescriptionProjection = t.row(
  "SharedBodyDescriptionProjection",
  {
    bodyId: t.string().primaryKey(),
    kind: t.string(),
    appearance: t.string(),
    seed: t.u32(),
    radius: t.f64(),
    height: t.f64(),
    name: t.string(),
    starJson: t.string(),
  },
);
export const ownWorldAdmissionProjection = t.row("SharedAdmissionProjection", {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
  systemId: t.string(),
  revision: t.u64(),
});
import { rememberedAccess } from "./access-marks";
import { hasGameReadAccess } from "./game-read-access";
function limited<T>(rows: Iterable<T>, max: number): T[] | undefined {
  const result: T[] = [];
  for (const row of rows) {
    if (result.length === max) return undefined;
    result.push(row);
  }
  return result;
}
function game(ctx: SharedViewContext): boolean {
  // Views lack a wall clock. Existing admission expiry reducer removes expired
  // sessions; root must preserve that scheduler and additionally use auth.gameView.
  return hasGameReadAccess(
    ctx.db as unknown as Parameters<typeof hasGameReadAccess>[0],
    ctx.sender,
  );
}
/** With which ship the caller is in the world. */
function admission(ctx: SharedViewContext): AdmissionRow | undefined {
  if (!game(ctx)) return undefined;
  const row = rememberedAccess(ctx.db, ctx.sender, "admission", () =>
    findAdmission(ctx),
  );
  return row && ctx.db.worldSystem.id.find(row.systemId) ? row : undefined;
}
function findAdmission(ctx: SharedViewContext) {
  let row: AdmissionRow | null | undefined;
  const session = ctx.db.activeCharacterSession?.owner?.find(ctx.sender);
  if (session) {
    row = ctx.db.worldAdmission.characterId.find(session.characterId);
  } else {
    const rows = limited(ctx.db.worldAdmission.by_owner.filter(ctx.sender), 1);
    if (rows?.length !== 1) return undefined;
    row = rows[0];
    if (ctx.db.character.by_owner) {
      const active = activeCharacterFor(
        ctx.db as ActiveCharacterReadDb,
        ctx.sender,
      );
      if (!active || active.id !== row.characterId) return undefined;
    }
  }
  if (!row) return undefined;
  const actor = ctx.db.character.id.find(row.characterId);
  if (
    !row.owner.isEqual(ctx.sender) ||
    !actor?.connected ||
    !actor.owner.isEqual(ctx.sender) ||
    (actor.shipId !== row.shipId && !visitingFrom(ctx, actor, row))
  )
    return undefined;
  // The right of a guest aboard rests on rows of its own.
  const keep =
    !ctx.db.constructionLocation.characterId.find(actor.id) ||
    hasAcceptedAuthoredFlight(ctx, actor);
  return keep || acceptedPassengerAccess(ctx, actor.id).readInterior
    ? { shipId: row.shipId, value: row, keep }
    : undefined;
}
/** On a station the admission still names the ship they came from. */
const visitingFrom = (
  ctx: SharedViewContext,
  actor: { id: string; shipId: string },
  row: { shipId: string },
) => {
  const visit = ctx.db.stationVisit?.characterId.find(actor.id);
  return visit?.stationId === actor.shipId && visit.returnShipId === row.shipId;
};
/**
 * The admitted viewer's discovery centre: their EVA body while outside a ship (EVA milestone 1),
 * otherwise their ship. `center` stays the admitted ship's motion row (always visible to its own
 * character); `point` is where discovery is measured from.
 *
 * `seesShip` and `sees` are asked besides the distance: the walls of a station count (#797), and those of a
 * giant asteroid (#1752).
 *
 * In a view `point` reads the ship's exact position when it is used, and `cells` only its map cell.
 * Use `point` as late as possible: a view that used it runs again at every step of a flight.
 */
export function spaceObserver(ctx: SharedViewContext) {
  const admitted = admission(ctx);
  if (!admitted) return undefined;
  const center = shipMotionOf<ShipMotionRow>(ctx.db, admitted.shipId);
  if (!center || center.systemId !== admitted.systemId) return undefined;
  const eva = ctx.db.evaBody?.characterId.find(admitted.characterId);
  const visit = ctx.db.stationVisit?.characterId.find(admitted.characterId),
    host = visit && ctx.db.stationPlanHost?.stationId.find(visit.stationId);
  const outside = eva && eva.systemId === admitted.systemId ? eva : undefined,
    aboard = host?.systemId === admitted.systemId ? host : undefined,
    from = outside ?? aboard;
  /** Whose contacts the world step remembers. Nobody's while outside. */
  const observerId = outside
    ? undefined
    : aboard
      ? admitted.characterId
      : admitted.shipId;
  /** Inside a station only what its windows and open ways show; everywhere else all in range. */
  const sight =
    outside || !aboard
      ? undefined
      : sightFromStation(ctx.db as object, aboard, admitted.characterId);
  // From a ship down in its own hangar nobody sees space.
  const below = !from && shipsBelow(ctx.db).has(admitted.shipId);
  /** Nor who is inside a giant asteroid, from outside of it. */
  const past = sightPastGiants(
      ctx.db as object,
      admitted.systemId,
      () => from ?? center,
    ),
    seesShip = (ship: { shipId: string; x: number; y: number }) =>
      !below && (!sight || sight.ship(ship)) && (!past || past(ship)),
    sees = (at: { x: number; y: number }, reachM?: number) =>
      !below && (!sight || sight.thing(at, reachM)) && (!past || past(at)),
    named = () => sight?.named() ?? [];
  const cell = from ? undefined : placedCellOf(center);
  if (cell)
    return {
      admitted,
      center,
      observerId,
      fromShip: true,
      enclosed: undefined,
      seesShip,
      sees,
      named,
      get point() {
        return { x: center.x, y: center.y };
      },
      get cells() {
        return neighboringSpatialCells(cell());
      },
    };
  const { x, y } = from ?? center,
    point = { x, y };
  try {
    return {
      admitted,
      center,
      observerId,
      fromShip: !from,
      enclosed: sight?.enclosed,
      seesShip,
      sees,
      named,
      point,
      cells: neighboringSpatialCells(spatialCell(point)),
    };
  } catch {
    return undefined;
  }
}
const observer = spaceObserver;
const hangarShipIds = (ctx: SharedViewContext) => {
  const admitted = admission(ctx);
  return admitted ? shipsInHangarsOf(ctx.db, admitted.characterId) : [];
};
const sorted = (ids: Iterable<string>) =>
  [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
/** Caller-supplied SQL never participates in these authority predicates. */
function shipContacts(ctx: SharedViewContext): ShipMotionRow[] {
  const origin = observer(ctx);
  if (!origin) return [];
  const { systemId } = origin.admitted,
    // A station without ships nearby needs to hear about the first arrival,
    // not every pilot moving elsewhere in its system. Keep the same shared
    // candidate order and work bound as soon as any cell has a ship.
    empty =
      origin.enclosed?.() ||
      (!origin.fromShip &&
        origin.observerId !== undefined &&
        remembers(ctx.db) &&
        origin.cells.every(({ cellX, cellY }) => {
          for (const _ of shipMotionsAt(ctx.db, [
            systemId,
            BigInt(cellX),
            BigInt(cellY),
          ]))
            return false;
          return true;
        })),
    shared =
      !empty && remembers(ctx.db)
        ? shipsForViews<ShipMotionRow>(ctx.db, systemId)
        : undefined,
    center = shared?.of(origin.center.shipId) ?? origin.center,
    // Somebody aboard looks from their ship, whose motion was read for everybody already.
    point = origin.fromShip ? { x: center.x, y: center.y } : origin.point;
  const found = new Map<string, ShipMotionRow>();
  let examined = 0;
  // Centre cell first, so a work-bound overflow keeps the nearest contacts (never nothing).
  const [cx, cy] = [origin.cells[4].cellX, origin.cells[4].cellY];
  const cells = empty
    ? []
    : [...origin.cells].sort(
        (a, b) =>
          Math.abs(a.cellX - cx) +
          Math.abs(a.cellY - cy) -
          (Math.abs(b.cellX - cx) + Math.abs(b.cellY - cy)),
      );
  scan: for (const { cellX, cellY } of cells)
    for (const motion of shared?.at(cellX, cellY) ??
      shipMotionsAt(ctx.db, [systemId, BigInt(cellX), BigInt(cellY)])) {
      if (++examined > SHIP_CONTACT_CANDIDATE_BUDGET) break scan;
      if (motion.systemId !== origin.admitted.systemId) continue;
      try {
        if (withinSpaceDiscovery(point, motion) && origin.seesShip(motion))
          found.set(motion.shipId, motion);
      } catch {
        // An invalid row is skipped; it never blinds the observer to every other contact.
        continue;
      }
    }
  found.set(center.shipId, center);
  for (const id of hangarShipIds(ctx)) {
    const motion = !found.has(id) && shipMotionOf<ShipMotionRow>(ctx.db, id);
    if (motion && motion.systemId === systemId) found.set(id, motion);
  }
  return [...found.values()].sort((a, b) =>
    a.shipId < b.shipId ? -1 : a.shipId > b.shipId ? 1 : 0,
  );
}
const contactsFrom = (
  ctx: SharedViewContext,
  origin: NonNullable<ReturnType<typeof spaceObserver>>,
) =>
  origin.observerId === undefined
    ? undefined
    : rememberedContacts(ctx.db, origin.observerId, origin.admitted.systemId);
/**
 * Ids of the ships in `visible_ship_motion`, in the same order. Views that show something about
 * these ships other than their motion ask this: it changes only when a ship comes or goes.
 */
export function visibleShipIds(ctx: SharedViewContext): string[] {
  const origin = observer(ctx),
    ids = origin && contactsFrom(ctx, origin)?.ships();
  if (!origin || !ids) return shipContacts(ctx).map((m) => m.shipId);
  const more = [origin.center.shipId, ...hangarShipIds(ctx)];
  return more.every((id) => ids.includes(id)) ? ids : sorted([...ids, ...more]);
}
/** Of these, the ships whose public hatch state can be read. */
export function hatchShipIds(ctx: SharedViewContext): string[] {
  const origin = observer(ctx);
  if (!origin) return [];
  const near = contactsFrom(ctx, origin)?.near();
  if (near && near.length <= HATCH_SHIP_LIMIT) {
    const below = hangarShipIds(ctx);
    return below.every((id) => near.includes(id))
      ? near
      : sorted([...near, ...below]);
  }
  return shipContacts(ctx)
    .map((motion) => ({
      motion,
      distance: Math.hypot(
        motion.x - origin.point.x,
        motion.y - origin.point.y,
      ),
    }))
    .filter(
      (contact) =>
        Number.isFinite(contact.distance) && contact.distance <= HATCH_RANGE_M,
    )
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        a.motion.shipId.localeCompare(b.motion.shipId),
    )
    .slice(0, HATCH_SHIP_LIMIT)
    .map((contact) => contact.motion.shipId);
}
const HATCH_SHIP_LIMIT = 128;
type BodyContact = {
  readonly body: SystemBodyRow;
  readonly motion: BodyMotionRow | null | undefined;
};
function bodyContacts(ctx: SharedViewContext): BodyContact[] {
  const origin = observer(ctx);
  if (!origin) return [];
  const remembered = contactsFrom(ctx, origin)?.bodies();
  const found = new Map<string, BodyContact>();
  let examined = 0;
  for (const id of remembered ?? []) {
    const body = ctx.db.systemBody.id.find(id);
    // A drifting rock moves at every step, and its description does not need to know.
    if (body)
      found.set(id, {
        body,
        get motion() {
          return ctx.db.bodyWorldMotion.bodyId.find(id);
        },
      });
  }
  for (const cell of remembered ? [] : origin.cells)
    for (const motion of ctx.db.bodyWorldMotion.by_cell.filter([
      origin.admitted.systemId,
      BigInt(cell.cellX),
      BigInt(cell.cellY),
    ])) {
      if (++examined > SOLAR_SYSTEM_BODY_LIMIT) return [];
      const body = ctx.db.systemBody.id.find(motion.bodyId);
      if (
        !body ||
        body.systemId !== origin.admitted.systemId ||
        motion.systemId !== body.systemId
      )
        continue;
      try {
        if (
          withinSpaceDiscovery(origin.point, motion) &&
          origin.sees(motion, body.radius)
        )
          found.set(body.id, { body, motion });
      } catch {
        return [];
      }
    }
  const descriptions = limited(
    ctx.db.systemBody.by_system.filter(origin.admitted.systemId),
    SOLAR_SYSTEM_BODY_LIMIT,
  );
  if (!descriptions) return [];
  for (const body of descriptions)
    if (body.charted && body.systemId === origin.admitted.systemId) {
      const motion = ctx.db.bodyWorldMotion.bodyId.find(body.id);
      if (motion?.systemId === body.systemId)
        found.set(body.id, { body, motion });
    }
  return [...found.values()].sort((a, b) =>
    a.body.id < b.body.id ? -1 : a.body.id > b.body.id ? 1 : 0,
  );
}
function projectMotion(m: ShipMotionRow | BodyMotionRow) {
  return {
    systemId: m.systemId,
    cellX: m.cellX,
    cellY: m.cellY,
    x: m.x,
    y: m.y,
    vx: m.vx,
    vy: m.vy,
    heading: m.heading,
    omega: m.omega,
    serverTick: m.serverTick,
  };
}
export function visibleShipMotion(ctx: SharedViewContext) {
  return shipContacts(ctx).map((m) => ({
    shipId: m.shipId,
    ...projectMotion(m),
  }));
}
export function visibleShipDescriptions(
  ctx: SharedViewContext,
  resolve: PublishedExteriorResolver,
) {
  const ids = new Set(visibleShipIds(ctx));
  // The boards of a station name the ships at its berths, also those out of sight.
  for (const id of observer(ctx)?.named() ?? []) ids.add(id);
  return [...ids].flatMap((shipId) => {
    const ship = ctx.db.ship.id.find(shipId),
      asset = resolve(shipId);
    return ship && asset
      ? [
          {
            shipId,
            publishedExteriorAssetId: asset.publishedExteriorAssetId,
            appearanceRevision: asset.appearanceRevision,
            displayName: ship.name,
          },
        ]
      : [];
  });
}
/** Coarse thruster output of perceived ships: an engine plume is a public exterior effect. */
export const visibleShipExhaustProjection = t.row("SharedShipExhaust", {
  shipId: t.string().primaryKey(),
  /** Firing jets only: blueprint-derived flight source ids (`mount-<id>[#suffix]`), never a fitting UUID. */
  sources: t.array(t.string()),
  /** Achieved command of each of them, 1 to EXHAUST_LEVELS. */
  levels: t.array(t.u8()),
  /** Server-derived cruise or overload plume tint flag (no private pilot inputs). */
  redline: t.bool(),
});
type ExhaustContext = SharedViewContext & {
  db: {
    constructionFlightDirty: {
      shipId: { find(id: string): unknown };
      iter(): Iterable<{ shipId: string }>;
    };
  };
};
/**
 * Firing thrusters of every perceived ship, for remote plumes and RCS puffs (exterior only): the
 * ship, the blueprint mounts the jets belong to and a coarse achieved throttle. No fitting UUID,
 * power, fuel, damage or pilot data. Same perception as `visible_ship_motion`.
 *
 * One row for each ship: a ship that turns changes most of its jets in the same step, and every row
 * is compared, sent and announced on its own (#616).
 */
export function visibleShipExhaust(ctx: ExhaustContext): ShownExhaust[] {
  const ids = visibleShipIds(ctx);
  if (!ids.length) return [];
  // One ship: follow its own jets, even when every other ship fires.
  if (ids.length === 1) {
    const firing = shownExhaust(ctx.db, ids[0]!);
    return firing && !ctx.db.constructionFlightDirty.shipId.find(firing.shipId)
      ? [firing]
      : [];
  }
  const exhaustOf = exhaustForViews(ctx.db),
    firing = ids.flatMap((shipId) => exhaustOf(shipId) ?? []);
  // Whoever walks aboard makes their ship weigh itself again now and then. That is nothing to somebody
  // who sees no engine burn (#616).
  if (!firing.length) return firing;
  // Almost always empty, so it is one question for all ships instead of one for each.
  const compiling = new Set(
    [...ctx.db.constructionFlightDirty.iter()].map(({ shipId }) => shipId),
  );
  return firing.filter(({ shipId }) => !compiling.has(shipId));
}
export const visibleActuatorExhaustProjection = t.row(
  "SharedThrusterExhaustProjection",
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    sourceId: t.string(),
    /** 0..1 in steps of 1/EXHAUST_LEVELS. */
    throttle: t.f64(),
    redline: t.bool(),
  },
);
/** The same with a row for each jet, for pages that were opened before `visible_ship_exhaust`. */
export const visibleActuatorExhaust = (ctx: ExhaustContext) =>
  visibleShipExhaust(ctx).flatMap(({ shipId, sources, levels, redline }) =>
    sources.map((sourceId, i) => ({
      key: `${shipId}/${sourceId}`,
      shipId,
      sourceId,
      throttle: levels[i]! / EXHAUST_LEVELS,
      redline,
    })),
  );
export function visibleBodyMotion(ctx: SharedViewContext) {
  return bodyContacts(ctx).flatMap(({ body, motion }) =>
    motion ? [{ bodyId: body.id, ...projectMotion(motion) }] : [],
  );
}
export function visibleBodyDescriptions(ctx: SharedViewContext) {
  return bodyContacts(ctx).map(({ body }) => ({
    bodyId: body.id,
    kind: body.kind,
    appearance: body.appearance,
    seed: body.seed,
    radius: body.radius,
    height: body.height,
    name: body.name || "",
    starJson: body.starJson || "",
  }));
}
export function ownWorldAdmission(ctx: SharedViewContext) {
  const row = admission(ctx);
  return row
    ? [
        {
          characterId: row.characterId,
          shipId: row.shipId,
          systemId: row.systemId,
          revision: row.revision,
        },
      ]
    : [];
}
