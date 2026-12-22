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
import { HATCH_RANGE_M, placedCellOf, rememberedContacts } from "./ship-place";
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
          ): { systemId: string; x: number; y: number } | null | undefined;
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
      find(id: string): { blueprintId: string } | null | undefined;
    };
  };
}
/** `trusted-prefab:<prefabId>:r<revision>` (prefab-ship-authority.ts `blueprintRevisionId`). */
const TRUSTED_PREFAB_BLUEPRINT = new RegExp(
  "^" +
    TRUSTED_PREFAB_BLUEPRINT_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
    "([a-z0-9][a-z0-9.-]{2,63}):r([0-9]{1,9})$",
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
  const access = db.gameShipAccess.shipId.find(shipId);
  const instance = access
    ? db.constructionInstance.id.find(access.instanceId)
    : undefined;
  const match = instance
    ? TRUSTED_PREFAB_BLUEPRINT.exec(instance.blueprintId)
    : null;
  return match
    ? {
        publishedExteriorAssetId: prefabExteriorAssetId(match[1]),
        appearanceRevision: BigInt(match[2]),
      }
    : {
        publishedExteriorAssetId: UNPUBLISHED_EXTERIOR_ID,
        appearanceRevision: 0n,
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
  },
);
export const ownWorldAdmissionProjection = t.row("SharedAdmissionProjection", {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
  systemId: t.string(),
  revision: t.u64(),
});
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
  return (
    !ctx.db.retiredIdentity.source.find(ctx.sender) &&
    !!limited(ctx.db.authSession.by_owner.filter(ctx.sender), 64)?.some(
      (s) => s.game,
    )
  );
}
function admission(ctx: SharedViewContext): AdmissionRow | undefined {
  if (!game(ctx)) return undefined;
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
    (actor.shipId !== row.shipId && !visitingFrom(ctx, actor, row)) ||
    (ctx.db.constructionLocation.characterId.find(actor.id) &&
      !hasAcceptedAuthoredFlight(ctx, actor) &&
      !acceptedPassengerAccess(ctx, actor.id).readInterior) ||
    !ctx.db.worldSystem.id.find(row.systemId)
  )
    return undefined;
  return row;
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
 * In a view `point` reads the ship's exact position when it is used, and `cells` only its map cell.
 * Use `point` as late as possible: a view that used it runs again at every step of a flight.
 */
