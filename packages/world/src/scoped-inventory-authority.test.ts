import { expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));
vi.mock("./combat", () => ({ clearAim: vi.fn() }));
import { SHIP_OPERATOR } from "./ship-operator";
import { onboardNewCharacter } from "./ship-policy";
import { ensureCanonicalSystem } from "./shared-world";
import { assignPrefabShip, prefabShipSpawner } from "./ship-assign";
import { stockShipCargo, stockSlottedShipCargo } from "./ship-cargo-operator";
import {
  equipScopedCargoItem,
  legacyInventorySnapshot,
  moveScopedCargo,
  reachableCargoContainers,
  reachableCargoItems,
  reachableCargoSlotPolicies,
} from "./scoped-inventory-authority";
import { equipItem } from "./inventory";
import { fillQuantumTank } from "./jump-drive-parts";
import {
  moveCargoContainer,
  ownShipCargoContainers,
  placeCargoContainer,
  transferBetweenContainers,
} from "./cargo-containers";
import { constructionCollision } from "./construction-doors";
import { shipPrefabBinding } from "./ship-logic";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { CARGO_STANDING_OFFSET_M } from "@sidereal/sim/cargo-containers";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";

// Ordinary indexed ctx.db emulator (as ship-cargo-operator.test.ts). Real transactional
// behaviour is separately required in the isolated authority journey; mocks never claim
// rollback proof.
type Row = Record<string, any>;
const PRIMARY: Record<string, string> = {
  personalStarterReceipt: "owner",
  gameShipAccess: "shipId",
  shipWorldMotion: "shipId",
  shipPlace: "shipId",
  shipCell: "shipId",
  spaceContacts: "observerId",
  shipPowerLevel: "shipId",
  shipBurnerShown: "shipId",
  shipFuelShown: "shipId",
  shipTanksShown: "shipId",
  shipJetsShown: "shipId",
  shipEnginesShown: "shipId",
  shipRunning: "shipId",
  shipCharge: "shipId",
  shipRunningOrder: "shipId",
  scannerSight: "observerId",
  bodyWorldMotion: "bodyId",
  worldAdmission: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionFlightStation: "stationId",
  constructionLocation: "characterId",
  input: "characterId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  instanceInventoryBinding: "placedObjectId",
  constructionInteractionBinding: "objectId",
  constructionPilotSeat: "characterId",
  shipZoneState: "shipId",
  pilotLayoutReceipt: "shipId",
  legacyBodyAlias: "legacyBodyId",
  constructionStairWalk: "characterId",
  constructionStairReservation: "stairId",
  constructionTraversal: "characterId",
  constructionTraversalReservation: "linkId",
  couchSeat: "characterId",
  constructionPassengerVisit: "characterId",
  constructionFlightReview: "characterId",
  constructionReviewOrigin: "characterId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  weaponEnergy: "itemId",
  inventoryItemPin: "itemId",
  combatActionPin: "characterId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  shipOperatorOperation: "operationId",
  characterUniformIssue: "characterId",
};
const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_system: "systemId",
  by_ship: "shipId",
  by_root: "rootContainerId",
  by_deck: "deckId",
  by_instance: "instanceId",
  by_character: "characterId",
  by_principal: "principal",
  by_operation: "operationId",
  by_container: "containerId",
  by_actor: "actorId",
};
let fixtureSequence = 0;
function fixture() {
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: unknown }).toHexString === "function"
      ? (v as { toHexString(): string }).toHexString()
      : String(v);
  const db = new Proxy({} as Record<string, any>, {
    get(target, name: string) {
      if (target[name]) return target[name];
      const rows: Row[] = [];
      const pk = PRIMARY[name] ?? "id";
      target[name] = new Proxy(
        {
          rows,
          iter: () => rows.values(),
          count: () => BigInt(rows.length),
          insert: (row: Row) => {
            if (rows.some((r) => key(r[pk]) === key(row[pk])))
              throw Error("Duplicate row:" + name);
            rows.push({ ...row });
            return row;
          },
        },
        {
          get(t, index: string) {
            if (index in t) return (t as any)[index];
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) =>
                rows.find((r) => key(r[column]) === key(value)),
              filter: (value: unknown) =>
                Array.isArray(value)
                  ? rows.filter(
                      (r) =>
                        key(r.instanceId) === key(value[0]) &&
                        key(r.deckId) === key(value[1]),
                    )
                  : rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error("Missing row");
                rows[at] = { ...row };
              },
              delete: (value: unknown) => {
                const at = rows.findIndex((r) => key(r[column]) === key(value));
                if (at >= 0) rows.splice(at, 1);
              },
            };
          },
        },
      );
      return target[name];
    },
  });
  let sequence = 1 + ++fixtureSequence * 100000;
  const raw = {
    db,
    sender: Identity.fromString("04".repeat(32)),
    live: true,
    timestamp: { microsSinceUnixEpoch: 123000000n },
    newUuidV4: () => ({
      toString: () =>
        `77777777-7777-4777-8777-${(sequence++).toString(16).padStart(12, "0")}`,
    }),
  };
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };
  return { ctx: raw as any, db, as };
}

const OWNER = "04".repeat(32);

/** The owner aboard a prefab Wren with its personal kit, standing at the stocked hold
 * crate's qualified approach point, with a current game session. */
