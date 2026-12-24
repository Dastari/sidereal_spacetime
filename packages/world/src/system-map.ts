import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
import { rockInStation } from "./station-rocks";
import { bodiesChanged, placedCellOf } from "./ship-place";
import { activeCharacterFor } from "./active-character";
import { celestialAsset } from "@sidereal/content/celestial-assets";
import { publishZones } from "./zones";
import { spaceRegion } from "@sidereal/sim/space-background";
import {
  t,
  SenderError,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import {
  mapBodyName,
  mapBodyMetadata,
  MAP_WORKSPACE,
  newSystemMap,
  type MapBody,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { readSystemMap, generateMapFields } from "@sidereal/sim/system-map";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import {
  neighboringSpatialCells,
  withinSpaceDiscovery,
  spatialCell,
} from "@sidereal/sim/spatial-cells";
import { requireGrant, operation, receipt } from "./construction";
import { allShipMotions, shipMotionOf, shipMotionsIn } from "./ship-motion";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export const mapProjection = t.row("SystemMapProjection", {
  id: t.string().primaryKey(),
  revision: t.u64(),
  documentJson: t.string(),
  sourceFingerprint: t.string(),
});
export const mapShipProjection = t.row("MapShipProjection", {
  shipId: t.string().primaryKey(),
  systemId: t.string(),
  name: t.string(),
  x: t.f64(),
  y: t.f64(),
  heading: t.f64(),
  serverTick: t.u64(),
});
export const systemScapeProjection = t.row("SystemScapeProjection", {
  id: t.string().primaryKey(),
  backgroundId: t.string(),
  regionsJson: t.string(),
});
// Views have no clock. expireGrants materializes revocation on each authority
// tick; reducers additionally enforce exact expiry at command consumption.
function canRead(ctx: ReadContext) {
  return [...ctx.db.constructionGrant.by_principal.filter(ctx.sender)].some(
    (g) =>
      g.workspaceId === MAP_WORKSPACE &&
      g.capability === "draft.read" &&
      !g.revoked,
  );
}
function liveBodies(ctx: ReadContext, systemId: string): MapBody[] {
  return [...ctx.db.systemBody.by_system.filter(systemId)]
    .filter((b) => b.kind !== "asteroid")
    .map((b) => {
      const m = ctx.db.bodyWorldMotion.bodyId.find(b.id);
      if (!m || m.systemId !== systemId)
        throw Error("Missing celestial motion");
      return {
        ...mapBodyMetadata(b.id),
        appearance: b.appearance,
        seed: b.seed,
        id: b.id,
        name: mapBodyName(b.id, b.authoredKey),
        kind: b.kind,
        radius: b.radius,
        x: m.x,
        y: m.y,
        height: b.height,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
function sourceFingerprint(ctx: ReadContext, systemId: string) {
  return constructionHash(JSON.stringify(liveBodies(ctx, systemId)));
}
function projection(ctx: ReadContext, id: string) {
  const stored = ctx.db.systemMapDefinition.id.find(id),
    bodies = liveBodies(ctx, id);
  const doc: SystemMapDocument = stored
    ? JSON.parse(stored.documentJson)
    : { ...newSystemMap(id, bodies), name: "Bosona system" };
  doc.bodies = bodies.map((b) => ({
    ...b,
    name: doc.bodies.find((old) => old.id === b.id)?.name ?? b.name,
    parentId:
      doc.bodies.find((old) => old.id === b.id)?.parentId === undefined
        ? b.parentId
        : doc.bodies.find((old) => old.id === b.id)!.parentId,
  }));
  return {
    id,
    revision: stored?.revision ?? 0n,
    documentJson: JSON.stringify(doc),
    sourceFingerprint: sourceFingerprint(ctx, id),
  };
}
export function ownMaps(ctx: ReadContext) {
  if (!canRead(ctx)) return [];
  return [...ctx.db.worldSystem.iter()].map((s) => projection(ctx, s.id));
}
export function ownMapShips(ctx: ReadContext) {
  if (!canRead(ctx)) return [];
  return [...allShipMotions(ctx.db)].map((s) => ({
    shipId: s.shipId,
    systemId: s.systemId,
    name: ctx.db.ship.id.find(s.shipId)?.name ?? "Ship",
    x: s.x,
    y: s.y,
    heading: s.heading,
    serverTick: s.serverTick,
  }));
}
function activeAdmissions(ctx: ReadContext) {
  const session = ctx.db.activeCharacterSession?.owner?.find(ctx.sender);
  if (session) {
    const row = ctx.db.worldAdmission.characterId.find(session.characterId);
    return row ? [row] : [];
  }
  if (ctx.db.character?.by_owner) {
    const active = activeCharacterFor(ctx.db, ctx.sender);
    if (!active) return [];
    const row = ctx.db.worldAdmission.characterId.find(active.id);
    return row ? [row] : [];
  }
  return [...ctx.db.worldAdmission.by_owner.filter(ctx.sender)];
}
// The original shared system predates editable system maps. Publish only
// presentation geometry, never seed bodies or undiscovered contacts.
const starterScape = {
  id: SHARED_SYSTEM_SEED.systemId,
  backgroundId: "orion-veil",
  regionsJson: JSON.stringify({
    center: { x: -15000120, y: 210, height: 0 },
    radius: 76000000,
    feather: 2000000,
    backgroundId: "orion-veil",
    fields: [
      {
        id: "orion-bank",
        shape: "ellipsoid",
        x: 2000,
        y: 0,
        height: 0,
        width: 1800,
        length: 1200,
        depth: 480,
        feather: 175,
        vertices: [],
        backgroundId: "veil-expanse",
      },
    ],
  }),
};
export function admittedSystemScapes(ctx: ReadContext) {
  const ids = new Set<string>();
  for (const a of activeAdmissions(ctx)) {
    const actor = ctx.db.character.id.find(a.characterId),
      ship = shipMotionOf(ctx.db, a.shipId);
    if (
      actor?.connected &&
      actor.owner.isEqual(ctx.sender) &&
      actor.shipId === a.shipId &&
      ship?.systemId === a.systemId
    )
      ids.add(a.systemId);
  }
  return [...ids].flatMap((id) => {
    const row = ctx.db.systemMapDefinition.id.find(id);
    if (!row) return id === starterScape.id ? [starterScape] : [];
    const doc = JSON.parse(row.documentJson) as SystemMapDocument;
    // Geometry and public presentation only: no resources, body roster or edit history.
    return [
      {
        id,
        backgroundId: doc.backgroundId,
        regionsJson: JSON.stringify(spaceRegion(doc)),
      },
    ];
  });
}

/** The rocks of all fields of this map, in place of those that were there. */
export function writeMapFields(
  ctx: Context,
  doc: SystemMapDocument,
  population = generateMapFields(doc),
) {
  for (const row of ctx.db.fieldAsteroid.by_system.filter(doc.id))
    ctx.db.fieldAsteroid.id.delete(row.id);
  for (const rock of population) {
    const cell = spatialCell(rock);
    ctx.db.fieldAsteroid.insert({
      id: `${doc.id}:${rock.id}`,
      systemId: doc.id,
      fieldId: rock.fieldId,
      x: rock.x,
      y: rock.y,
      height: rock.height,
      radius: rock.radius,
      seed: rock.seed,
      resourcesJson: JSON.stringify(rock.resources),
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
    });
  }
}
export function applySystemMap(
  ctx: Context,
  args: {
    documentJson: string;
    expectedRevision: bigint;
    sourceFingerprint: string;
    operationId: string;
  },
) {
  requireGrant(ctx, MAP_WORKSPACE, "draft.read");
  requireGrant(ctx, MAP_WORKSPACE, "draft.write");
  let doc: SystemMapDocument;
  try {
    doc = readSystemMap(args.documentJson);
  } catch (e) {
    throw new SenderError(String(e));
  }
  const old = ctx.db.systemMapDefinition.id.find(doc.id),
    system = ctx.db.worldSystem.id.find(doc.id);
  const op = operation(
    ctx,
    args.operationId,
    {
      kind: "apply-system-map",
      ...args,
      expectedRevision: args.expectedRevision.toString(),
    },
    args.expectedRevision,
    old?.revision ?? 0n,
  );
  if (op.replay) return;
  const bodies = liveBodies(ctx, doc.id);
  if (sourceFingerprint(ctx, doc.id) !== args.sourceFingerprint)
    throw new SenderError("Celestial chart changed; reload the current map");
  if (
    bodies.length !== doc.bodies.length ||
    doc.bodies.some(
      (b) => !bodies.some((old) => old.id === b.id && old.kind === b.kind),
    )
  )
    throw new SenderError(
      "Celestial identity and type must match the live chart",
    );
  if (!system && [...ctx.db.worldSystem.iter()].length >= 32)
    throw new SenderError("System budget exceeded");
  const ships = [...shipMotionsIn(ctx.db, doc.id)];
  for (const b of doc.bodies) {
    const prior = bodies.find((p) => p.id === b.id)!;
    const appearance = b.appearance ?? prior.appearance;
    const asset = appearance ? celestialAsset(appearance) : undefined;
    if (appearance !== prior.appearance && !asset)
      throw new SenderError("Choose an approved Genesis asset");
    if (asset && (b.kind === "star") !== (asset.kind === "star"))
      throw new SenderError("Genesis asset must match the celestial type");
    if (asset?.kind === "star" && b.seed !== undefined && b.seed !== asset.seed)
      throw new SenderError(
        "The authored star uses its fixed composition seed",
      );
    if (
      prior.x === b.x &&
      prior.y === b.y &&
      prior.height === b.height &&
      b.radius <= prior.radius
    )
      continue;
    if (
      ships.some(
        (s) => Math.hypot(s.x - b.x, s.y - b.y, b.height) < b.radius + 100,
      )
    )
      throw new SenderError("Celestial edit overlaps a live ship safety area");
  }
  if ([...ctx.db.systemMapEdit.by_system.filter(doc.id)].length >= 128)
    throw new SenderError(
      "System edit history full; operator archival required",
    );
  const beforeJson = system ? projection(ctx, doc.id).documentJson : "";
  const population = generateMapFields(doc);
  for (const rock of population)
    if (
      ships.some(
        (s) =>
          Math.hypot(s.x - rock.x, s.y - rock.y, rock.height) <
          rock.radius + 100,
      )
    )
      throw new SenderError("Asteroid field overlaps a live ship safety area");
  if (!system)
    ctx.db.worldSystem.insert({
      id: doc.id,
      seedRevision: 0n,
      seedSha256: "map-authored",
      migrationRevision: 0n,
      lastSimulationTick: 0n,
    });
  for (const b of doc.bodies) {
    const row = ctx.db.systemBody.id.find(b.id)!,
      motion = ctx.db.bodyWorldMotion.bodyId.find(b.id)!,
      cell = spatialCell(b);
    ctx.db.worldDrift.id.delete(b.id);
    ctx.db.systemBody.id.update({
      ...row,
      height: b.height,
      radius: b.radius,
      appearance: b.appearance ?? row.appearance,
      seed: b.seed ?? row.seed,
    });
    ctx.db.bodyWorldMotion.bodyId.update({
      ...motion,
      x: b.x,
      y: b.y,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
    });
  }
  bodiesChanged(ctx.db);
  writeMapFields(ctx, doc, population);
  const revision = (old?.revision ?? 0n) + 1n,
    row = { id: doc.id, revision, documentJson: JSON.stringify(doc) };
  if (old) ctx.db.systemMapDefinition.id.update(row);
  else ctx.db.systemMapDefinition.insert(row);
  publishZones(ctx, doc, revision);
  ctx.db.systemMapEdit.insert({
    id: op.key,
    systemId: doc.id,
    principal: ctx.sender,
    revision,
    beforeJson,
    afterJson: row.documentJson,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  receipt(ctx, op.key, op.request, doc.id, revision);
}

export const nearbyFieldProjection = t.row("NearbyFieldAsteroid", {
  id: t.string().primaryKey(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  height: t.f64(),
  radius: t.f64(),
  seed: t.u32(),
});
/** Resource occurrences remain private until a future scanning/mining permission contract. */
export function nearbyFieldAsteroids(ctx: ReadContext) {
  const result: {
    id: string;
    systemId: string;
    x: number;
    y: number;
    height: number;
    radius: number;
    seed: number;
  }[] = [];
  for (const admission of activeAdmissions(ctx)) {
    const actor = ctx.db.character.id.find(admission.characterId),
      ship = shipMotionOf(ctx.db, admission.shipId);
    if (
      !actor?.connected ||
      actor.shipId !== admission.shipId ||
      !actor.owner.isEqual(ctx.sender) ||
      !ship ||
      ship.systemId !== admission.systemId
    )
      continue;
    const inStation = rockInStation(ctx.db, ctx.sender, ship.systemId);
    // In a view the cell is known without the position, which is read only near a rock.
    for (const cell of neighboringSpatialCells(
      placedCellOf(ship)?.() ?? spatialCell(ship),
    ))
      for (const rock of ctx.db.fieldAsteroid.by_cell.filter([
        ship.systemId,
        BigInt(cell.cellX),
        BigInt(cell.cellY),
      ])) {
        if (withinSpaceDiscovery(ship, rock) && !inStation(rock))
          result.push({
            id: rock.id,
            systemId: rock.systemId,
            x: rock.x,
            y: rock.y,
            height: rock.height,
            radius: rock.radius,
            seed: rock.seed,
          });
      }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 128);
}
