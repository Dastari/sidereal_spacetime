import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISION,
} from "@sidereal/content/ship-components-source";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import { planConstructionInstance } from "@sidereal/sim/construction-instance";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import {
  compilePrefabShipSystems,
  shipSystemsAvailability,
} from "@sidereal/sim/prefab-ship-systems";
import { powerDevices, stepPower } from "@sidereal/sim/ship-power";
import {
  planPrefabConstructionFlight,
  prefabFlightModel,
} from "@sidereal/sim/prefab-flight";
import { flightDefinitionCatalogHash } from "@sidereal/sim/flight-definition";
import { prefabShipSpawner, prefabShipSpawners } from "./ship-assign";
import { FED_WREN_PIN, REGISTERED_PREFAB_PINS } from "./prefab-ship-spawners";
import {
  AU_LUMEN_PIN,
  FED_SENTINEL_PIN,
  FED_SHUTTLE_PIN,
  FED_WAYFARER_PIN,
  FED_WAYFARER_PLAN_PIN,
  RJ_MARAUDER_PIN,
  RJ_MARAUDER_PLAN_PIN,
  SHIP_PLAN_PINS,
  FED_BASTION_PIN,
  FED_WREN_R2_PIN,
  FED_WREN_R3_PIN,
  FED_WREN_R4_PIN,
  FED_WREN_R5_PIN,
  FED_WREN_R6_PIN,
  FED_WREN_R7_PIN,
  FED_WREN_R8_PIN,
  FED_WREN_R9_PIN,
} from "./prefab-ship-pins";
import { readFileSync } from "node:fs";
import {
  deriveInterior,
  readShipPrefab,
  sharedShipPrefab,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  trustedPrefabTemplate,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { FEDERATION_FLEET_PINS } from "./faction-fleet-pins";
import { every } from "@sidereal/content/test-every";

const HEAVY = { timeout: 60_000 };

test(
  "Sentinel installs with an empty helm outside the player spawners",
  HEAVY,
  () => {
    const pin = FED_SENTINEL_PIN;
    expect(prefabShipSpawner(pin.prefabId)).toBeUndefined();
    const template = trustedPrefabTemplate(pin.prefabId);
    expect(template.catalogRevision).toBe(pin.catalogRevision);
    expect(template.snapshot.sha256).toBe(pin.blueprintSha256);
    let serial = 0;
    const allocate = () =>
      `00000000-0000-4000-8000-${(++serial).toString(16).padStart(12, "0")}`;
    const plan = planConstructionInstance(
      template.snapshot,
      {
        blueprintRevisionId: template.blueprintRevisionId,
        expectedBlueprintSha256: pin.blueprintSha256,
        sourceDeckId: PREFAB_DECK_ID,
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        objectCollisionBindings: [],
      },
      allocate,
    );
    const flight = planPrefabConstructionFlight(
      {
        id: plan.instanceId,
        revision: 1n,
        blueprintSha256: plan.blueprintSha256,
        documentJson: JSON.stringify(plan.document),
        spawnDeckId: plan.spawn.deckId,
        name: plan.document.layout.name,
      },
      { systemId: "shared", x: 0, y: 0, serverTick: 1n },
      allocate,
    );
    expect(flight.definitionSha256).toBe(pin.flightDefinitionSha256);
    expect(flight.station.occupantId).toBeUndefined();
    expect(flight.actorMutationRequired).toBe(false);
  },
);

// Dropped on 2026-12-24 in favour of one Wren and one Wayfarer (#886).
test("nothing issues a dropped design any more", () =>
  every(
    ["fed.s.wren-fleet", "fed.m.wayfarer-fleet", "fed.m.meridian"],
    (id) => {
      expect(prefabById(id)).toBeUndefined();
      expect(prefabShipSpawner(id)).toBeUndefined();
    },
  ));

test("Sentinel can black-start, feed and cool all four guns from real modules", () => {
  const pin = FED_SENTINEL_PIN;
  const doc = prefabById(pin.prefabId)!;
  const compiled = compilePrefabShipSystems(doc, pin.catalogRevision);
  const { report } = compiled;
  expect(report.issues.filter((issue) => issue.severity === "error")).toEqual(
    [],
  );
  expect(report.power.modes.combat.balanceKw).toBeGreaterThan(0);
  expect(report.heat.modes.combat.balanceKw).toBeGreaterThan(0);
  expect(report.coolant.supplyLps).toBeGreaterThanOrEqual(
    report.coolant.demandLps,
  );
  expect(report.data.controlSlots).toBeGreaterThanOrEqual(
    report.data.controlSlotsUsed,
  );
  expect(report.weapons.ammo).toMatchObject([
    { type: "ac-30mm", stockRounds: 11_200, useRoundsPerS: 32 },
  ]);
  const devices = powerDevices(compiled.input, "combat");
  const first = stepPower(
    devices,
    report.networks,
    devices.map((d) => ({
      id: d.id,
      uuid: d.id,
      energyJ: d.capacityJ,
      running: false,
    })),
  );
  // The starter battery runs the first tick. Generation must sustain the next
  // one without continuing to draw down the store.
  expect(first.devices.find((d) => d.id === "mount:reactor")?.running).toBe(
    true,
  );
  const steady = stepPower(devices, report.networks, first.devices);
  expect(steady.networks.every((n) => n.dischargeJ === 0)).toBe(true);
  const availability = shipSystemsAvailability(compiled);
  for (const mount of doc.mounts) {
    const id = `mount:${mount.id}`;
    expect(availability[id]).toEqual({ power: 1, fuel: 1, performance: 1 });
    expect(first.supply[id]).toBe(1);
    expect(steady.supply[id]).toBe(1);
  }
});

test(
  "every ship that an operator issues has a pinned flight definition and blueprint",
  HEAVY,
  () =>
    every(
      [
        RJ_MARAUDER_PIN,
        FED_BASTION_PIN,
        AU_LUMEN_PIN,
        FED_SHUTTLE_PIN,
        FED_WAYFARER_PLAN_PIN,
        RJ_MARAUDER_PLAN_PIN,
        ...SHIP_PLAN_PINS,
      ],
      (pin) => {
        const template = trustedPrefabTemplate(pin.prefabId);
        expect(template.snapshot.sha256).toBe(pin.blueprintSha256);
        expect(template.catalogRevision).toBe(pin.catalogRevision);
        expect(
          flightDefinitionCatalogHash(
            prefabFlightModel(template.prefab, defaultPrefabComponentCatalog())
              .catalog,
          ),
        ).toBe(pin.flightDefinitionSha256);
        expect(prefabShipSpawner(pin.prefabId)).toMatchObject({
          blueprintSha256: pin.blueprintSha256,
          legacy: false,
        });
      },
    ),
);

test(
  "blueprint/flight pins and the occupied instance payload of every fleet ship stay qualified",
  HEAVY,
  () =>
    every(FEDERATION_FLEET_PINS, (pin) => {
      const doc = prefabById(pin.prefabId)!;
      const catalog = defaultPrefabComponentCatalog();
      const template = trustedPrefabTemplate(pin.prefabId);
      expect(template.snapshot.sha256).toBe(pin.blueprintSha256);
      expect(
        flightDefinitionCatalogHash(prefabFlightModel(doc, catalog).catalog),
      ).toBe(pin.flightDefinitionSha256);
      expect(pin.catalogRevision).toBe(catalog.revision);
      let serial = 0;
      const plan = planConstructionInstance(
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
        () =>
          `00000000-0000-4000-8000-${(++serial).toString(16).padStart(12, "0")}`,
      );
      expect(
        new TextEncoder().encode(JSON.stringify(plan.document)).byteLength,
      ).toBeLessThan(1_048_576);
      expect(
        new TextEncoder().encode(JSON.stringify(plan.mappings)).byteLength,
      ).toBeLessThan(1_048_576);
      expect(pin.issueStock).toEqual([
        {
          socketKey: "lock/shipyard.equipment.wall-locker",
          containerName: "Suit locker",
          kit: "eva-suit",
        },
      ]);
    }),
);

test(
  "Wren starter and explicit authored Wayfarer are registered as non-legacy spawners",
  HEAVY,
  () => {
    expect(REGISTERED_PREFAB_PINS.map((p) => p.prefabId)).toEqual([
      "fed.s.wren-plan",
      "fed.s.wren",
      "fed.m.wayfarer",
      ...FEDERATION_FLEET_PINS.map((p) => p.prefabId),
      "rj.m.marauder",
      "fed.l.bastion",
      "au.s.lumen-plan",
      "fed.s.shuttle-plan",
      "fed.m.wayfarer-plan",
      "rj.m.marauder-plan",
      ...SHIP_PLAN_PINS.map((p) => p.prefabId),
    ]);
    const nonLegacy = prefabShipSpawners().filter((s) => !s.legacy);
    expect(nonLegacy.map((s) => s.prefabId)).toEqual([
      "fed.s.wren-plan",
      "fed.s.wren",
      "fed.m.wayfarer",
      ...FEDERATION_FLEET_PINS.map((p) => p.prefabId),
      "rj.m.marauder",
      "fed.l.bastion",
      "au.s.lumen-plan",
      "fed.s.shuttle-plan",
      "fed.m.wayfarer-plan",
      "rj.m.marauder-plan",
      ...SHIP_PLAN_PINS.map((p) => p.prefabId),
    ]);
    expect(prefabShipSpawner("fed.s.wren")).toMatchObject({
      catalogRevision: FED_WREN_PIN.catalogRevision,
      blueprintSha256: FED_WREN_PIN.blueprintSha256,
      legacy: false,
    });
  },
);

test(
  "fed.s.wren pins equal the current grammar/catalog derivation (golden)",
  HEAVY,
  () => {
    const prefab = prefabById("fed.s.wren")!;
    const catalog = defaultPrefabComponentCatalog();
    expect(FED_WREN_PIN.catalogRevision).toBe(
      `${SHIP_COMPONENT_CATALOG_ID}@${SHIP_COMPONENT_CATALOG_REVISION}`,
    );
    expect(catalog.revision).toBe(FED_WREN_PIN.catalogRevision);
    const snapshot = compileConstruction(
      JSON.stringify(prefabConstructionDocument(prefab, catalog)),
    );
    expect(snapshot.sha256).toBe(FED_WREN_PIN.blueprintSha256);
    expect(trustedPrefabTemplate("fed.s.wren").snapshot.sha256).toBe(
      FED_WREN_PIN.blueprintSha256,
    );
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(prefab, catalog).catalog),
    ).toBe(FED_WREN_PIN.flightDefinitionSha256);
  },
);

