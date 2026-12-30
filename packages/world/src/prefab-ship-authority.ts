/**
 * Trusted prefab ship installation (SHIPS-PREFABS). No reducer registration: callers are
 * operator reducers (SHIPS-REMOVAL `operator_assign_prefab_ship` via `prefabSpawnerFor`) or
 * smoke-only modules, and they own authorisation.
 *
 * In one transaction it installs a complete ship owned by the character's account from a
 * developer prefab (grammar data -> construction document -> instance -> dormant flight ->
 * activation). Boarding the EXISTING character is optional for an additive fleet install. It never creates a
 * character, personal kit or starter receipt and never writes map state.
 */
import { updatePart } from "./ship-parts-kept";
import { saveCharacter } from "./character-place";
import { saveShipMotion } from "./ship-place";
import { insertInstance } from "./construction-instance-head";
import { recordSpawn } from "./lifecycle";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import {
  FED_SENTINEL,
  prefabById,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import { planConstructionInstance } from "@sidereal/sim/construction-instance";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import {
  planPrefabConstructionFlight,
  prefabDocumentOf,
  prefabFlightModelFor,
  sharedPrefabFlightModel,
} from "@sidereal/sim/prefab-flight";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import {
  prefabPilotPose,
  qualifyPilotGeometry,
} from "@sidereal/sim/construction-pilot";
import { TRUSTED_PREFAB_BLUEPRINT_PREFIX } from "@sidereal/sim/game-ship-access";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { ensureCanonicalSystem, reserveBerth } from "./shared-world";
import { constructionCollision, installDoors } from "./construction-doors";
import { insertQualifiedFlightPlan } from "./construction-flight-writer";
import { compileShipFlight } from "./construction-flight-compilation";
import { readConstructionFlightInput } from "./construction-flight-input";
import { resolveShipFlightDefinition } from "./construction-flight-resolver";
import {
  commitFlightCharacter,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import { installPrefabPower } from "./ship-power";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { wakeShip } from "./ship-rest";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
export type PrefabCharacterRow = NonNullable<
  ReturnType<Context["db"]["character"]["id"]["find"]>
>;

/** Where the new ship appears: a reserved berth, or explicit world XY metres and heading. */
export type PrefabShipPose =
  | { kind: "berth"; starterPort?: "keystone" | "nelcynda" }
  | { kind: "at"; systemId: string; x: number; y: number; heading: number };

export interface PrefabShipRequest {
  prefabId: string;
  pose: PrefabShipPose;
  /** Gameplay ship name; defaults to the prefab name. */
  name?: string;
}

/** Walking support on prefab decks: native floor top (6/32 m above the deck datum). */
const PREFAB_STANDING_HEIGHT = 0.1875;

const documentOf = (
  prefab: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) => JSON.stringify(prefabConstructionDocument(prefab, catalog));
const templateOf = (
  prefab: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  document = documentOf(prefab, catalog),
) => ({
  prefab,
  catalogRevision: catalog.revision,
  blueprintRevisionId: `${TRUSTED_PREFAB_BLUEPRINT_PREFIX}${prefab.id}:r${prefab.revision}`,
  snapshot: compileConstruction(document),
});
export type TrustedPrefabTemplate = Readonly<ReturnType<typeof templateOf>>;

/**
 * Templates this module already derived and checked. Prefabs and catalogues are constants of the
 * module, so the same two objects always give the same template: a ship is checked once after a
 * publish, not once per placed ship. Another catalogue replaces the entry.
 */
const TEMPLATES = new WeakMap<
  ShipPrefabDocumentV1,
  { catalog: PrefabComponentCatalog; template: TrustedPrefabTemplate }
>();

/** Canonical construction document and blueprint identity for a prefab document. */
export function trustedPrefabTemplateFor(
  prefab: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): TrustedPrefabTemplate {
  const known = TEMPLATES.get(prefab);
  if (known?.catalog === catalog) return known.template;
  const template = Object.freeze(templateOf(prefab, catalog));
  TEMPLATES.set(prefab, { catalog, template });
  return template;
}

/** Canonical construction document and blueprint identity for a developer prefab. */
export function trustedPrefabTemplate(prefabId: string) {
  const prefab = prefabById(prefabId);
  if (!prefab) throw Error("Unknown prefab ship " + prefabId);
  return trustedPrefabTemplateFor(prefab, defaultPrefabComponentCatalog());
}

const planOf = (
  template: TrustedPrefabTemplate,
  allocate: Parameters<typeof planConstructionInstance>[2],
) =>
  planConstructionInstance(
    template.snapshot,
    {
      blueprintRevisionId: template.blueprintRevisionId,
      expectedBlueprintSha256: template.snapshot.sha256,
      sourceDeckId: PREFAB_DECK_ID,
      bodyRadiusM: 0.3,
      bodyHeightM: 1.8,
      perimeterHalfWidthM: 0,
      partitionHalfWidthM: 0,
      objectCollisionBindings: [],
    },
    allocate,
  );

/** What the first ship of a design needs and the next ones find at hand, in the order of a placing.
 * Each part leaves its result in the memory of the module and writes no row. */
function* designParts(prefab: ShipPrefabDocumentV1): Generator<void> {
  const catalog = defaultPrefabComponentCatalog();
  if (TEMPLATES.get(prefab)?.catalog !== catalog) {
    const document = documentOf(prefab, catalog);
    yield;
    const template = Object.freeze(templateOf(prefab, catalog, document));
    TEMPLATES.set(prefab, { catalog, template });
    yield;
  }
  const template = trustedPrefabTemplateFor(prefab, catalog),
    { canonical } = template.snapshot;
  let id = 0;
  // Made-up numbers: this plan is thrown away.
  planOf(
    template,
    () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`,
  );
  yield;
  sharedPrefabFlightModel(canonical);
  yield;
  const { document } = prefabDocumentOf(canonical);
  shipLogicModel(document, catalog);
  prefabEvaModel(document, catalog);
}
const preparing = new WeakMap<ShipPrefabDocumentV1, Generator<void>>();
/**
 * For a ship that the world step itself places: does one part of the work for its design and says
 * whether all of it is done. The first ship of a design after a publish otherwise costs a quarter of
 * a second and more in one step, and everybody in the world waits that long (#616).
 */
export function prepareShipDesign(prefabId: string): boolean {
  const prefab = prefabById(prefabId);
  if (!prefab) throw Error("Unknown prefab ship " + prefabId);
  const parts = preparing.get(prefab) ?? designParts(prefab);
  preparing.set(prefab, parts);
  return !!parts.next().done;
}

/**
 * Trusted-caller options. `operator_upgrade_prefab_ship` reinstalls a ship in place: it reuses
 * the ship/instance and deck ids (`reuseIds`, allocated first, in that order) and installs the
 * new source at the next instance revision, so revision-keyed caches never see the old layout.
 * Tests and legacy rehearsals pass an explicit `template` (an earlier pinned revision).
 */
export interface PrefabInstallOptions {
  template?: TrustedPrefabTemplate;
  reuseIds?: readonly string[];
  instanceRevision?: bigint;
  /** Fleet installation preserves the occupied ship, input lease and admission. */
  boardActor?: boolean;
  /** Developer mode may put a ship of any design somewhere that belongs to nobody (#876). */
  unowned?: boolean;
  /** Trusted upgrade only: matching source devices retain their fitting/station UUIDs. */
  flightIdentityBySource?: ReadonlyMap<string, string>;
  /** A shipyard changes this ship (ship-build.ts): new tanks and batteries come empty. */
  refit?: boolean;
}

/** Install and board. Throws (rolling back the transaction) on any failed precondition. */
export function installPrefabShip(
  ctx: Context,
  actor: PrefabCharacterRow | undefined,
  request: PrefabShipRequest,
  options: PrefabInstallOptions = {},
): { shipId: string; deckId: string } {
  const template = options.template ?? trustedPrefabTemplate(request.prefabId);
  if (template.prefab.id !== request.prefabId)
    throw Error("Prefab template does not match the request");
  if (
    template.prefab.decks.length !== 1 ||
    template.prefab.decks[0]?.index !== 0
  )
    throw Error(
      "Live prefab ship installation requires a single-deck launch ship",
    );
  const revision = options.instanceRevision ?? 1n;
  if (revision < 1n) throw Error("Positive instance revision required");
  const seeds = [...(options.reuseIds ?? [])];
  // An uncrewed station or patrol ship belongs to the authority and has no
  // character, player grants, admission, helm lease or personal storage.
  if (
    !actor &&
    (options.boardActor !== false ||
      (!options.unowned &&
        ![FED_SENTINEL, ...WATCH_SHIPS].some(
          ({ id }) => id === request.prefabId,
        )))
  )
    throw Error("Invalid uncrewed platform");
  const owner = actor?.owner ?? ctx.databaseIdentity;
  // Every writer below acts for the character's account, not the operator.
  const ownerCtx = new Proxy(ctx, {
    get(target, key) {
      if (key === "sender") return owner;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as Context;
  const taken = (id: string) =>
    !!(
      ctx.db.character.id.find(id) ||
      ctx.db.ship.id.find(id) ||
      ctx.db.station.id.find(id) ||
      ctx.db.inventoryItem.id.find(id) ||
      ctx.db.inventoryContainer.id.find(id) ||
      ctx.db.interactionObject.id.find(id) ||
      ctx.db.constructionInstance.id.find(id) ||
      ctx.db.constructionDeck.id.find(id) ||
      ctx.db.constructionFlightFitting.id.find(id)
    );
  const allocate = () => {
    const seed = seeds.shift();
    if (seed !== undefined) {
      if (taken(seed)) throw Error("Reused prefab identity still allocated");
      return seed;
    }
    for (let i = 0; i < 8; i++) {
      const id = ctx.newUuidV4().toString();
      if (!taken(id)) return id;
    }
    throw Error("Prefab identity allocation failed");
  };
  const plan = planOf(template, allocate);
  const shipId = plan.instanceId;
  const name =
    (request.name ?? template.prefab.name).trim().slice(0, 40) ||
    template.prefab.name;
  const documentJson = JSON.stringify(plan.document);
  insertInstance(ctx, {
    id: shipId,
    owner,
    workspaceId: GAME_OWNED_TEMPLATE_NAMESPACE,
    blueprintId: plan.blueprintRevisionId,
    blueprintSha256: plan.blueprintSha256,
    name,
    revision,
    documentJson,
    idMapJson: JSON.stringify(plan.mappings),
    spawnDeckId: plan.spawn.deckId,
    spawnX: plan.spawn.positionM[0],
    spawnY: plan.spawn.positionM[1],
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  for (const deck of plan.document.layout.decks) {
    const source = plan.mappings.decks.find((m) => m.instanceId === deck.id);
    if (!source) throw Error("Prefab source deck mapping missing");
    ctx.db.constructionDeck.insert({
      id: deck.id,
      instanceId: shipId,
      sourceDeckId: source.sourceId,
      name: deck.name,
      elevation: deck.elevation / 32,
      ceiling: deck.ceiling / 32,
    });
  }
  installDoors(ctx, shipId, plan.document);
  // A reused identity (operator upgrade) is an update of the same ship, never a second creation.
  recordSpawn(
    ctx,
    {
      objectId: shipId,
      objectKind: "ship",
      definitionRef: plan.blueprintRevisionId,
      frameId: shipId,
    },
    { causationId: `prefab:${shipId}@${revision}` },
    {
      prefabId: request.prefabId,
      instanceRevision: Number(revision),
      decks: plan.document.layout.decks.length,
      ...(actor ? { characterId: actor.id } : {}),
    },
  );

  // Placement: a berth sized for this hull, or the caller's explicit pose.
  const model = prefabFlightModelFor(
    `${shipId}:${plan.blueprintSha256}`,
    documentJson,
  );
  const system = ensureCanonicalSystem(ctx.db);
  const serverTick = ctx.timestamp.microsSinceUnixEpoch / 50_000n;
  const placement =
    request.pose.kind === "berth"
      ? {
          systemId: system.id,
          ...reserveBerth(
            ctx.db,
            system.id,
            model.hull.radius + model.hull.halfLength,
            owner,
            request.pose.starterPort,
          ),
          serverTick,
        }
      : {
          systemId: request.pose.systemId,
          x: request.pose.x,
          y: request.pose.y,
          serverTick,
        };
  const flight = planPrefabConstructionFlight(
    {
      id: shipId,
      revision,
      blueprintSha256: plan.blueprintSha256,
      documentJson,
      spawnDeckId: plan.spawn.deckId,
      name,
    },
    placement,
    (sourceDeviceId) => {
      const retained =
        sourceDeviceId && options.flightIdentityBySource?.get(sourceDeviceId);
      if (!retained) return allocate();
      if (taken(retained))
        throw Error("Retained flight identity still allocated");
      return retained;
    },
  );
  insertQualifiedFlightPlan(ownerCtx, flight);
  const ship = ctx.db.ship.id.find(shipId)!;
  const heading = request.pose.kind === "at" ? request.pose.heading : 0;
  ctx.db.ship.id.update({ ...ship, name, heading });
  if (heading) {
    const motion = shipMotionOf(ctx.db, shipId)!;
    saveShipMotion(ctx.db, { ...motion, heading });
  }

  installPrefabPower(ctx, shipId, options.refit ? "refit" : "issue");

  // Activation: the same compile -> dormant -> pilot geometry -> active sequence as the starter.
  const binding = ctx.db.constructionFlightBinding.shipId.find(shipId);
  const instance = ctx.db.constructionInstance.id.find(shipId)!;
  const station = ctx.db.station.id.find(flight.station.id);
  const mapping = ctx.db.constructionFlightStation.stationId.find(
    flight.station.id,
  );
  if (
    !binding ||
    !station ||
    !mapping ||
    binding.lifecycle !== "installed-dormant" ||
    station.occupantId ||
    station.operational
  )
    throw Error("Complete empty dormant prefab flight required");
  compileShipFlight(ctx.db, shipId, (id) =>
    readConstructionFlightInput(ctx, id),
  );
  const definition = resolveShipFlightDefinition(
    {
      binding: () => binding,
      constructionInstanceExists: () => true,
      currentInstanceRevision: () => instance.revision,
      fittings: (id) => ctx.db.constructionFlightFitting.by_ship.filter(id),
      compiled: (id) => ctx.db.constructionFlightCompiled.shipId.find(id),
      dirty: (id) => !!ctx.db.constructionFlightDirty.shipId.find(id),
    },
    shipId,
  );
  if (definition.status !== "dormant")
    throw Error("Prefab flight definition required: " + definition.reason);
  qualifyPilotGeometry({
    instance,
    frame: constructionCollision(ctx, instance, binding.deckId),
    seatPlacedObjectId: mapping.seatPlacedObjectId,
    supportHeightAt: () => PREFAB_STANDING_HEIGHT,
    pose: prefabPilotPose([station.localX, station.localY]),
  });
  ctx.db.station.id.update({ ...station, operational: !!actor });
  updatePart(ctx.db, "constructionFlightBinding", {
    ...binding,
    lifecycle: "active",
    revision: binding.revision + 1n,
  });
  wakeShip(ctx.db, shipId);

  markShipFlightDirty(ctx, shipId);
  markShipSystemsDirty(ctx, shipId, revision > 1n ? "refit" : "install");
  if (!actor) return { shipId, deckId: plan.spawn.deckId };
  ctx.db.gameShipAccess.insert({
    shipId,
    instanceId: shipId,
    owner,
    characterId: actor.id,
    deckId: plan.spawn.deckId,
    templateSha256: plan.blueprintSha256,
    instanceRevision: revision,
    lifecycle: "active",
  });
  if (options.boardActor === false)
    return { shipId, deckId: plan.spawn.deckId };

  // Board the existing character only when the trusted caller requests it.
  const [x, y] = plan.spawn.positionM;
  commitFlightCharacter(
    ctx,
    { ...actor, shipId, localX: x, localY: y, sprinting: false },
    (row) => saveCharacter(ctx, row),
  );
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  const locationRow = {
    characterId: actor.id,
    visitId: ctx.newUuidV4().toString(),
    instanceId: shipId,
    deckId: plan.spawn.deckId,
    returnShipId: "",
    returnX: 0,
    returnY: 0,
    gantryVisit: "",
    revision: (location?.revision ?? 0n) + 1n,
  };
  if (location) ctx.db.constructionLocation.characterId.update(locationRow);
  else ctx.db.constructionLocation.insert(locationRow);
  const input = ctx.db.input.characterId.find(actor.id);
  const inputRow = {
    characterId: actor.id,
    sequence: input?.sequence ?? 0n,
    throttle: 0,
    turn: 0,
    dx: 0,
    dy: 0,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    sprint: false,
    brake: false,
    walkOwedMicros: 0n,
    walkDueMicros: 0n,
    walkFloorId: "",
  };
  if (input) ctx.db.input.characterId.update(inputRow);
  else ctx.db.input.insert(inputRow);
  const admission = ctx.db.worldAdmission.characterId.find(actor.id);
  const admissionRow = {
    characterId: actor.id,
    owner,
    shipId,
    systemId: flight.motion.systemId,
    revision: (admission?.revision ?? 0n) + 1n,
  };
  if (admission) ctx.db.worldAdmission.characterId.update(admissionRow);
  else ctx.db.worldAdmission.insert(admissionRow);
  return { shipId, deckId: plan.spawn.deckId };
}

/**
 * Spawner in the shape of SHIPS-REMOVAL's `PrefabShipSpawner` (packages/world/src/ship-assign.ts
 * on feat/ship-removal-operator-tools); register with `registerPrefabShipSpawner`.
 */
export function prefabSpawnerFor(prefabId: string) {
  const template = trustedPrefabTemplate(prefabId);
  const stats = prefabStats(template.prefab, defaultPrefabComponentCatalog());
  return {
    prefabId,
    catalogRevision: template.catalogRevision,
    blueprintSha256: template.snapshot.sha256,
    legacy: false as const,
    description: `${template.prefab.name} (${template.prefab.faction} ${template.prefab.role}, size ${template.prefab.sizeClass}, ${stats.lengthM}x${stats.beamM} m)`,
    spawn: (
      ctx: Context,
      actor: PrefabCharacterRow,
      request: { pose: PrefabShipPose; name: string },
    ) =>
      installPrefabShip(ctx, actor, {
        prefabId,
        pose: request.pose,
        name: request.name,
      }),
  };
}

/** The small ships offered to the owner as starters. */
export const STARTER_PREFAB_IDS = [
  "fed.s.wren-plan",
  "rj.s.jackal",
  "au.s.lumen",
] as const;