async function ownerAtCrate() {
  await import("./prefab-ship-spawners");
  const f = fixture();
  f.as(OWNER);
  ensureCanonicalSystem(f.db as never);
  const characterId = onboardNewCharacter(f.ctx, "Dastari");
  f.as(SHIP_OPERATOR);
  const wren = prefabShipSpawner("fed.s.wren")!;
  assignPrefabShip(f.ctx, {
    operationId: "assign-wren-01",
    characterId,
    prefabId: "fed.s.wren",
    expectedCatalogRevision: wren.catalogRevision,
    spawnPoseJson: "",
    expectedCharacterShipId: "",
    allowLegacy: false,
  });
  const shipId = f.db.character.id.find(characterId).shipId as string;
  stockShipCargo(f.ctx, {
    operationId: "stock-crate-01",
    dryRun: false,
    characterId,
    shipId,
    socketKey: "hold/cargo.standard.medium",
    containerName: "Storage crate",
    definitionIdsJson: JSON.stringify(["crew-medic-chest"]),
  });
  f.as(OWNER);
  const crate = f.db.inventoryContainer.id.find(
    f.db.instanceInventoryBinding.rows[0].containerId,
  );
  const scope = f.db.inventoryContainerScope.containerId.find(crate.id);
  f.db.character.id.update({
    ...f.db.character.id.find(characterId),
    localX: scope.accessX,
    localY: scope.accessY,
  });
  f.db.authSession.insert({
    id: "session-owner",
    owner: Identity.fromString(OWNER),
    game: true,
    expiresMicros: 10n ** 18n,
  });
  const item = (definitionId: string) =>
    f.db.inventoryItem.rows.find(
      (i: Row) =>
        i.characterId === characterId && i.definitionId === definitionId,
    );
  const revision = (id: string) =>
    f.db.inventoryContainerScope.containerId.find(id).revision as bigint;
  const itemRevision = (id: string) =>
    f.db.inventoryItemMembership.itemId.find(id).revision as bigint;
  const characterRevision = () =>
    f.db.inventoryState.characterId.find(characterId).revision as bigint;
  /** First free cell block for a definition in a grid container. */
  const freeSpot = (containerId: string, definitionId: string) => {
    const c = f.db.inventoryContainer.id.find(containerId);
    const d = INVENTORY_DEFINITIONS.find((x) => x.id === definitionId)!;
    const taken = f.db.inventoryItem.rows
      .filter((i: Row) => i.containerId === containerId)
      .map((i: Row) => {
        const t = INVENTORY_DEFINITIONS.find((x) => x.id === i.definitionId)!;
        return i.rotated
          ? [i.x, i.y, t.height, t.width]
          : [i.x, i.y, t.width, t.height];
      });
    for (let y = 0; y + d.height <= c.height; y++)
      for (let x = 0; x + d.width <= c.width; x++)
        if (
          taken.every(
            ([tx, ty, w, h]: number[]) =>
              x >= tx + w ||
              x + d.width <= tx ||
              y >= ty + h ||
              y + d.height <= ty,
          )
        )
          return [x, y] as const;
    throw Error("No free cell block");
  };
  return {
    f,
    characterId,
    crate,
    item,
    revision,
    itemRevision,
    characterRevision,
    freeSpot,
  };
}

it("storing into a prefab ship's bound crate removes the owner lookup, preserves identity, withdraws and revokes views", async () => {
  const s = await ownerAtCrate(),
    { f } = s;
  expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(
    s.crate.id,
  );
  const pistol = s.item("compact-pistol"),
    origin = { containerId: pistol.containerId, x: pistol.x, y: pistol.y };
  const [x, y] = s.freeSpot(s.crate.id, "compact-pistol");
  const request = {
    operationId: "store",
    itemId: pistol.id,
    expectedItemRevision: s.itemRevision(pistol.id),
    sourceContainerId: origin.containerId,
    expectedSourceRevision: s.revision(origin.containerId),
    destinationContainerId: s.crate.id,
    expectedDestinationRevision: s.revision(s.crate.id),
    expectedCharacterRevision: s.characterRevision(),
    x,
    y,
    rotated: false,
  };
  moveScopedCargo(f.ctx, request);
  expect(f.db.inventoryItem.id.find(pistol.id)).toMatchObject({
    id: pistol.id,
    characterId: "",
    containerId: s.crate.id,
  });
  expect(
    legacyInventorySnapshot(f.ctx, s.characterId).items.map((i) => i.id),
  ).not.toContain(pistol.id);
  expect(reachableCargoItems(f.ctx).map((i) => i.id)).toContain(pistol.id);
  // An exact replay writes nothing.
  const stored = s.revision(s.crate.id);
  moveScopedCargo(f.ctx, request);
  expect(s.revision(s.crate.id)).toBe(stored);
  moveScopedCargo(f.ctx, {
    ...request,
    operationId: "retrieve",
    expectedItemRevision: s.itemRevision(pistol.id),
    sourceContainerId: s.crate.id,
    expectedSourceRevision: s.revision(s.crate.id),
    destinationContainerId: origin.containerId,
    expectedDestinationRevision: s.revision(origin.containerId),
    expectedCharacterRevision: s.characterRevision(),
    x: origin.x,
    y: origin.y,
  });
  expect(f.db.inventoryItem.id.find(pistol.id)).toMatchObject({
    id: pistol.id,
    characterId: s.characterId,
    containerId: origin.containerId,
  });
  expect(
    legacyInventorySnapshot(f.ctx, s.characterId).items.map((i) => i.id),
  ).toContain(pistol.id);
  // Losing the game session revokes cargo views and moves.
  f.db.authSession.rows.splice(0);
  expect(reachableCargoContainers(f.ctx)).toEqual([]);
  expect(() =>
    moveScopedCargo(f.ctx, { ...request, operationId: "store-again" }),
  ).toThrow();
  expect(f.db.inventoryItem.id.find(pistol.id).containerId).toBe(
    origin.containerId,
  );
});

it("preserves nested liquid payloads, projects their actual contents and rejects solid moves into reservoirs", async () => {
  const s = await ownerAtCrate(),
    { f } = s;
  const canister = s.item("resource-canister"),
    reservoir = f.db.inventoryContainer.rows.find(
      (c: Row) => c.parentItemId === canister.id,
    ),
    origin = {
      containerId: canister.containerId,
      x: canister.x,
      y: canister.y,
    };
  const [x, y] = s.freeSpot(s.crate.id, "resource-canister");
  moveScopedCargo(f.ctx, {
    operationId: "store-canister",
    itemId: canister.id,
    expectedItemRevision: s.itemRevision(canister.id),
    sourceContainerId: origin.containerId,
    expectedSourceRevision: s.revision(origin.containerId),
    destinationContainerId: s.crate.id,
    expectedDestinationRevision: s.revision(s.crate.id),
    expectedCharacterRevision: s.characterRevision(),
    x,
    y,
    rotated: false,
  });
  expect(
    reachableCargoContainers(f.ctx).find((c) => c.id === reservoir.id),
  ).toMatchObject({
    parentItemId: canister.id,
    kind: "liquid",
    capacityLitres: 5,
    amountLitres: 2,
    liquidType: "fuel",
  });
  const pistol = s.item("compact-pistol"),
    characterRevision = s.characterRevision();
  expect(() =>
    moveScopedCargo(f.ctx, {
      operationId: "invalid-liquid",
      itemId: pistol.id,
      expectedItemRevision: s.itemRevision(pistol.id),
      sourceContainerId: pistol.containerId,
      expectedSourceRevision: s.revision(pistol.containerId),
      destinationContainerId: reservoir.id,
      expectedDestinationRevision: s.revision(reservoir.id),
      expectedCharacterRevision: characterRevision,
      x: 0,
      y: 0,
      rotated: false,
    }),
  ).toThrow("liquid-container");
  expect(s.characterRevision()).toBe(characterRevision);
  moveScopedCargo(f.ctx, {
    operationId: "retrieve-canister",
    itemId: canister.id,
    expectedItemRevision: s.itemRevision(canister.id),
    sourceContainerId: s.crate.id,
    expectedSourceRevision: s.revision(s.crate.id),
    destinationContainerId: origin.containerId,
    expectedDestinationRevision: s.revision(origin.containerId),
    expectedCharacterRevision: characterRevision,
    x: origin.x,
    y: origin.y,
    rotated: false,
  });
  expect(f.db.inventoryContainer.id.find(reservoir.id)).toMatchObject({
    id: reservoir.id,
    characterId: s.characterId,
    parentItemId: canister.id,
    capacityLitres: 5,
    amountLitres: 2,
    liquidType: "fuel",
  });
});

