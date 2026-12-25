import { expect, test } from "vitest";
import { saveCharacter } from "./character-place";
import { constructionInteractionView } from "./construction-interactions";
import { gameView } from "./auth";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { ownShipSwitches } from "./ship-switches";

test("seats and switches in reach are right at every place, and are asked again only where they change", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PIN);
  const alice = w.connectDevPlayer("stand-alice"),
    { characterId } = w.enterPlayer(alice, "Alice"),
    { db } = w.harness as any;
  w.stepWorldTicks(3);
  const me = () => db.character.id.find(characterId);
  let looked = 0;
  /** The views as they run, and how often they read the exact position. */
  const watching = Object.create(db, {
    character: {
      value: Object.create(db.character, {
        id: {
          value: {
            find: (id: string) => (looked++, db.character.id.find(id)),
          },
        },
      }),
    },
  });
  /** `remember`: as a view. Otherwise as a reducer, which always asks the position itself. */
  const lists = (remember = true) =>
    [constructionInteractionView, ownShipSwitches].map((list) => {
      const view = remember ? gameView(list as never) : list,
        ctx = { db: remember ? watching : db, sender: alice.identity };
      return (view(ctx as never) as any[])
        .filter((row) => row.reachable || row.atConsole)
        .map((row) => row.placementId ?? row.mountId)
        .sort();
    });
  const mark = () =>
    ["interactions", "switches"]
      .map((list) => db.viewMark.id.find(`stand|${list}|${characterId}`)?.mark)
      .join();
  const go = (x: number, y: number, keep = true) => {
    const row = me();
    try {
      w.harness.withReducerTx(alice.auth, (ctx: any) => {
        saveCharacter(ctx, { ...row, localX: x, localY: y });
        if (!keep) throw Error("undone");
      });
    } catch (error) {
      if (keep) throw error;
    }
  };
  const start = me();
  lists();
  go(start.localX + 0.01, start.localY);
  lists();

  const seen = new Set<string>();
  let last = lists(false),
    same = 0,
    moved = 0;
  for (let i = 0; i < 120; i++) {
    const before = mark();
    go(start.localX + 2 * Math.sin(i / 9), start.localY + 3 * Math.sin(i / 23));
    // A step that was undone leaves nothing behind.
    if (i % 10 === 5) go(start.localX + 40, start.localY, false);
    const right = lists(false);
    seen.add(JSON.stringify(right));
    looked = 0;
    expect(lists()).toEqual(right);
    if (i % 10 !== 5) expect(looked).toBe(0);
    // The mark is all that would run the views again.
    if (mark() !== before) moved++;
    else {
      same++;
      expect(right).toEqual(last);
    }
    last = right;
  }
  expect(seen.size).toBeGreaterThan(3);
  expect(moved).toBeGreaterThan(3);
  expect(same).toBeGreaterThan(moved);
});
