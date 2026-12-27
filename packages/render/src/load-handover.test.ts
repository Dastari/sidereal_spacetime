import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { holdOf } from "./crew/crew-load";
import { loadHandover } from "./load-handover";

afterEach(() => vi.useRealTimers());

it("draws a load once: on the deck until the arms have it, and in the arms until it stands", () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  const engine = new NullEngine(),
    handover = loadHandover(new Scene(engine)),
    crate = { kind: "crate" as const, look: "cargo-crate-half" },
    at = Matrix.Translation(1, 0, 0),
    body = new Vector3(0, 0, 0);
  // Nobody lifts it: it was sold.
  const sold = handover.leave({ ...crate, at });
  vi.advanceTimersByTime(200);
  expect(sold()).toBe(false);

  const keep = vi.fn(),
    stays = handover.leave({ ...crate, at }, keep);
  expect(handover.take("crate", "cargo-crate-flat", body)).toBeUndefined();
  expect(
    handover.take("crate", crate.look, new Vector3(9, 0, 0)),
  ).toBeUndefined();
  const taken = handover.take("crate", crate.look, body)!;
  expect(keep).toHaveBeenCalledOnce();
  // The model in the arms loads for a moment.
  vi.advanceTimersByTime(400);
  expect(stays()).toBe(true);
  taken.drawn();
  expect(stays()).toBe(false);

  const bearer = handover.bear("crate", crate.look, () => body),
    lands = handover.arrive({ ...crate, at }, () => false)!;
  expect(bearer.target).toBe(at);
  // The arms ask whether the deck can draw it before they let go.
  expect(bearer.ready!()).toBe(false);
  expect(lands()).toBe(true);
  bearer.release();
  expect(lands()).toBe(false);
  expect(handover.arrive({ ...crate, at })).toBeUndefined();
  engine.dispose();
});

it("holds a long thing along the way it goes, a flat one on the forearms and a tall one low", () => {
  expect(holdOf([0.3, 1.6, 0.3], 2)).toMatchObject({
    how: "shoulder",
    along: true,
  });
  expect(holdOf([1, 0.5, 0.5], 2).how).toBe("under");
  const tall = holdOf([1, 1, 1], 2);
  expect(tall.how).toBe("clasp");
  expect(tall.at[1]).toBeLessThan(0.5);
  expect(holdOf([0.5, 0.5, 0.5], 1).at[0]).toBeLessThan(0);
});