it("projects placed cargo containers into ship-local coordinates with prefabOrigin/supportHeight, enforces collision/reach, and supports >16 active deck roots", async () => {
  const s = await ownerAtCrate(),
    { f } = s;
  const shipId = f.db.character.id.find(s.characterId).shipId as string;
  const deck = f.db.constructionDeck.rows.find(
    (d: Row) => d.instanceId === shipId,
  );
  const instance = f.db.constructionInstance.id.find(shipId);
  const binding = shipPrefabBinding(f.db as never, shipId)!;
  const [ox, oy] = prefabOrigin(binding.doc);
  expect(ox !== 0 || oy !== 0).toBe(true);

  // Find a free 1x1 cell inside a deck-0 room that qualifies for placement.
  const hold =
    binding.doc.rooms.find((r) => r.id === "hold") ?? binding.doc.rooms[0]!;
  let placedId = "";
  let placedCell: [number, number] | undefined;
  const errors: string[] = [];
  for (
    let gx = Math.floor(hold.rect[0]);
    gx < Math.ceil(hold.rect[2]) && !placedId;
    gx++
  ) {
    for (
      let gy = Math.floor(hold.rect[1]);
      gy < Math.ceil(hold.rect[3]) && !placedId;
      gy++
    ) {
      const ship = f.db.ship.id.find(shipId);
      try {
        placeCargoContainer(f.ctx, {
          shipId,
          deckId: deck.id,
          sizeClass: "cargo-crate-small",
          x: gx,
          y: gy,
          quarterTurns: 1,
          label: "Deck Crate A",
          expectedRevision: ship.revision,
          operationId: `place-hold-${gx}-${gy}`,
        });
        placedId = f.db.shipCargoContainer.rows[0].id;
        placedCell = [gx, gy];
      } catch (err) {
        errors.push(`(${gx},${gy}): ${String((err as Error)?.message ?? err)}`);
      }
    }
  }
  if (!placedId) throw new Error("No cell placed: " + errors.join(" | "));
  expect(placedId).toBeTruthy();
  expect(placedCell).toBeDefined();

  // Verify inventoryContainer.localX/localY and inventoryContainerScope.accessX/Y/Z
  // are projected into ship-local coordinates with prefabOrigin and supportHeight!
  const [gx, gy] = placedCell!;
  const expectedCentreX = Math.round(-(gy + 0.5 - oy) * 1e6) / 1e6 + 0;
  const expectedCentreY = Math.round((gx + 0.5 - ox) * 1e6) / 1e6 + 0;
  const expectedZ = deck.elevation + CARGO_STANDING_OFFSET_M;
  const containerRow = f.db.inventoryContainer.id.find(placedId);
  const scopeRow = f.db.inventoryContainerScope.containerId.find(placedId);
  expect(containerRow.localX).toBeCloseTo(expectedCentreX, 5);
  expect(containerRow.localY).toBeCloseTo(expectedCentreY, 5);
  expect(scopeRow.accessZ).toBeCloseTo(expectedZ, 5);
  expect(scopeRow.instanceRevision).toBe(instance.revision);
  // Access point must be outside the crate footprint on clear standing floor, NOT raw (gx, gy, 0).
  expect(
    Math.hypot(
      scopeRow.accessX - expectedCentreX,
      scopeRow.accessY - expectedCentreY,
    ),
  ).toBeGreaterThan(0.5);

  // Placed cargo container is injected as a solid obstacle in constructionCollision.
  const frameAfter = constructionCollision(f.ctx, instance, deck.id);
  expect(
    frameAfter.obstacles.some((o) => o.id === `ship-cargo:${placedId}`),
  ).toBe(true);

  // Rejects placing in void outside room footprint (even if inside ship bbox).
  const shipNow = f.db.ship.id.find(shipId);
  expect(() =>
    placeCargoContainer(f.ctx, {
      shipId,
      deckId: deck.id,
      sizeClass: "cargo-crate-small",
      x: 0,
      y: 0,
      quarterTurns: 0,
      label: "Void Crate",
      expectedRevision: shipNow.revision,
      operationId: "place-void-cell",
    }),
  ).toThrow(/floor|bounds|wall|overlaps/i);

  // Add >16 active deck roots on the same deck so total exceeds old 16-root ceiling (e.g. 22 roots).
  for (let i = 0; i < 20; i++) {
    const cid = `extra-root-${i}`;
    f.db.inventoryContainer.insert({
      id: cid,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: `Extra Root ${i}`,
      width: 4,
      height: 4,
      maxMassKg: 20,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId,
      localX: expectedCentreX,
      localY: expectedCentreY,
      carried: false,
    });
    f.db.inventoryContainerScope.insert({
      containerId: cid,
      rootContainerId: cid,
      revision: 1n,
      rootKind: "instance",
      rootCharacterId: "",
      instanceId: shipId,
      deckId: deck.id,
      placedObjectId: `cargo:${cid}`,
      instanceRevision: instance.revision,
      definitionRevision: "cargo-container:cargo-crate-small",
      accessX: scopeRow.accessX,
      accessY: scopeRow.accessY,
      accessZ: scopeRow.accessZ,
      lifecycle: "active",
    });
  }

  // Stand at the placed crate's qualified approach point: reachableCargoContainers must NOT return [].
  f.db.character.id.update({
    ...f.db.character.id.find(s.characterId),
    localX: scopeRow.accessX,
    localY: scopeRow.accessY,
  });
  const reachable = reachableCargoContainers(f.ctx);
  expect(reachable.some((c) => c.id === placedId)).toBe(true);

  // transferBetweenContainers succeeds when standing at qualified approach.
  const pistol = s.item("compact-pistol");
  const sourceRev = s.revision(pistol.containerId);
  const cargoRev = f.db.shipCargoContainer.id.find(placedId).revision as bigint;
  transferBetweenContainers(f.ctx, {
    itemId: pistol.id,
    sourceContainerId: pistol.containerId,
    destinationContainerId: placedId,
    quantity: 1,
    x: -1,
    y: -1,
    rotated: false,
    expectedSourceRevision: sourceRev,
    expectedDestinationRevision: cargoRev,
    operationId: "transfer-into-placed-crate",
  });
  expect(f.db.inventoryItem.id.find(pistol.id).containerId).toBe(placedId);

  // Moving far out of reach rejects transferBetweenContainers.
  f.db.character.id.update({
    ...f.db.character.id.find(s.characterId),
    localX: 0,
    localY: -5,
  });
  const updatedCargoRev = f.db.shipCargoContainer.id.find(placedId)
    .revision as bigint;
  expect(() =>
    transferBetweenContainers(f.ctx, {
      itemId: pistol.id,
      sourceContainerId: placedId,
      destinationContainerId: pistol.containerId,
      quantity: 1,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: updatedCargoRev,
      expectedDestinationRevision: s.revision(pistol.containerId),
      operationId: "transfer-out-of-reach",
    }),
  ).toThrow(/reach|deck|access/i);
});

