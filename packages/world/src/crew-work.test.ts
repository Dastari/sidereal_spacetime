import { expect, test } from "vitest";
import {
  claimInputControl,
  setCrewWork,
  setIntent,
  visibleCrewWork,
} from "./index";
import { createWorldTestContext } from "./module-test-harness";

test("hands are shown at work only within reach, and walking ends it", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const alice = w.connectDevPlayer("alice"),
    { characterId } = w.enterPlayer(alice, "Alice");
  const work = (kind: string, away = 0.5, heightM = 1) =>
      w.harness.withReducerTx(alice.auth, (ctx) => {
        const { localX, localY } = ctx.db.character.id.find(characterId)!;
        setCrewWork(ctx, { kind, x: localX + away, y: localY, heightM });
      }),
    kinds = () =>
      visibleCrewWork(w.harness.viewContext(alice.auth)).map((r) => r.kind);
  work("type");
  expect(kinds()).toEqual(["type"]);
  for (const bad of [
    () => work("dance"),
    () => work("mend", 9),
    () => work("mend", NaN),
    () => work("mend", 1, -1),
  ])
    expect(bad).toThrow("Invalid input");
  expect(kinds()).toEqual(["type"]);
  work("");
  expect(kinds()).toEqual([]);

  work("search");
  const go = (sequence: bigint, dx: number) =>
    w.harness.withReducerTx(alice.auth, (ctx) =>
      setIntent(ctx, {
        ...{ sequence, throttle: 0, turn: 0, dx, dy: 0, sprint: false },
      }),
    );
  w.harness.withReducerTx(alice.auth, (ctx) => claimInputControl(ctx, {}));
  go(1n, 0);
  expect(kinds()).toEqual(["search"]);
  go(2n, 1);
  expect(kinds()).toEqual([]);
});
