import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { fillPlaces } from "./character-place";
import { syncSight } from "./character-sight";
import {
  type ScenarioMoment,
  VIEW_NAMES,
  answer,
  playViewScenario,
  show,
} from "./view-scenario-test-support";

/** Views read the plain rows when the database has no remembered ones, as before #498 and #512. */
function withoutPlaces(ctx: any) {
  return {
    ...ctx,
    db: Object.create(ctx.db, {
      characterPlace: { value: undefined },
      characterSight: { value: undefined },
      shipPlace: { value: undefined },
      shipCell: { value: undefined },
      systemPlace: { value: undefined },
      spaceContacts: { value: undefined },
      shipPowerLevel: { value: undefined },
    }),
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

/** Moments at which the table is emptied, as when a release adds it to a running game. */
const UPGRADES = [
  "both aboard, step 1",
  "guest lies dead, step 1",
  "owner is seated, step 1",
  "owner floats, step 1",
  "owner is away, step 1",
  "the second character, step 1",
];

describe("a scenario with an owner, a guest and a stranger", () => {
  const different: string[] = [],
    untrue: string[] = [],
    upgraded: string[] = [],
    seen = new Map<string, Set<string>>(),
    reads: Record<string, Set<string>> = { owner: new Set(), guest: new Set() },
    readsNearItem = { owner: new Set<string>(), guest: new Set<string>() };
  let guestSaw = 0,
    guestDidNotSee = 0,
    moments = 0,
    wrongRows = 0;
  /** The moment after an upgrade: the table exists and is empty. Then the first world step. */
  const upgrade = ({ world, sessions, what }: ScenarioMoment) => {
    const { harness } = world,
      { db } = harness,
      shown = () =>
        Object.entries(sessions).flatMap(([who, session]) => {
          const ctx = harness.viewContext(session.auth);
          return VIEW_NAMES.map((name) => ({
            view: `${what}: ${name} for ${who}`,
            now: show(name, ctx),
          }));
        }),
      before = shown(),
      same = (when: string) =>
        shown().forEach(({ view, now }, i) => {
          if (now !== before[i]!.now) different.push(`${when}, ${view}`);
        });
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      for (const place of [...ctx.db.characterPlace.iter()])
        ctx.db.characterPlace.id.delete(place.id);
      for (const sight of [...ctx.db.characterSight.iter()])
        ctx.db.characterSight.id.delete(sight.id);
    });
    if (db.characterPlace.count() !== 0n) untrue.push(`${what}: not emptied`);
    same("upgraded");
    harness.withReducerTx(world.operatorAuth, (ctx) => fillPlaces(ctx.db));
    same("filled");
    // Rows worked out for another plan, deck, ship, set of doors or owner answer for nobody.
    const sights = () => [...db.characterSight.iter()];
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      for (const row of [...ctx.db.character.iter()]) syncSight(ctx.db, row);
    });
    same("worked out again");
    const all = JSON.stringify(
      sights().flatMap((s) => JSON.parse(s.visibleRoomsJson)),
    );
    for (const wrong of [
      { plan: "0/other" },
      { deckId: "other" },
      { instanceId: "other" },
      { openDoors: "owner" },
      { openDoors: "some|door" },
    ]) {
      const right = sights();
      const write = (rows: typeof right) =>
        harness.withReducerTx(world.operatorAuth, (ctx) => {
          for (const row of rows) ctx.db.characterSight.id.update(row);
        });
      write(
        right.map((row) => ({
          ...row,
          ...wrong,
          visibleRoomsJson: all,
          ...("openDoors" in wrong ? {} : { roomsJson: "[]" }),
        })),
      );
      same(JSON.stringify(wrong));
      write(right);
      wrongRows += right.length;
    }
    upgraded.push(what);
  };
  beforeAll(() => {
    // Only collects: the test database hides an error thrown while it is in use.
    playViewScenario((moment) => {
      const { world, sessions, ids, what } = moment;
      moments++;
      if (UPGRADES.includes(what)) upgrade(moment);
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
          if (
            answer(name, ctx) !== answer(name, withoutPlaces(ctx)) ||
            now.startsWith("threw")
          )
            different.push(`${what}: ${name} for ${who}`);
          if (!seen.has(name)) seen.set(name, new Set());
          seen.get(name)!.add(now);
          const read = what.startsWith("both walk")
            ? reads[who]
            : what.startsWith("walking near a dropped item")
              ? readsNearItem[who as "owner" | "guest"]
              : undefined;
          if (read)
            show(
              name,
              watched(ctx, () => read.add(name)),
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
  test("an upgrade shows the same before and after the table is filled", () => {
    // In a visit, dead, seated, outside, disconnected, and an account with two characters.
    expect(upgraded).toEqual(UPGRADES);
    expect(wrongRows).toBeGreaterThan(30);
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
    // Which rooms a visitor sees comes from character_sight (#511), not from the position.
    const guest = [
      "currentInteriorCrew",
      "ownCharacters",
      "ownReachableCargoContainers",
      "ownReachableCargoItems",
      "ownReachableCargoSlotPolicies",
    ];
    const own = [
      "currentInteriorCrew",
      "ownCharacters",
      "ownInteractions",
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
  test("near a dropped item the views of what it is stay out", () => {
    const more = (who: "owner" | "guest") =>
      [...readsNearItem[who]].filter((name) => !reads[who]!.has(name)).sort();
    expect({ owner: more("owner"), guest: more("guest") }).toEqual({
      // It is the owner's own item, so it is part of their inventory while it lies there.
      owner: [
        "ownGroundItems",
        "ownInventoryContainers",
        "ownInventoryItems",
        "visibleGroundItems",
      ],
      guest: ["visibleGroundItems"],
    });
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
  const walks = readdirSync(here).filter(
    (f) =>
      f.endsWith(".ts") &&
      !/test/.test(f) &&
      readFileSync(new URL(f, here), "utf8").includes("saveWalkStep(ctx"),
  );
  expect(walks.sort(), "only the steps inside walkFor").toEqual([
    "character-place.ts",
    "construction-instances.ts",
    "index.ts",
  ]);
});