it("pours a canister of quantum fuel from the ship's storage into the tank, only within reach (#1203)", async () => {
  const s = await ownerAtCrate(),
    { f } = s;
  const shipId = f.db.character.id.find(s.characterId).shipId as string;
  const [stored] = reachableCargoItems(f.ctx);
  const canister = { ...f.db.inventoryItem.id.find(stored.id) };
  canister.definitionId = "quantum-canister";
  f.db.inventoryItem.id.update(canister);
  f.db.shipJumpDrive.insert({
    ...{ id: shipId, shipId, tankSize: "large" },
    ...{ tankCapacityL: 280, fuelL: 0, revision: 1n },
  });
  const pour = (operationId: string) =>
    fillQuantumTank(f.ctx, {
      ...{ operationId, itemId: canister.id },
      expectedRevision: s.characterRevision(),
    });
  const here = f.db.character.id.find(s.characterId);
  f.db.character.id.update({ ...here, localX: here.localX + 40 });
  expect(() => pour("pour-far")).toThrow(/out of reach/);
  f.db.character.id.update(here);
  const before = s.revision(canister.containerId);
  pour("pour-near");
  expect(f.db.shipJumpDrive.shipId.find(shipId).fuelL).toBe(10);
  expect(f.db.inventoryItem.id.find(canister.id)).toBeUndefined();
  expect(f.db.inventoryItemMembership.itemId.find(canister.id)).toBeUndefined();
  expect(s.revision(canister.containerId)).toBe(before + 1n);
});

it("atomically equips all four EVA items from Wren's locker (including backpack swap with contents & liquid reservoir) without ground spills, preserves idempotency, rejects impossible swaps, and keeps personal equip intact", async () => {
  const s = await ownerAtCrate(),
    { f } = s;
  // Wren r8/r9 ships with an EVA suit locker stocked at its wall-locker socket.
  const shipId = f.db.character.id.find(s.characterId).shipId as string;
  const locker = f.db.inventoryContainer.rows.find(
    (c: Row) => c.shipId === shipId && c.name === "EVA suit locker",
  );
  expect(locker).toBeDefined();
  const lockerScope = f.db.inventoryContainerScope.containerId.find(locker.id);
  f.db.character.id.update({
    ...f.db.character.id.find(s.characterId),
    localX: lockerScope.accessX,
    localY: lockerScope.accessY,
  });

  // Record starter field-pack, its contents, and its nested fuel reservoir before swapping.
  const oldPack = s.item("field-pack");
  const oldPackGrid = f.db.inventoryContainer.rows.find(
    (c: Row) => c.parentItemId === oldPack.id,
  );
  const starterContentIds = f.db.inventoryItem.rows
    .filter((i: Row) => i.containerId === oldPackGrid.id)
    .map((i: Row) => i.id as string)
    .sort();
  expect(starterContentIds.length).toBeGreaterThanOrEqual(6);
  const canister = s.item("resource-canister");
  const reservoir = f.db.inventoryContainer.rows.find(
    (c: Row) => c.parentItemId === canister.id,
  );
  expect(reservoir.amountLitres).toBe(2);

  const lockerItems = reachableCargoItems(f.ctx).filter(
    (i) => i.containerId === locker.id,
  );
  const evaPack = lockerItems.find(
    (i) => i.definitionId === "wardrobe-suit-pack",
  )!;
  const evaBody = lockerItems.find(
    (i) => i.definitionId === "wardrobe-suit-body",
  )!;
  const evaHelmet = lockerItems.find(
    (i) => i.definitionId === "wardrobe-suit-helmet",
  )!;
  const evaBoots = lockerItems.find(
    (i) => i.definitionId === "wardrobe-suit-boots",
  )!;
  expect([evaPack, evaBody, evaHelmet, evaBoots].every(Boolean)).toBe(true);

  const evaPackGrid = f.db.inventoryContainer.rows.find(
    (c: Row) => c.parentItemId === evaPack.id,
  );
  expect(evaPackGrid).toBeDefined();

  // 1. Atomic backpack swap: equip wardrobe-suit-pack directly from locker.
  // Must transfer all starter contents + fuel reservoir into evaPackGrid, place emptied oldPack + oldPackGrid
  // cleanly into the locker, and create ZERO ground drops!
  const packEquipReq = {
    operationId: "equip-eva-pack-atomic",
    itemId: evaPack.id,
    expectedItemRevision: s.itemRevision(evaPack.id),
    sourceContainerId: locker.id,
    expectedSourceRevision: s.revision(locker.id),
    expectedCharacterRevision: s.characterRevision(),
  };
  equipScopedCargoItem(f.ctx, packEquipReq);

  expect(
    f.db.storageBinding.rows.filter((b: Row) =>
      b.placementId.startsWith("ground:"),
    ),
  ).toHaveLength(0);
  expect(f.db.inventoryItem.id.find(evaPack.id)).toMatchObject({
    id: evaPack.id,
    characterId: s.characterId,
    containerId: "",
    equipmentSlot: "back",
  });
  expect(f.db.inventoryContainer.id.find(evaPackGrid.id)).toMatchObject({
    id: evaPackGrid.id,
    characterId: s.characterId,
    parentItemId: evaPack.id,
  });
  expect(
    f.db.inventoryItem.rows
      .filter((i: Row) => i.containerId === evaPackGrid.id)
      .map((i: Row) => i.id as string)
      .sort(),
  ).toEqual(starterContentIds);
  expect(f.db.inventoryContainer.id.find(reservoir.id)).toMatchObject({
    id: reservoir.id,
    characterId: s.characterId,
    amountLitres: 2,
    capacityLitres: 5,
  });
  // Old field-pack + its emptied grid moved cleanly into the locker (visible in reachable cargo, absent from personal inventory).
  expect(f.db.inventoryItem.id.find(oldPack.id)).toMatchObject({
    id: oldPack.id,
    characterId: "",
    containerId: locker.id,
    equipmentSlot: "",
  });
  expect(
    f.db.inventoryItem.rows.filter(
      (i: Row) => i.containerId === oldPackGrid.id,
    ),
  ).toHaveLength(0);
  expect(reachableCargoItems(f.ctx).map((i) => i.id)).toContain(oldPack.id);
  expect(
    legacyInventorySnapshot(f.ctx, s.characterId).items.map((i) => i.id),
  ).not.toContain(oldPack.id);

  // 2. Idempotent exact replay writes nothing; changed payload rejects replay-conflict.
  const revAfterPack = s.characterRevision();
  equipScopedCargoItem(f.ctx, packEquipReq);
  expect(s.characterRevision()).toBe(revAfterPack);
  expect(() =>
    equipScopedCargoItem(f.ctx, { ...packEquipReq, itemId: evaHelmet.id }),
  ).toThrow("replay-conflict");

  // 3. Equip remaining 3 EVA wearables (body, helmet, boots) directly from locker.
  for (const [opId, item, slot] of [
    ["equip-eva-body", evaBody, "uniform"],
    ["equip-eva-helmet", evaHelmet, "helmet"],
    ["equip-eva-boots", evaBoots, "boots"],
  ] as const) {
    equipScopedCargoItem(f.ctx, {
      operationId: opId,
      itemId: item.id,
      expectedItemRevision: s.itemRevision(item.id),
      sourceContainerId: locker.id,
      expectedSourceRevision: s.revision(locker.id),
      expectedCharacterRevision: s.characterRevision(),
    });
    expect(f.db.inventoryItem.id.find(item.id)).toMatchObject({
      characterId: s.characterId,
      containerId: "",
      equipmentSlot: slot,
    });
  }

  // 4. Impossible swap (shrink oldPackGrid to 1x1 so carried items cannot fit back) rejects atomically
  // with ZERO state changes, ZERO ground drops, and unchanged revisions.
  f.db.inventoryContainer.id.update({
    ...f.db.inventoryContainer.id.find(oldPackGrid.id),
    width: 1,
    height: 1,
  });
  const charRevBeforeFail = s.characterRevision();
  const lockerRevBeforeFail = s.revision(locker.id);
  expect(() =>
    equipScopedCargoItem(f.ctx, {
      operationId: "equip-impossible-back-swap",
      itemId: oldPack.id,
      expectedItemRevision: s.itemRevision(oldPack.id),
      sourceContainerId: locker.id,
      expectedSourceRevision: lockerRevBeforeFail,
      expectedCharacterRevision: charRevBeforeFail,
    }),
  ).toThrow("inventory-invalid");
  expect(s.characterRevision()).toBe(charRevBeforeFail);
  expect(s.revision(locker.id)).toBe(lockerRevBeforeFail);
  expect(f.db.inventoryItem.id.find(evaPack.id).equipmentSlot).toBe("back");
  expect(f.db.inventoryItem.id.find(oldPack.id).containerId).toBe(locker.id);
  expect(
    f.db.storageBinding.rows.filter((b: Row) =>
      b.placementId.startsWith("ground:"),
    ),
  ).toHaveLength(0);

  // 5. Out-of-reach rejects atomically.
  f.db.character.id.update({
    ...f.db.character.id.find(s.characterId),
    localX: 0,
    localY: -5,
  });
  expect(() =>
    equipScopedCargoItem(f.ctx, {
      operationId: "equip-out-of-reach",
      itemId: oldPack.id,
      expectedItemRevision: s.itemRevision(oldPack.id),
      sourceContainerId: locker.id,
      expectedSourceRevision: s.revision(locker.id),
      expectedCharacterRevision: s.characterRevision(),
    }),
  ).toThrow(/out-of-reach|unsupported-pose|line-of-sight/);

  // 6. Existing personal equipInventoryItem continues working cleanly on carried items inside the new evaPackGrid.
  const pistol = s.item("compact-pistol");
  expect(pistol.containerId).toBe(evaPackGrid.id);
  equipItem(f.ctx, {
    itemId: pistol.id,
    expectedRevision: s.characterRevision(),
    operationId: "personal-equip-pistol-after-swap",
  });
  expect(f.db.inventoryItem.id.find(pistol.id)).toMatchObject({
    characterId: s.characterId,
    containerId: "",
    equipmentSlot: "hand",
  });
});

