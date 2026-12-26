/** The heart of a plasma storm on the real module, for one ship of each class. */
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
function heartOfStorm(prefabId: string, seed: number) {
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
  let wornAt: number | undefined;
  for (let s = 0; s < 46; s++) {
    ship.stepWorldTicks(20);
    if (hurt().length) wornAt ??= s;
  }
  const worn = hurt();
  return {
    ...{ full, early, wornAt, left: charge() / (full || 1) },
    worst: Math.min(1, ...worn.map(({ hp, maxHp }) => hp / maxHp)),
    inside: worn.map(partOf).filter((id) => !outside.includes(id)),
    holes: [...db.shipVoxelDamage.by_ship.filter(shipId)].length,
  };
}

/** Measured over two minutes on 2026-12-26: a Wren has 94 % of its worst outside part left, a Wayfarer
 * 97 %, and a Bastion 97 % of its shield. Less time is enough to tell them apart. */
test.each([
  // No shield: the outside parts wear from the beginning.
  { id: "fed.s.wren-plan", seed: 71, wornS: [0, 4] },
  // One small generator on a hull of 750 m² and more holds for a few seconds (#1881).
  { id: "fed.m.crest-plan", seed: 74, wornS: [4, 9] },
  // One medium generator: half a minute.
  { id: "fed.m.wayfarer-plan", seed: 72, wornS: [26, 34] },
  // One large generator gives more than the storm takes.
  { id: "fed.l.bastion-plan", seed: 73, wornS: undefined },
])(
  "$id in the heart of a plasma storm",
  ({ id, seed, wornS }) => {
    const r = heartOfStorm(id, seed);
    // Told first, and only what stands outside the hull ever wears.
    expect(r.early).toEqual({ hurt: 0, charge: r.full });
    expect(r.inside).toEqual([]);
    expect(r.holes).toBe(0);
    if (wornS) {
      expect(r.wornAt).toBeGreaterThanOrEqual(wornS[0]!);
      expect(r.wornAt).toBeLessThanOrEqual(wornS[1]!);
      expect(r.worst).toBeGreaterThan(0.9);
    } else {
      expect(r.wornAt).toBeUndefined();
      expect(r.left).toBeGreaterThan(0.9);
    }
  },
  240_000,
);