export function spaceObserver(ctx: SharedViewContext) {
  const admitted = admission(ctx);
  if (!admitted) return undefined;
  const center = ctx.db.shipWorldMotion.shipId.find(admitted.shipId);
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
      ? visit!.stationId
      : admitted.shipId;
  const cell = from ? undefined : placedCellOf(center);
  if (cell)
    return {
      admitted,
      center,
      observerId,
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
      point,
      cells: neighboringSpatialCells(spatialCell(point)),
    };
  } catch {
    return undefined;
  }
}
const observer = spaceObserver;
/** Caller-supplied SQL never participates in these authority predicates. */
function shipContacts(ctx: SharedViewContext): ShipMotionRow[] {
  const origin = observer(ctx);
  if (!origin) return [];
  const found = new Map<string, ShipMotionRow>();
  let examined = 0;
  // Centre cell first, so a work-bound overflow keeps the nearest contacts (never nothing).
  const [cx, cy] = [origin.cells[4].cellX, origin.cells[4].cellY];
  const cells = [...origin.cells].sort(
    (a, b) =>
      Math.abs(a.cellX - cx) +
      Math.abs(a.cellY - cy) -
      (Math.abs(b.cellX - cx) + Math.abs(b.cellY - cy)),
  );
  scan: for (const cell of cells)
    for (const motion of ctx.db.shipWorldMotion.by_cell.filter([
      origin.admitted.systemId,
      BigInt(cell.cellX),
      BigInt(cell.cellY),
    ])) {
      if (++examined > SHIP_CONTACT_CANDIDATE_BUDGET) break scan;
      if (motion.systemId !== origin.admitted.systemId) continue;
      try {
        if (withinSpaceDiscovery(origin.point, motion))
          found.set(motion.shipId, motion);
      } catch {
        // An invalid row is skipped; it never blinds the observer to every other contact.
        continue;
      }
    }
  found.set(origin.center.shipId, origin.center);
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
  const own = origin.center.shipId;
  return ids.includes(own)
    ? ids
    : [...ids, own].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
/** Of these, the ships whose public hatch state can be read. */
export function hatchShipIds(ctx: SharedViewContext): string[] {
  const origin = observer(ctx);
  if (!origin) return [];
  const near = contactsFrom(ctx, origin)?.near();
  if (near && near.length <= HATCH_SHIP_LIMIT) return near;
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
        if (withinSpaceDiscovery(origin.point, motion))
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
  return visibleShipIds(ctx).flatMap((shipId) => {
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
export const visibleActuatorExhaustProjection = t.row(
  "SharedThrusterExhaustProjection",
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    /** Blueprint-derived flight source id (`mount-<id>[#suffix]`), never a fitting UUID. */
    sourceId: t.string(),
    /** Achieved command 0..1 in steps of 1/EXHAUST_THROTTLE_STEPS; only firing jets. */
    throttle: t.f64(),
  },
);
export const EXHAUST_THROTTLE_STEPS = 16;
export interface ExhaustReadDatabase {
  constructionFlightCompiled: {
    shipId: {
      find(
        id: string,
      ): { status: string; actuatorsJson: string } | null | undefined;
    };
  };
  constructionFlightDirty: { shipId: { find(id: string): unknown } };
  actuatorOutput: {
    id: { find(id: string): { throttle: number } | null | undefined };
  };
}
/** Prefab flight source ids only (published blueprint mounts); anything else is withheld. */
const PREFAB_FLIGHT_SOURCE =
  /^mount-[A-Za-z0-9][A-Za-z0-9._-]{0,63}(#[A-Za-z0-9._-]{1,32})?$/;
const EXHAUST_SOURCES = new Map<
  string,
  { json: string; sources: { id: string; sourceId: string }[] }
>();
export function exhaustSources(shipId: string, json: string) {
  const cached = EXHAUST_SOURCES.get(shipId);
  if (cached?.json === json) return cached.sources;
  let sources: { id: string; sourceId: string }[] = [];
  try {
    const parsed = JSON.parse(json) as unknown;
    // Prefab placed objects are `<shipId>:<sourceId>`; only the blueprint source id is disclosed.
    const prefix = shipId + ":";
    if (Array.isArray(parsed) && parsed.length <= 256)
      sources = parsed.flatMap(
        (a: { id?: unknown; placedObjectId?: unknown }) => {
          if (
            typeof a?.id !== "string" ||
            typeof a.placedObjectId !== "string" ||
            !a.placedObjectId.startsWith(prefix)
          )
            return [];
          const sourceId = a.placedObjectId.slice(prefix.length);
          return PREFAB_FLIGHT_SOURCE.test(sourceId)
            ? [{ id: a.id, sourceId }]
            : [];
        },
      );
  } catch {
    sources = [];
  }
  if (EXHAUST_SOURCES.size >= 256) EXHAUST_SOURCES.clear();
  EXHAUST_SOURCES.set(shipId, { json, sources });
  return sources;
}
/**
 * Firing thrusters of every perceived ship, for remote plumes and RCS puffs (exterior only): the
 * ship, the blueprint mount the jet belongs to and a coarse achieved throttle. No fitting UUID,
 * power, fuel, damage or pilot data. Same perception as `visible_ship_motion`.
 */
export function visibleActuatorExhaust(
  ctx: SharedViewContext & { db: ExhaustReadDatabase },
) {
  const out: {
    key: string;
    shipId: string;
    sourceId: string;
    throttle: number;
  }[] = [];
  for (const shipId of visibleShipIds(ctx)) {
    if (ctx.db.constructionFlightDirty.shipId.find(shipId)) continue;
    const compiled = ctx.db.constructionFlightCompiled.shipId.find(shipId);
    if (compiled?.status !== "ready") continue;
    for (const s of exhaustSources(shipId, compiled.actuatorsJson)) {
      const raw =
        ctx.db.actuatorOutput.id.find(`${shipId}:${s.id}`)?.throttle ?? 0;
      const throttle =
        Math.round(
          Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0)) *
            EXHAUST_THROTTLE_STEPS,
        ) / EXHAUST_THROTTLE_STEPS;
      if (throttle > 0)
        out.push({
          key: `${shipId}/${s.sourceId}`,
          shipId,
          sourceId: s.sourceId,
          throttle,
        });
    }
  }
  return out;
}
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