it("keeps placed cargo crate revisions strictly monotonic across interleaved scoped and Cargo Manager mutations and heals pre-existing drift without regression", async () => {
  const s = await ownerAtCrate(),
    { f } = s;
  const shipId = f.db.character.id.find(s.characterId).shipId as string;
  const deck = f.db.constructionDeck.rows.find(
    (d: Row) => d.instanceId === shipId,
  );
  const binding = shipPrefabBinding(f.db as never, shipId)!;
  const hold =
    binding.doc.rooms.find((r) => r.id === "hold") ?? binding.doc.rooms[0]!;

  // Place a small crate on deck-0 so both shipCargoContainer and inventoryContainerScope exist.
  let placedId = "";
  let placedCell: [number, number] | undefined;
  for (
    let gx = Math.floor(hold.rect[0]);
    gx < Math.ceil(hold.rect[2]) && !placedId;
    gx++
  ) {
    for (
      let gy = Math.floor(hold.rect[1]);
      gy < Math.ceil(hold.rect[3]) && !placedId;
      gy++
    ) {
      const ship = f.db.ship.id.find(shipId);
      try {
        placeCargoContainer(f.ctx, {
          shipId,
          deckId: deck.id,
          sizeClass: "cargo-crate-small",
          x: gx,
          y: gy,
          quarterTurns: 0,
          label: "Sync Crate",
          expectedRevision: ship.revision,
          operationId: `place-sync-${gx}-${gy}`,
        });
        placedId = f.db.shipCargoContainer.rows[0].id;
        placedCell = [gx, gy];
      } catch {
        // try next cell
      }
    }
  }
  expect(placedId).toBeTruthy();
  const [gx, gy] = placedCell!;

  const moveActorToCrate = () => {
    const scopeNow = f.db.inventoryContainerScope.containerId.find(placedId);
    f.db.character.id.update({
      ...f.db.character.id.find(s.characterId),
      localX: scopeNow.accessX,
      localY: scopeNow.accessY,
    });
  };
  moveActorToCrate();

  const assertUnifiedRevision = (expected: bigint) => {
    expect(f.db.shipCargoContainer.id.find(placedId).revision).toBe(expected);
    expect(
      f.db.inventoryContainerScope.containerId.find(placedId).revision,
    ).toBe(expected);
    expect(
      ownShipCargoContainers(f.ctx).find((c) => c.id === placedId)?.revision,
    ).toBe(expected);
    expect(
      reachableCargoContainers(f.ctx).find((c) => c.id === placedId)?.revision,
    ).toBe(expected);
  };
  assertUnifiedRevision(1n);

  // 1. Interleaved scoped move (rotated 2x1 compact-pistol -> 1x2) advances BOTH rows 1n -> 2n.
  const pistol = s.item("compact-pistol");
  moveScopedCargo(f.ctx, {
    operationId: "interleave-scoped-store-rotated",
    itemId: pistol.id,
    expectedItemRevision: s.itemRevision(pistol.id),
    sourceContainerId: pistol.containerId,
    expectedSourceRevision: s.revision(pistol.containerId),
    destinationContainerId: placedId,
    expectedDestinationRevision: 1n,
    expectedCharacterRevision: s.characterRevision(),
    x: 0,
    y: 0,
    rotated: true,
  });
  expect(f.db.inventoryItem.id.find(pistol.id)).toMatchObject({
    containerId: placedId,
    x: 0,
    y: 0,
    rotated: true,
  });
  assertUnifiedRevision(2n);

  // 2. Stale Cargo Manager operations using pre-scoped revision 1n are REFUSED with zero writes.
  const medkit = s.item("medkit");
  expect(() =>
    transferBetweenContainers(f.ctx, {
      itemId: medkit.id,
      sourceContainerId: medkit.containerId,
      destinationContainerId: placedId,
      quantity: 1,
      x: 2,
      y: 0,
      rotated: false,
      expectedSourceRevision: s.revision(medkit.containerId),
      expectedDestinationRevision: 1n,
      operationId: "stale-cargo-transfer-1",
    }),
  ).toThrow("Destination container revision conflict");
  expect(() =>
    moveCargoContainer(f.ctx, {
      containerId: placedId,
      deckId: deck.id,
      x: gx,
      y: gy,
      quarterTurns: 1,
      expectedRevision: 1n,
      operationId: "stale-cargo-move-1",
    }),
  ).toThrow("Cargo container revision conflict");
  assertUnifiedRevision(2n);

  // 3. Valid Cargo Manager transfer at 2n advances BOTH rows 2n -> 3n.
  transferBetweenContainers(f.ctx, {
    itemId: medkit.id,
    sourceContainerId: medkit.containerId,
    destinationContainerId: placedId,
    quantity: 1,
    x: 2,
    y: 0,
    rotated: false,
    expectedSourceRevision: s.revision(medkit.containerId),
    expectedDestinationRevision: 2n,
    operationId: "interleave-cargo-transfer-2",
  });
  assertUnifiedRevision(3n);

  // 4. Stale scoped transfer using revision 2n is REFUSED; valid equipScopedCargoItem at 3n advances BOTH 3n -> 4n.
  expect(() =>
    moveScopedCargo(f.ctx, {
      operationId: "stale-scoped-retrieve-2",
      itemId: pistol.id,
      expectedItemRevision: s.itemRevision(pistol.id),
      sourceContainerId: placedId,
      expectedSourceRevision: 2n,
      destinationContainerId: s.item("medkit")
        ? f.db.inventoryContainer.by_character.filter(s.characterId)[0].id
        : placedId,
      expectedDestinationRevision: s.revision(
        f.db.inventoryContainer.by_character.filter(s.characterId)[0].id,
      ),
      expectedCharacterRevision: s.characterRevision(),
      x: 0,
      y: 0,
      rotated: false,
    }),
  ).toThrow("revision-conflict");
  equipScopedCargoItem(f.ctx, {
    operationId: "interleave-scoped-equip-3",
    itemId: pistol.id,
    expectedItemRevision: s.itemRevision(pistol.id),
    sourceContainerId: placedId,
    expectedSourceRevision: 3n,
    expectedCharacterRevision: s.characterRevision(),
  });
  expect(f.db.inventoryItem.id.find(pistol.id)).toMatchObject({
    equipmentSlot: "hand",
    characterId: s.characterId,
  });
  assertUnifiedRevision(4n);

  // 5. Valid moveCargoContainer rotating crate in-place at 4n advances BOTH rows 4n -> 5n.
  moveCargoContainer(f.ctx, {
    containerId: placedId,
    deckId: deck.id,
    x: gx,
    y: gy,
    quarterTurns: 1,
    expectedRevision: 4n,
    operationId: "interleave-cargo-rotate-4",
  });
  moveActorToCrate();
  assertUnifiedRevision(5n);

  // 6. Pre-existing drift direction A (scope 9n > cargo 5n): views unify to 9n, stale 5n refused,
  //    and Cargo Manager transfer heals BOTH to 10n (never regressing scope to 6n!).
  f.db.inventoryContainerScope.containerId.update({
    ...f.db.inventoryContainerScope.containerId.find(placedId),
    revision: 9n,
  });
  expect(
    ownShipCargoContainers(f.ctx).find((c) => c.id === placedId)?.revision,
  ).toBe(9n);
  expect(
    reachableCargoContainers(f.ctx).find((c) => c.id === placedId)?.revision,
  ).toBe(9n);
  expect(() =>
    transferBetweenContainers(f.ctx, {
      itemId: medkit.id,
      sourceContainerId: placedId,
      destinationContainerId: f.db.inventoryContainer.by_character.filter(
        s.characterId,
      )[0].id,
      quantity: 1,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: 5n,
      expectedDestinationRevision: s.revision(
        f.db.inventoryContainer.by_character.filter(s.characterId)[0].id,
      ),
      operationId: "drift-a-stale-cargo-5",
    }),
  ).toThrow("Source container revision conflict");
  expect(() =>
    moveCargoContainer(f.ctx, {
      containerId: placedId,
      deckId: deck.id,
      x: gx,
      y: gy,
      quarterTurns: 2,
      expectedRevision: 5n,
      operationId: "drift-a-stale-move-5",
    }),
  ).toThrow("Cargo container revision conflict");
  const pocketsId = f.db.inventoryContainer.rows.find(
    (c: Row) => c.characterId === s.characterId && c.carried && !c.parentItemId,
  ).id as string;
  transferBetweenContainers(f.ctx, {
    itemId: medkit.id,
    sourceContainerId: placedId,
    destinationContainerId: pocketsId,
    quantity: 1,
    x: -1,
    y: -1,
    rotated: false,
    expectedSourceRevision: 9n,
    expectedDestinationRevision: s.revision(pocketsId),
    operationId: "drift-a-heal-cargo-9",
  });
  assertUnifiedRevision(10n);

  // 7. Pre-existing drift direction B (cargo 14n > scope 10n): views unify to 14n, stale 10n refused,
  //    and moveScopedCargo heals BOTH to 15n (never regressing cargo to 11n!).
  f.db.shipCargoContainer.id.update({
    ...f.db.shipCargoContainer.id.find(placedId),
    revision: 14n,
  });
  expect(
    ownShipCargoContainers(f.ctx).find((c) => c.id === placedId)?.revision,
  ).toBe(14n);
  expect(
    reachableCargoContainers(f.ctx).find((c) => c.id === placedId)?.revision,
  ).toBe(14n);
  expect(() =>
    moveScopedCargo(f.ctx, {
      operationId: "drift-b-stale-scoped-10",
      itemId: medkit.id,
      expectedItemRevision: s.itemRevision(medkit.id),
      sourceContainerId: pocketsId,
      expectedSourceRevision: s.revision(pocketsId),
      destinationContainerId: placedId,
      expectedDestinationRevision: 10n,
      expectedCharacterRevision: s.characterRevision(),
      x: 0,
      y: 0,
      rotated: false,
    }),
  ).toThrow("revision-conflict");
  moveScopedCargo(f.ctx, {
    operationId: "drift-b-heal-scoped-14",
    itemId: medkit.id,
    expectedItemRevision: s.itemRevision(medkit.id),
    sourceContainerId: pocketsId,
    expectedSourceRevision: s.revision(pocketsId),
    destinationContainerId: placedId,
    expectedDestinationRevision: 14n,
    expectedCharacterRevision: s.characterRevision(),
    x: 0,
    y: 0,
    rotated: false,
  });
  assertUnifiedRevision(15n);
});

