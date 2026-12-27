import { expect, test } from "vitest";
import { createCrewWork, lockWorkOf, workPlace } from "./crew-work";
import type { TipBox } from "./object-tip";

const LOCKER: TipBox = [1, -0.5, 0, 1.6, 0.5, 1.9],
  BODY = { x: 0.5, y: 0.2 };
function hands() {
  let ms = 0;
  const told: (string | undefined)[] = [];
  const work = createCrewWork(
    (w) => told.push(w?.kind),
    () => ms,
  );
  return { work, told, wait: (by: number) => (ms += by) };
}

test("hands go to the near side of a thing, and to the top of a low one", () => {
  expect(workPlace("touch", LOCKER, BODY)).toMatchObject({ x: 1.02, y: 0.2 });
  expect(workPlace("search", LOCKER, BODY).heightM).toBeCloseTo(0.9);
  const button: TipBox = [1, 0, 1.05, 1.15, 0.15, 1.45];
  expect(workPlace("touch", button, BODY).heightM).toBeCloseTo(1.2);
  const crate: TipBox = [1, -0.5, 0, 1.6, 0.5, 0.4];
  expect(workPlace("search", crate, BODY).heightM).toBeCloseTo(0.4);
});

test("somebody works for as long as the window is open, and says so twice", () => {
  const { work, told, wait } = hands();
  work.command({ kind: "container", id: "c" }, LOCKER, BODY);
  // The window opens a moment later.
  expect(work.read(BODY, false, undefined)?.kind).toBe("search");
  wait(300);
  expect(work.read(BODY, true, undefined)?.kind).toBe("search");
  wait(60_000);
  expect(work.read(BODY, true, undefined)?.kind).toBe("search");
  expect(work.read(BODY, false, undefined)).toBeUndefined();
  expect(told).toEqual(["search", undefined]);
});

test("who walks away stops, and the server knows that by itself", () => {
  const { work, told } = hands();
  work.command({ kind: "panel", panel: "chart" }, LOCKER, BODY);
  work.read(BODY, true, undefined);
  expect(work.read({ x: 1.5, y: 0.2 }, true, undefined)).toBeUndefined();
  expect(told).toEqual(["type"]);
});

test("the hands stay at the lock that was touched until its work is done", () => {
  const { work, told } = hands();
  work.command({ kind: "lock", id: "door" }, LOCKER, BODY);
  const pick = lockWorkOf({
    status: "Wait · 1 / 3",
    actions: ["Pulse", "Stop"],
  });
  expect(work.read(BODY, false, pick)).toMatchObject({ kind: "pick", x: 1.02 });
  expect(work.read(BODY, false, undefined)).toBeUndefined();
  expect(told).toEqual(["touch", "pick", undefined]);
});

test("collecting a pile from the helm never reaches for it on deck", () => {
  const { work, told } = hands();
  work.command({ kind: "collect", pile: "pile" }, [80, 20, 0, 81, 21, 1], BODY);
  expect(told).toEqual([]);
});
