import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import {
  VIEW_NAMES,
  playViewScenario,
  show,
} from "./view-scenario-test-support";

/** Views read the plain `character` table when the database has no place rows, as before #498. */
function withoutPlaces(ctx: any) {
  return {
    ...ctx,
    db: Object.create(ctx.db, { characterPlace: { value: undefined } }),
  };
}
/** Counts how often a view reads the row that changes at every walking step. */
function watched(ctx: any, read: () => void) {
  const real = ctx.db.character,
    watch = (index: any, method: string) => ({
      [method]: (key: unknown) => {
        read();
        return index[method](key);
      },
    });
  return {
    ...ctx,
    db: Object.create(ctx.db, {
      character: {
        value: {
          id: watch(real.id, "find"),
          by_owner: watch(real.by_owner, "filter"),
          by_ship: watch(real.by_ship, "filter"),
          iter: () => (read(), real.iter()),
          count: () => (read(), real.count()),
        },
      },
    }),
  };
}

describe("a scenario with an owner, a guest and a stranger", () => {
  const different: string[] = [],
    untrue: string[] = [],
    seen = new Map<string, Set<string>>(),
    reads: Record<string, Set<string>> = { owner: new Set(), guest: new Set() };
  let guestSaw = 0,
    guestDidNotSee = 0,
    moments = 0;
  beforeAll(() => {
    // Only collects: the test database hides an error thrown while it is in use.
    playViewScenario(({ world, sessions, ids, what }) => {
      moments++;
      const { db } = world.harness;
      for (const {
        id,
        owner,
        name,
        shipId,
        connected,
      } of db.character.iter()) {
        const place = db.characterPlace.id.find(id);
        if (
          !place?.owner.isEqual(owner) ||
          place.name !== name ||
          place.shipId !== shipId ||
          place.connected !== connected ||
          !place.placed
        )
          untrue.push(`${what}: ${name}`);
      }
      for (const [who, session] of Object.entries(sessions)) {
        const ctx = world.harness.viewContext(session.auth);
        for (const name of VIEW_NAMES) {
          const now = show(name, ctx);
          if (now !== show(name, withoutPlaces(ctx)) || now.startsWith("threw"))
            different.push(`${what}: ${name} for ${who}`);
          if (!seen.has(name)) seen.set(name, new Set());
          seen.get(name)!.add(now);
          if (reads[who] && what.startsWith("both walk"))
            show(
              name,
              watched(ctx, () => reads[who]!.add(name)),
            );
          if (
            who === "guest" &&
            name === "currentInteriorCrew" &&
            what.startsWith("guest at")
          )
            if (now.includes(ids.owner)) guestSaw++;
            else guestDidNotSee++;
        }
      }
    });
  }, 180_000);

  test("place rows always repeat the character rows", () => {
    expect(untrue).toEqual([]);
  });
  test("every view shows everybody the same as from the character row", () => {
    expect(different).toEqual([]);
    // The scenario really exercises the views: rooms hide people, and rows come and go.
    expect(guestSaw).toBeGreaterThan(3);
    expect(guestDidNotSee).toBeGreaterThan(3);
    expect(moments).toBeGreaterThan(80);
    expect(VIEW_NAMES.length).toBeGreaterThan(120);
    for (const name of [
      "ownInventoryItems",
      "ownCharacterVitals",
      "ownCombat",
      "ownEvaBody",
      "ownActiveCharacter",
      "visibleCrewPresentation",
      "visibleCombatActions",
      "visibleGroundItems",
      "visibleMedkitUse",
    ])
      expect(seen.get(name)!.size, name).toBeGreaterThan(1);
  });
  // A view on these lists runs again at every walking step. Add one only when it needs the exact
  // position, and never inventory, vitals or the player's own combat.
  test("walking runs only the views that show or measure a position", () => {
    // A visitor sees only the rooms in view, which depends on where everybody stands.
    const guest = [
      "currentInteriorCrew",
      "ownCharacters",
      "ownConstructionDoors",
      "ownInteriorVisibility",
      "ownItemDefinitionPins",
      "ownReachableCargoContainers",
      "ownReachableCargoItems",
      "ownReachableCargoSlotPolicies",
      "ownShipAtmosphere",
      "visibleCombatActions",
      "visibleCrewPresentation",
      "visibleShipLogic",
    ];
    const own = [
      "currentInteriorCrew",
      "ownCharacters",
      "ownInteractions",
      "ownInteriorVisibility",
      "ownItemDefinitionPins",
      "ownReachableCargoContainers",
      "ownReachableCargoItems",
      "ownReachableCargoSlotPolicies",
      "ownShipSwitches",
    ];
    expect({
      owner: [...reads.owner!].sort(),
      guest: [...reads.guest!].sort(),
    }).toEqual({ owner: own, guest });
  });
});

test("every write of a character goes through character-place.ts", () => {
  const here = new URL("./", import.meta.url);
  const direct = readdirSync(here)
    .filter(
      (f) =>
        f.endsWith(".ts") &&
        !/test/.test(f) &&
        f !== "character-place.ts" &&
        /db\s*\.character\s*\.(insert|delete|clear|id\s*\.(update|delete))\b/.test(
          readFileSync(new URL(f, here), "utf8"),
        ),
    )
    .sort();
  expect(direct, "use saveCharacter or insertCharacter").toEqual([]);
});