it("enforces opt-in container slot policies across stock, view, take, return, and equip-swap (#244 Phase 1)", async () => {
  await import("./prefab-ship-spawners");
  const createFreshWren = (opPrefix: string) => {
    const f = fixture();
    f.as(OWNER);
    ensureCanonicalSystem(f.db as never);
    const characterId = onboardNewCharacter(f.ctx, "Dastari");
    f.as(SHIP_OPERATOR);
    const wren = prefabShipSpawner("fed.s.wren")!;
    assignPrefabShip(f.ctx, {
      operationId: `${opPrefix}-assign`,
      characterId,
      prefabId: "fed.s.wren",
      expectedCatalogRevision: wren.catalogRevision,
      spawnPoseJson: "",
      expectedCharacterShipId: "",
      allowLegacy: false,
    });
    const shipId = f.db.character.id.find(characterId).shipId as string;
    f.db.authSession.insert({
      id: `${opPrefix}-session`,
      owner: Identity.fromString(OWNER),
      game: true,
      expiresMicros: 10n ** 18n,
    });
    return {
      f,
      characterId,
      shipId,
      revision: (id: string) =>
        f.db.inventoryContainerScope.containerId.find(id).revision as bigint,
      itemRevision: (id: string) =>
        f.db.inventoryItemMembership.itemId.find(id).revision as bigint,
      characterRevision: () =>
        f.db.inventoryState.characterId.find(characterId).revision as bigint,
    };
  };

  const s = createFreshWren("case");
  const { f } = s;
  const deck = f.db.constructionDeck.rows[0];
  const pocketsId = f.db.inventoryContainer.rows.find(
    (c: Row) => c.characterId === s.characterId && c.carried && !c.parentItemId,
  ).id as string;

  // Bind Wren's hold crate socket with an opt-in 3-slot handheld display-case policy
  f.as(SHIP_OPERATOR);
  stockSlottedShipCargo(f.ctx, {
    operationId: "slot-case-stock-1",
    dryRun: false,
    characterId: s.characterId,
    shipId: s.shipId,
    socketKey: "hold/cargo.standard.medium",
    containerName: "Armory Display Case",
    fixtureKind: "display-case",
    definitionIdsJson: JSON.stringify(["rifle", "medgun"]),
  });

  const binding = f.db.instanceInventoryBinding.rows.find((b: Row) =>
    String(b.placedObjectId).endsWith(":hold/cargo.standard.medium"),
  );
  expect(binding).toBeDefined();
  const caseId = binding.containerId as string;
  const caseContainer = f.db.inventoryContainer.id.find(caseId);
  expect(caseContainer).toMatchObject({ width: 4, height: 6 });

  const scope = f.db.inventoryContainerScope.containerId.find(caseId);
  f.as(OWNER);
  // Move actor to the display case's qualified approach point
  f.db.character.id.update({
    ...f.db.character.id.find(s.characterId),
    localX: scope.accessX,
    localY: scope.accessY,
  });

  // 1. Server-derived slot policy view exposes the bound policy only when reachable
  const policies = reachableCargoSlotPolicies(f.ctx);
  expect(policies).toHaveLength(1);
  expect(policies[0]).toMatchObject({
    containerId: caseId,
    fixtureKind: "display-case",
    revision: 1n,
  });
  expect(JSON.parse(policies[0].policyJson).slots).toHaveLength(3);

  // 2. Stocking incompatible non-handheld (e.g. suit helmet) or exceeding 3 slots rejects with zero writes
  f.as(SHIP_OPERATOR);
  const itemsBeforeReject = f.db.inventoryItem.rows.length;
  expect(() =>
    stockSlottedShipCargo(f.ctx, {
      operationId: "slot-case-bad-armor",
      dryRun: false,
      characterId: s.characterId,
      shipId: s.shipId,
      socketKey: "hold/cargo.standard.medium",
      containerName: "Armory Display Case",
      fixtureKind: "display-case",
      definitionIdsJson: JSON.stringify(["wardrobe-suit-helmet"]),
    }),
  ).toThrow(/slot-incompatible/);
  // Regular stockShipCargo also honors the container's bound slot policy (cannot bypass!)
  expect(() =>
    stockShipCargo(f.ctx, {
      operationId: "slot-case-bypass-attempt",
      dryRun: false,
      characterId: s.characterId,
      shipId: s.shipId,
      socketKey: "hold/cargo.standard.medium",
      containerName: "Armory Display Case",
      definitionIdsJson: JSON.stringify(["field-pack"]),
    }),
  ).toThrow(/slot-incompatible/);
  // 2 more items into a 3-slot case that already holds 2 items rejects (slot-capacity)
  expect(() =>
    stockSlottedShipCargo(f.ctx, {
      operationId: "slot-case-overflow",
      dryRun: false,
      characterId: s.characterId,
      shipId: s.shipId,
      socketKey: "hold/cargo.standard.medium",
      containerName: "Armory Display Case",
      fixtureKind: "display-case",
      definitionIdsJson: JSON.stringify(["grenade", "drone"]),
    }),
  ).toThrow(/slot-capacity/);
  expect(f.db.inventoryItem.rows.length).toBe(itemsBeforeReject);

  // 3. Take medgun from slot-1 into pockets via existing transfer_scoped_cargo_item intent, preserving exact UUID
  f.as(OWNER);
  const medgun = reachableCargoItems(f.ctx).find(
    (i) => i.containerId === caseId && i.definitionId === "medgun",
  )!;
  expect(medgun).toBeDefined();
  const medgunUuid = medgun.id;

  // Clear pockets so we have clean room for medgun
  for (const row of [...f.db.inventoryItem.rows].filter(
    (i: Row) => i.containerId === pocketsId,
  )) {
    f.db.inventoryItem.rows.splice(f.db.inventoryItem.rows.indexOf(row), 1);
    const m = f.db.inventoryItemMembership.itemId.find(row.id);
    if (m)
      f.db.inventoryItemMembership.rows.splice(
        f.db.inventoryItemMembership.rows.indexOf(m),
        1,
      );
  }
  // Insert a non-handheld fuel canister into pockets (4x3 grid -> x=3,y=0) to test incompatible return rejection
  const canisterId = "pockets-canister-uuid";
  f.db.inventoryItem.insert({
    id: canisterId,
    characterId: s.characterId,
    definitionId: "resource-canister",
    containerId: pocketsId,
    equipmentSlot: "",
    x: 3,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  f.db.inventoryItemMembership.insert({
    itemId: canisterId,
    revision: 1n,
    containerId: pocketsId,
    rootContainerId: pocketsId,
    rootCharacterId: s.characterId,
  });

  moveScopedCargo(f.ctx, {
    operationId: "slot-take-medgun",
    itemId: medgunUuid,
    expectedItemRevision: s.itemRevision(medgunUuid),
    sourceContainerId: caseId,
    expectedSourceRevision: s.revision(caseId),
    destinationContainerId: pocketsId,
    expectedDestinationRevision: s.revision(pocketsId),
    expectedCharacterRevision: s.characterRevision(),
    x: 0,
    y: 0,
    rotated: false,
  });
  expect(f.db.inventoryItem.id.find(medgunUuid)).toMatchObject({
    id: medgunUuid,
    containerId: pocketsId,
  });

  // 4. Attempting to return incompatible resource-canister into empty slot-1 rejects cleanly
  expect(() =>
    moveScopedCargo(f.ctx, {
      operationId: "slot-return-incompatible",
      itemId: canisterId,
      expectedItemRevision: s.itemRevision(canisterId),
      sourceContainerId: pocketsId,
      expectedSourceRevision: s.revision(pocketsId),
      destinationContainerId: caseId,
      expectedDestinationRevision: s.revision(caseId),
      expectedCharacterRevision: s.characterRevision(),
      x: 0,
      y: 2,
      rotated: false,
    }),
  ).toThrow(/slot-incompatible/);

  // 5. Attempting to return medgun straddling slot-1/slot-2 (y=3, height=2 -> y=3..5) rejects cleanly
  expect(() =>
    moveScopedCargo(f.ctx, {
      operationId: "slot-return-straddle",
      itemId: medgunUuid,
      expectedItemRevision: s.itemRevision(medgunUuid),
      sourceContainerId: pocketsId,
      expectedSourceRevision: s.revision(pocketsId),
      destinationContainerId: caseId,
      expectedDestinationRevision: s.revision(caseId),
      expectedCharacterRevision: s.characterRevision(),
      x: 0,
      y: 3,
      rotated: false,
    }),
  ).toThrow(/slot-capacity/);

  // 6. Returning medgun into empty slot-2 (x=0, y=4) succeeds with same UUID
  moveScopedCargo(f.ctx, {
    operationId: "slot-return-valid",
    itemId: medgunUuid,
    expectedItemRevision: s.itemRevision(medgunUuid),
    sourceContainerId: pocketsId,
    expectedSourceRevision: s.revision(pocketsId),
    destinationContainerId: caseId,
    expectedDestinationRevision: s.revision(caseId),
    expectedCharacterRevision: s.characterRevision(),
    x: 0,
    y: 4,
    rotated: false,
  });
  expect(f.db.inventoryItem.id.find(medgunUuid)).toMatchObject({
    id: medgunUuid,
    containerId: caseId,
    x: 0,
    y: 4,
  });

  // 7. Direct equip from display slot works atomically
  equipScopedCargoItem(f.ctx, {
    operationId: "slot-equip-medgun",
    itemId: medgunUuid,
    expectedItemRevision: s.itemRevision(medgunUuid),
    sourceContainerId: caseId,
    expectedSourceRevision: s.revision(caseId),
    expectedCharacterRevision: s.characterRevision(),
  });
  expect(f.db.inventoryItem.id.find(medgunUuid)).toMatchObject({
    id: medgunUuid,
    equipmentSlot: "hand",
    containerId: "",
  });

  // 8. Verify equipment-locker (4 long) rejects compact stock and equipment-cubby (9 compact) rejects long stock
  //    on fresh Wren instances, while existing suit-locker remains unslotted with zero regressions.
  expect(deck.id).toBeTruthy();
  const suitBinding = f.db.instanceInventoryBinding.rows.find((b: Row) =>
    String(b.placedObjectId).includes("wall-locker"),
  );
  expect(suitBinding).toBeDefined();
  expect(
    f.db.inventoryContainerSlotPolicy.containerId.find(suitBinding.containerId),
  ).toBeUndefined();

  const lockerWren = createFreshWren("locker");
  lockerWren.f.as(SHIP_OPERATOR);
  stockSlottedShipCargo(lockerWren.f.ctx, {
    operationId: "locker-stock-4-long",
    dryRun: false,
    characterId: lockerWren.characterId,
    shipId: lockerWren.shipId,
    socketKey: "hold/cargo.standard.medium",
    containerName: "Long Arms Locker",
    fixtureKind: "equipment-locker",
    definitionIdsJson: JSON.stringify([
      "rifle",
      "shotgun",
      "beam-rifle",
      "rail-rifle",
    ]),
  });
  expect(() =>
    stockSlottedShipCargo(lockerWren.f.ctx, {
      operationId: "locker-reject-5th",
      dryRun: false,
      characterId: lockerWren.characterId,
      shipId: lockerWren.shipId,
      socketKey: "hold/cargo.standard.medium",
      containerName: "Long Arms Locker",
      fixtureKind: "equipment-locker",
      definitionIdsJson: JSON.stringify(["compact-carbine"]),
    }),
  ).toThrow(/slot-capacity/);

  const cubbyWren = createFreshWren("cubby");
  cubbyWren.f.as(SHIP_OPERATOR);
  expect(() =>
    stockSlottedShipCargo(cubbyWren.f.ctx, {
      operationId: "cubby-reject-long",
      dryRun: false,
      characterId: cubbyWren.characterId,
      shipId: cubbyWren.shipId,
      socketKey: "hold/cargo.standard.medium",
      containerName: "Compact Cubby",
      fixtureKind: "equipment-cubby",
      definitionIdsJson: JSON.stringify(["rifle"]),
    }),
  ).toThrow(/slot-incompatible/);
  stockSlottedShipCargo(cubbyWren.f.ctx, {
    operationId: "cubby-stock-9-compact",
    dryRun: false,
    characterId: cubbyWren.characterId,
    shipId: cubbyWren.shipId,
    socketKey: "hold/cargo.standard.medium",
    containerName: "Compact Cubby",
    fixtureKind: "equipment-cubby",
    definitionIdsJson: JSON.stringify([
      "stun-gun",
      "medgun",
      "medkit",
      "repair-tool",
      "welder",
      "multi-tool",
      "scanner",
      "flashlight",
      "grenade",
    ]),
  });
  expect(() =>
    stockSlottedShipCargo(cubbyWren.f.ctx, {
      operationId: "cubby-reject-10th",
      dryRun: false,
      characterId: cubbyWren.characterId,
      shipId: cubbyWren.shipId,
      socketKey: "hold/cargo.standard.medium",
      containerName: "Compact Cubby",
      fixtureKind: "equipment-cubby",
      definitionIdsJson: JSON.stringify(["drone"]),
    }),
  ).toThrow(/slot-capacity/);
});
