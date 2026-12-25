import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { MAPPED_FIELDS } from "@sidereal/content/mapped-fields";
import { ACUBENS } from "@sidereal/content/star-systems";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import {
  fieldRocksInCell,
  fieldWorldBounds,
} from "@sidereal/sim/asteroid-fields";
import {
  FIELD_FLIGHT_PLANE_MARGIN_M,
  resolveProceduralFieldRock,
  rockInCircle,
} from "./asteroid-fields";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { PIRATE_BASES } from "./pirate-ships";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { ROCK_CLEAR_M } from "./station-rocks";

function rocksOf(field: SystemMapDocument["fields"][number], systemId = "") {
  const { minX, maxX, minY, maxY } = fieldWorldBounds(field),
    rocks = [];
  for (let x = Math.floor(minX / 400); x <= maxX / 400; x++)
    for (let y = Math.floor(minY / 400); y <= maxY / 400; y++)
      rocks.push(...fieldRocksInCell(field, undefined, x, y, { systemId }));
  return rocks;
}

test("a ship meets the rocks of every field that has something to mine", () => {
  for (const { fields, key } of MAPPED_FIELDS)
    for (const field of fields.filter((f) => f.materials?.length)) {
      const rocks = rocksOf(field),
        met = rocks.filter(
          (r) => Math.abs(r.height) <= r.radius + FIELD_FLIGHT_PLANE_MARGIN_M,
        );
      expect(rocks.length, field.name).toBeGreaterThan(0);
      expect(met.length / rocks.length, field.name).toBeGreaterThan(0.8);
      // Shots too, where the game does not mix in rocks further down.
      if (key === ACUBENS.key)
        for (const r of rocks)
          expect(Math.abs(r.height)).toBeLessThan(r.radius);
    }
});

test("the rocks of Acubens leave every way out of the gate and the pirate's round free", () => {
  const kept = JSON.parse(
      readFileSync(
        new URL("../../content/src/systems/acubens.json", import.meta.url),
        "utf8",
      ),
    ) as SystemMapDocument,
    rocks = ACUBENS.map.fields.flatMap((f) => rocksOf(f)),
    gate = ACUBENS.gate!;
  expect(kept.fields).toEqual(ACUBENS.map.fields);
  for (const rock of rocks) {
    const from = Math.hypot(rock.x - gate.x, rock.y - gate.y) - rock.radius;
    expect(from).toBeGreaterThan(ROCK_CLEAR_M);
    for (const to of ACUBENS.map.bodies) {
      const [dx, dy] = [to.x - gate.x, to.y - gate.y],
        far = Math.hypot(dx, dy),
        along = Math.max(
          0,
          Math.min(
            1,
            ((rock.x - gate.x) * dx + (rock.y - gate.y) * dy) / far ** 2,
          ),
        ),
        off = Math.hypot(
          rock.x - gate.x - dx * along,
          rock.y - gate.y - dy * along,
        );
      expect(off - rock.radius, to.name).toBeGreaterThan(200);
    }
    // It patrols 350 m around the middle.
    for (const base of PIRATE_BASES)
      expect(Math.hypot(rock.x - base.x, rock.y - base.y)).toBeGreaterThan(450);
  }
});

test("rocks that come into the plane of flight leave a ship that stands there alone", () => {
  const ship = pilotedShip("acubens-rocks", FED_WREN_PLAN_PIN),
    { db, shipId } = ship,
    field = ACUBENS.map.fields[0]!,
    rocks = rocksOf(field, ACUBENS.id),
    under = rocks[Math.floor(rocks.length / 2)]!;
  ship.operator((ctx) => {
    worldModule.operatorOpenStarSystem(ctx, {
      ...{ operationId: "acubens-open", key: "acubens", open: true },
    });
    // The map as it was before: all rocks far below.
    const row = ctx.db.systemMapDefinition.id.find(ACUBENS.id)!,
      doc = JSON.parse(row.documentJson) as SystemMapDocument;
    ctx.db.systemMapDefinition.id.update({
      ...row,
      documentJson: JSON.stringify({
        ...doc,
        fields: doc.fields.map((f) => ({ ...f, height: -70 })),
      }),
    });
    const admission = ctx.db.worldAdmission.characterId.find(ship.characterId)!;
    ctx.db.worldAdmission.characterId.update({
      ...admission,
      systemId: ACUBENS.id,
    });
  });
  const at = { x: under.x + 3, y: under.y, vx: 0, vy: 0 };
  ship.move({ systemId: ACUBENS.id, ...at });
  const { revision } = db.systemMapDefinition.id.find(ACUBENS.id)!;
  ship.operator((ctx) =>
    worldModule.operatorApplySystemFields(ctx, {
      ...{ operationId: "acubens-in-plane", system: "acubens", dryRun: false },
      expectedRevision: revision,
    }),
  );
  ship.operator((ctx) => {
    const there = (id: string) =>
      resolveProceduralFieldRock(ctx.db, ACUBENS.id, id);
    expect(there(under.id)).toBeUndefined();
    expect(rockInCircle(ctx.db, ACUBENS.id, at, 90)).toBe(false);
    // The others are there, and it comes back elsewhere.
    expect(rocks.filter(({ id }) => there(id)).length).toBeGreaterThan(
      rocks.length - 6,
    );
    expect(
      ctx.db.asteroidRockState.rockId.find(under.id)!.depletedUntilMicros,
    ).toBeGreaterThan(0n);
  });
  ship.stepWorldTicks(20);
  const now = db.shipWorldMotion.shipId.find(shipId)!;
  expect(Math.hypot(now.x - at.x, now.y - at.y)).toBeLessThan(0.5);
}, 60_000);
