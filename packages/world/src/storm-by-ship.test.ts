/** Two minutes in the heart of a plasma storm on the real module, for one ship of each class. */
import { newMapZone } from "@sidereal/content/zones";
import {
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { HAZARD } from "@sidereal/sim/area-hazards";
import { expect, test } from "vitest";
import { pilotedShip } from "./pilot-test-support";
import { CURRENT_SHIP_PINS } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { publishZones } from "./zones";

/** What happens to a ship whose pilot stays, in seconds after the harm begins. */
function twoMinutes(prefabId: string, seed: number) {
  const ship = pilotedShip(
      `storm-${prefabId}`,
      CURRENT_SHIP_PINS.find((pin) => pin.prefabId === prefabId)!,
      seed,
    ),
    { db, shipId } = ship,
    { systemId, x, y } = ship.motion(),
    outside = shipPrefabBinding(db, shipId)!
      .doc.mounts.filter(({ attach }) => attach === "top" || attach === "face")
      .map(({ id }) => `mount:${id}`),
    sides = () => [...db.shieldSector.by_ship.filter(shipId)],
    charge = () => sides().reduce((sum, { chargeHp }) => sum + chargeHp, 0),
    hurt = () =>
      [...db.shipComponentDamage.iter()].filter(
        (d) => d.shipId === shipId && d.hp < d.maxHp,
      ),
    partOf = ({ id }: { id: string }) => id.slice(shipId.length + 1);
  // The generators need a while to fill the shield.
  ship.stepShipPowerTicks(20 * 70);
  const full = charge();
  ship.operator((ctx) => {
    const map = ctx.db.systemMapDefinition.id.find(systemId),
      doc: SystemMapDocument = map
        ? JSON.parse(map.documentJson)
        : newSystemMap(systemId, []);
    const area = {
      ...newMapZone("storm"),
      ...{ name: "Storm", shape: "ellipsoid" as const, x, y, height: 0 },
      ...{ width: 12_000, length: 12_000, depth: 4_000 },
      ambience: { look: "plasma-storm" },
    };
    publishZones(ctx, { ...doc, zones: [area] }, 1n);
  });
  ship.stepWorldTicks((HAZARD.tellS - 1) * 20);
  const early = { hurt: hurt().length, charge: charge() };
  let emptyAt: number | undefined, wornAt: number | undefined;
  for (let s = 0; s < 121; s++) {
    ship.stepWorldTicks(20);
    if (full && charge() < 1) emptyAt ??= s;
    if (hurt().length) wornAt ??= s;
  }
  const worn = hurt();
  return {
    ...{ full, early, emptyAt, wornAt, left: charge() / (full || 1) },
    worst: Math.min(1, ...worn.map(({ hp, maxHp }) => hp / maxHp)),
    ...{ worn: worn.length, outside: outside.length },
    inside: worn.map(partOf).filter((id) => !outside.includes(id)),
    holes: [...db.shipVoxelDamage.by_ship.filter(shipId)].length,
  };
}

test.each([
  ["fed.s.wren-plan", 71],
  ["fed.m.wayfarer-plan", 72],
  ["fed.l.bastion-plan", 73],
])(
  "%s in the heart of a plasma storm",
  (id, seed) => {
    const r = twoMinutes(id, seed);
    console.log(id, JSON.stringify(r));
    // Told first, and only what stands outside the hull ever wears.
    expect(r.early).toEqual({ hurt: 0, charge: r.full });
    expect(r.inside).toEqual([]);
    expect(r.holes).toBe(0);
    expect(r.worst).toBeGreaterThanOrEqual(HAZARD.leastShare);
  },
  240_000,
);
