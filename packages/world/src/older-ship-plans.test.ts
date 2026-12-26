import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { prefabById, publishedPrefab } from "@sidereal/content/prefabs";
import {
  readShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import {
  fitBerth,
  shipBerths,
  shipDockProfile,
  withWorkingDoors,
} from "@sidereal/sim/station-docking";
import {
  PREFAB_UPGRADE_SOURCES,
  type PinnedPrefabShip,
} from "./prefab-ship-pins";
import { REPLACEABLE_PINS } from "./ship-replace";

// A browser gets every ship as "this design, this revision". A release that raises a plan leaves the
// ships that fly on the older one until an operator upgrades them, so the page has to know both (#1603).

/** The name of a pin gives the revision. Where it does not, it is the plan of today. */
const revisionOf = ({ description, prefabId }: PinnedPrefabShip) =>
  Number(
    /(?:\br|profile)(\d+)(?:; legacy live instances)?\)$/.exec(
      description,
    )?.[1] ?? prefabById(prefabId)!.revision,
  );
/** The plans that are not sold any more. */
const fixtureOf = (id: string, revision: number) =>
  new URL(
    `./fixtures/${id.replaceAll(".", "-")}-r${revision}.prefab.json`,
    import.meta.url,
  );
/** All that others see or use of a ship from outside: walls, airlocks, buttons in the hull, berths. */
function outside(doc: ShipPrefabDocumentV1, catalogRevision: string) {
  const catalog = prefabComponentCatalogFor(catalogRevision),
    eva = prefabEvaModel(doc, catalog),
    logic = shipLogicModel(doc, catalog),
    doors = new Set(logic?.doors.map(({ doorId }) => doorId)),
    profile = withWorkingDoors(shipDockProfile(eva, doc.sizeClass), (id) =>
      doors.has(id),
    );
  return {
    eva,
    doors: logic?.doors.filter(({ exterior }) => exterior),
    buttons: logic?.panels.filter(({ side }) => side === "exterior"),
    profile,
    berths: shipBerths(KEYSTONE_PLAN).map(({ id }) =>
      fitBerth(KEYSTONE_PLAN, id, profile),
    ),
  };
}

/** Designs from before the plans of today, whose hull or airlocks became others. None is issued any more;
 * a page draws them from afar as the design of today, and their pilot docks by the ship's own document. */
const CHANGED_OUTSIDE = [
  "fed.l.bastion r4",
  "fed.m.wayfarer r1",
  "fed.s.wren r2",
  "fed.s.wren r3",
  "fed.s.wren r4",
  "fed.s.wren r5",
  "fed.s.wren r6",
  "rj.m.marauder r4",
];

it("knows every plan that a flying ship may have, but those whose outside changed", () => {
  const unknown = REPLACEABLE_PINS.filter(
    (pin) => !publishedPrefab(pin.prefabId, BigInt(revisionOf(pin))),
  ).map((pin) => `${pin.prefabId} r${revisionOf(pin)}`);
  expect(unknown.sort()).toEqual(CHANGED_OUTSIDE);
});

const kept = PREFAB_UPGRADE_SOURCES.filter((pin) =>
  existsSync(fixtureOf(pin.prefabId, revisionOf(pin))),
).map((pin) => [`${pin.prefabId} r${revisionOf(pin)}`, pin] as const);

it("keeps the older plans to compare with", () => {
  // These four are older than the fixtures.
  const without = PREFAB_UPGRADE_SOURCES.filter(
    (pin) => !kept.some(([, k]) => k === pin),
  ).map((pin) => `${pin.prefabId} r${revisionOf(pin)}`);
  expect(without.sort()).toEqual([
    "fed.l.bastion r4",
    "fed.m.wayfarer r1",
    "fed.m.wayfarer r2",
    "rj.m.marauder r4",
  ]);
});

it("shows every older plan from outside as it is", () =>
  every(kept, (name, pin) => {
    const revision = revisionOf(pin),
      old = readShipPrefab(
        JSON.parse(readFileSync(fixtureOf(pin.prefabId, revision), "utf8")),
      ),
      known = publishedPrefab(pin.prefabId, BigInt(revision));
    expect(old.revision).toBe(revision);
    if (!known) return expect(CHANGED_OUTSIDE).toContain(name);
    expect(outside(known, pin.catalogRevision)).toEqual(
      outside(old, pin.catalogRevision),
    );
  }));