test(
  "the spawned fed.s.wren instance document stays under the 1 MiB budget",
  HEAVY,
  () => {
    const template = trustedPrefabTemplate("fed.s.wren");
    let n = 0;
    const plan = planConstructionInstance(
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
      () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, "0")}`,
    );
    const documentBytes = JSON.stringify(plan.document).length;
    const idMapBytes = JSON.stringify(plan.mappings).length;
    expect(documentBytes).toBeLessThan(1_048_576);
    expect(idMapBytes).toBeLessThan(1_048_576);
  },
);

test(
  "live Wren r2 instances keep their pins: catalog revision 1 stays buildable and unchanged",
  HEAVY,
  () => {
    // The first release assigned Wren r2 against ship-components-v1@1. Its stored construction
    // document names that catalog; admission re-derives the layout and the flight resolver
    // compares the compiled definition with the stored pin, so both must still derive exactly.
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r2.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    const catalog = prefabComponentCatalogFor(FED_WREN_R2_PIN.catalogRevision);
    expect(catalog.revision).toBe(FED_WREN_R2_PIN.catalogRevision);
    const snapshot = compileConstruction(
      JSON.stringify(prefabConstructionDocument(legacy, catalog)),
    );
    expect(snapshot.sha256).toBe(FED_WREN_R2_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R2_PIN.flightDefinitionSha256);
    // New assignments use the current catalog; the legacy pin is not a registered spawner.
    expect(FED_WREN_PIN.catalogRevision).not.toBe(
      FED_WREN_R2_PIN.catalogRevision,
    );
    expect(prefabShipSpawner("fed.s.wren")?.blueprintSha256).toBe(
      FED_WREN_PIN.blueprintSha256,
    );
    expect(() => prefabComponentCatalogFor("ship-components-v1@0")).toThrow();
  },
);

test(
  "live Wren r3 instances keep their pins until an operator upgrades them to r4",
  HEAVY,
  () => {
    // Wren r3 (2026-09-28) was assigned against ship-components-v1@2, the same catalog as r4, so
    // only the grammar document differs. Its frozen document must still derive the r3 pins.
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r3.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect(legacy.revision).toBe(3);
    const catalog = prefabComponentCatalogFor(FED_WREN_R3_PIN.catalogRevision);
    expect(catalog.revision).toBe(FED_WREN_R4_PIN.catalogRevision);
    const snapshot = compileConstruction(
      JSON.stringify(prefabConstructionDocument(legacy, catalog)),
    );
    expect(snapshot.sha256).toBe(FED_WREN_R3_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R3_PIN.flightDefinitionSha256);
    // The registered spawner is r5; r3 is only an upgrade source.
    expect(FED_WREN_PIN.blueprintSha256).not.toBe(
      FED_WREN_R3_PIN.blueprintSha256,
    );
    expect(prefabById("fed.s.wren")!.revision).toBe(10);
    expect(prefabShipSpawner("fed.s.wren")?.blueprintSha256).toBe(
      FED_WREN_PIN.blueprintSha256,
    );
  },
);

test(
  "live Wren r3 instances keep their pins until an operator upgrades them to r4",
  HEAVY,
  () => {
    // Wren r4 (2026-09-28) was assigned against ship-components-v1@2 without roof mount tiles.
    // Its frozen document must still derive the r4 pins under the legacy catalog.
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r4.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect(legacy.revision).toBe(4);
    const catalog = prefabComponentCatalogFor(FED_WREN_R4_PIN.catalogRevision);
    expect(catalog.revision).not.toBe(FED_WREN_PIN.catalogRevision);
    const snapshot = compileConstruction(
      JSON.stringify(prefabConstructionDocument(legacy, catalog)),
    );
    expect(snapshot.sha256).toBe(FED_WREN_R4_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R4_PIN.flightDefinitionSha256);
    // The registered spawner is r8; r4 is only an upgrade source.
    expect(FED_WREN_PIN.blueprintSha256).not.toBe(
      FED_WREN_R4_PIN.blueprintSha256,
    );
    expect(prefabById("fed.s.wren")!.revision).toBe(10);
    expect(prefabShipSpawner("fed.s.wren")?.blueprintSha256).toBe(
      FED_WREN_PIN.blueprintSha256,
    );
  },
);

test(
  "live Wren r5 instances keep their pins until an operator upgrades them to r6",
  HEAVY,
  () => {
    // Wren r5 (2026-09-29) was assigned against ship-components-v1@3 (four-way RCS nozzles at the
    // cluster anchor). Catalogue revision 4 changes only newly pinned documents: the frozen r5
    // document still derives the r5 blueprint and flight definition pins.
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r5.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect(legacy.revision).toBe(5);
    const catalog = prefabComponentCatalogFor(FED_WREN_R5_PIN.catalogRevision);
    expect(catalog.revision).not.toBe(FED_WREN_PIN.catalogRevision);
    expect(
      compileConstruction(
        JSON.stringify(prefabConstructionDocument(legacy, catalog)),
      ).sha256,
    ).toBe(FED_WREN_R5_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R5_PIN.flightDefinitionSha256);
    expect(FED_WREN_PIN.blueprintSha256).not.toBe(
      FED_WREN_R5_PIN.blueprintSha256,
    );
  },
);

test(
  "live Wren r6 instances keep their pins until an operator upgrades them",
  HEAVY,
  () => {
    // Wren r6 (FLIGHT-IFCS) has no ship logic: its frozen document still derives the r6 pins under
    // the same catalogue revision as r7 and r8 (same flight definition, new blueprint).
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r6.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect(legacy.revision).toBe(6);
    expect(legacy.logic).toBeUndefined();
    const catalog = prefabComponentCatalogFor(FED_WREN_R6_PIN.catalogRevision);
    expect(catalog.revision).toBe(FED_WREN_PIN.catalogRevision);
    expect(
      compileConstruction(
        JSON.stringify(prefabConstructionDocument(legacy, catalog)),
      ).sha256,
    ).toBe(FED_WREN_R6_PIN.blueprintSha256);
    expect(FED_WREN_PIN.flightDefinitionSha256).not.toBe(
      FED_WREN_R6_PIN.flightDefinitionSha256,
    );
    expect(FED_WREN_PIN.blueprintSha256).not.toBe(
      FED_WREN_R6_PIN.blueprintSha256,
    );
    expect(prefabById("fed.s.wren")!.revision).toBe(10);
  },
);

test(
  "live Wren r7 instances keep their pins until an operator upgrades them to r8",
  HEAVY,
  () => {
    // Wren r7 (EVA-2) has ship logic but no storage fixtures: its frozen document still derives
    // the r7 pins. r8 only adds the suit locker, so the flight definition is unchanged.
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r7.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect(legacy.revision).toBe(7);
    expect(legacy.logic).toBeDefined();
    expect(legacy.fixtures).toBeUndefined();
    const catalog = prefabComponentCatalogFor(FED_WREN_R7_PIN.catalogRevision);
    expect(catalog.revision).toBe(FED_WREN_PIN.catalogRevision);
    expect(
      compileConstruction(
        JSON.stringify(prefabConstructionDocument(legacy, catalog)),
      ).sha256,
    ).toBe(FED_WREN_R7_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R7_PIN.flightDefinitionSha256);
    expect(FED_WREN_PIN.flightDefinitionSha256).not.toBe(
      FED_WREN_R7_PIN.flightDefinitionSha256,
    );
    expect(FED_WREN_PIN.blueprintSha256).not.toBe(
      FED_WREN_R7_PIN.blueprintSha256,
    );
    // r7 is r9 without the suit locker or black-start battery.
    const r9 = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r9.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    const { fixtures, ...rest } = r9;
    expect(fixtures?.map((f) => f.id)).toEqual(["suit-locker"]);
    expect({
      ...rest,
      mounts: rest.mounts.filter((m) => m.id !== "battery"),
      revision: 7,
    }).toEqual(legacy);
  },
);

test(
  "live Wren r8 retains its frozen pins and can upgrade to r10",
  HEAVY,
  () => {
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r8.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    const catalog = prefabComponentCatalogFor(FED_WREN_R8_PIN.catalogRevision);
    expect(
      compileConstruction(
        JSON.stringify(prefabConstructionDocument(legacy, catalog)),
      ).sha256,
    ).toBe(FED_WREN_R8_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R8_PIN.flightDefinitionSha256);
    const r9 = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r9.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect({
      ...r9,
      revision: 8,
      mounts: r9.mounts.filter((m) => m.id !== "battery"),
    }).toEqual(legacy);
  },
);

test(
  "live Wren r9 retains its frozen sloped-bow pins and can upgrade to r10",
  HEAVY,
  () => {
    const legacy = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("./fixtures/fed-s-wren-r9.prefab.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    expect(legacy.revision).toBe(9);
    const catalog = prefabComponentCatalogFor(FED_WREN_R9_PIN.catalogRevision);
    expect(
      compileConstruction(
        JSON.stringify(prefabConstructionDocument(legacy, catalog)),
      ).sha256,
    ).toBe(FED_WREN_R9_PIN.blueprintSha256);
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(legacy, catalog).catalog),
    ).toBe(FED_WREN_R9_PIN.flightDefinitionSha256);
    expect(FED_WREN_PIN.blueprintSha256).not.toBe(
      FED_WREN_R9_PIN.blueprintSha256,
    );
    expect(FED_WREN_PIN.flightDefinitionSha256).not.toBe(
      FED_WREN_R9_PIN.flightDefinitionSha256,
    );
  },
);

test(
  "authored Wayfarer pins equal its strict contract derivation",
  HEAVY,
  () => {
    const prefab = prefabById(FED_WAYFARER_PIN.prefabId)!,
      catalog = defaultPrefabComponentCatalog();
    expect(
      compileConstruction(
        JSON.stringify(prefabConstructionDocument(prefab, catalog)),
      ).sha256,
    ).toBe(FED_WAYFARER_PIN.blueprintSha256);
    expect(trustedPrefabTemplate(prefab.id).snapshot.sha256).toBe(
      FED_WAYFARER_PIN.blueprintSha256,
    );
    expect(
      flightDefinitionCatalogHash(prefabFlightModel(prefab, catalog).catalog),
    ).toBe(FED_WAYFARER_PIN.flightDefinitionSha256);
    expect(FED_WAYFARER_PIN.issueEmptyStorage).toBe(true);
  },
);

test("a ship is checked once, and every later one of its kind is the same ship", () => {
  const first = trustedPrefabTemplate("fed.s.wren");
  expect(trustedPrefabTemplate("fed.s.wren")).toBe(first);
  // Another catalogue may change what a part is, so it is checked afresh.
  const catalog = {
    ...defaultPrefabComponentCatalog(),
    revision: "ship-components-v1@other",
  };
  expect(() => trustedPrefabTemplateFor(first.prefab, catalog)).toThrow();
  const place = (bodyRadiusM = 0.3) => {
    let n = 0;
    return planConstructionInstance(
      first.snapshot,
      {
        blueprintRevisionId: first.blueprintRevisionId,
        expectedBlueprintSha256: first.snapshot.sha256,
        sourceDeckId: PREFAB_DECK_ID,
        bodyRadiusM,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        objectCollisionBindings: [],
      },
      () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    );
  };
  const a = place();
  a.spawn.positionM[0] += 100;
  const b = place();
  expect(b.spawn.positionM[0]).toBeCloseTo(a.spawn.positionM[0] - 100);
  expect(b).toEqual({ ...a, spawn: b.spawn });
  // Two placed ships of one kind also share what is worked out from their stored plan.
  const stored = () => structuredClone(first.prefab);
  const shared = sharedShipPrefab(stored(), first.catalogRevision);
  expect(shared).toEqual(first.prefab);
  expect(sharedShipPrefab(stored(), first.catalogRevision)).toBe(shared);
  expect(sharedShipPrefab(stored(), "another")).not.toBe(shared);
  // Its rooms are worked out once. The plan of an editor may change, so there they are not kept.
  expect(deriveInterior(shared)).toBe(deriveInterior(shared));
  expect(deriveInterior(shared)).toEqual(deriveInterior(first.prefab));
  expect(deriveInterior(first.prefab)).not.toBe(deriveInterior(first.prefab));
  // The place to stand was found for one body, and is not lent to a wider one.
  expect(() => place(3.9)).toThrow("No safe spawn");
});
