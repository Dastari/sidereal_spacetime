import { expect, test } from "vitest";
import {
  claimInputControl,
  setCrewWork,
  setIntent,
  visibleCrewWork,
} from "./index";
import { shipToWorld } from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { saveCharacter } from "./character-place";
import { showUse } from "./crew-work";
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

test("what is used out of the bag is seen, but not by who has hands at a window", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const alice = w.connectDevPlayer("alice"),
    { characterId } = w.enterPlayer(alice, "Alice");
  const use = (busy = "") =>
    w.harness.withReducerTx(alice.auth, (ctx) => {
      const actor = ctx.db.character.id.find(characterId)!;
      const at = { x: actor.localX, y: actor.localY, heightM: 1 };
      if (busy) setCrewWork(ctx, { kind: busy, ...at });
      showUse(ctx, actor, "liquid-oxygen", "suit");
    });
  const rows = () =>
    visibleCrewWork(w.harness.viewContext(alice.auth)).map((r) => [
      r.kind,
      r.thing,
    ]);
  use("search");
  expect(rows()).toEqual([["search", ""]]);
  w.harness.withReducerTx(alice.auth, (ctx) =>
    setCrewWork(ctx, { kind: "", x: 0, y: 0, heightM: 0 }),
  );
  use();
  expect(rows()).toEqual([["use", "=liquid-oxygen"]]);
});

test("somebody outside reaches the hull beside them, and only who sees them there sees it", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const [alice, bob] = ["alice", "bob"].map((name) => {
    const player = w.connectDevPlayer(name);
    return { ...player, ...w.enterPlayer(player, name) };
  });
  const float = (dx: number) =>
    w.harness.withReducerTx(alice.auth, (ctx) => {
      const { shipId } = ctx.db.character.id.find(alice.characterId)!,
        ship = ctx.db.shipWorldMotion.shipId.find(shipId)!,
        [x, y] = shipToWorld(ship, [20 + dx, 0]),
        { cellX, cellY } = spatialCell({ x, y });
      ctx.db.evaBody.characterId.delete(alice.characterId);
      ctx.db.evaBody.insert({
        ...{ characterId: alice.characterId, owner: ctx.sender },
        ...{ systemId: ship.systemId, x, y, vx: 0, vy: 0, heading: 0 },
        ...{ cellX: BigInt(cellX), cellY: BigInt(cellY), phase: "free" },
        ...{ anchorShipId: "", localX: 0, localY: 0, localHeading: 0 },
        ...{ refShipId: "", refVx: 0, refVy: 0, forward: 0, strafe: 0 },
        ...{ turn: 0, walking: false, exitShipId: "", visitId: "" },
        ...{ deckId: "", returnEndsMicros: 0n, serverTick: 0n, revision: 0n },
      });
      // Bob is of the same crew.
      const mate = ctx.db.character.id.find(bob.characterId)!;
      saveCharacter(ctx, { ...mate, shipId });
      const admitted = ctx.db.worldAdmission.characterId.find(mate.id)!;
      ctx.db.worldAdmission.characterId.update({ ...admitted, shipId });
      ctx.db.constructionLocation.characterId.delete(mate.id);
    });
  const cut = (x: number) =>
      w.harness.withReducerTx(alice.auth, (ctx) =>
        setCrewWork(ctx, { kind: "cut", x, y: 0, heightM: 1 }),
      ),
    seen = (by: typeof bob) =>
      visibleCrewWork(w.harness.viewContext(by.auth)).map((r) => r.x);
  float(0);
  // Its place aboard is no longer where the hands are.
  expect(() => cut(0)).toThrow("Invalid input");
  cut(20.5);
  expect(seen(alice)).toEqual([20.5]);
  expect(seen(bob)).toEqual([20.5]);
  float(90_000);
  expect(seen(alice)).toEqual([20.5]);
  expect(seen(bob)).toEqual([]);
});
