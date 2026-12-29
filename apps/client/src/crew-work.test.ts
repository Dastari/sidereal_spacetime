import { expect, test } from "vitest";
import {
  addBenchWork,
  createCrewWork,
  lockWorkOf,
  workOfCommand,
  workPlace,
  worksOf,
} from "./crew-work";
import { talkOffer } from "./npc-talk";
import type { TipBox } from "./object-tip";
import { stationMapPanel } from "./station-map-service";
import { shopPanel } from "./station-shop-service";
import { READ_PANEL } from "./station-tips";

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

test("stepping into space releases the airlock control in the old deck frame", () => {
  const { work } = hands();
  work.command({ kind: "airlock", stationId: "station" }, LOCKER, BODY);
  expect(work.read(BODY, false, undefined)?.kind).toBe("touch");
  expect(work.read({ x: 201, y: 120 }, false, undefined)).toBeUndefined();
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

test("a load that the server moves takes the hands along, once, and nothing is told back", () => {
  const { work, told } = hands();
  const said = (kind: string, key: string) =>
    ({ kind, key, x: 1, y: 0, heightM: 0.5 }) as never;
  const read = (body: typeof BODY, of?: never) =>
    work.read(body, false, undefined, of)?.kind;
  // What was over before the player came is not done again.
  expect(read(BODY, said("stow", "old"))).toBeUndefined();
  expect(read(BODY, said("fetch", "new"))).toBe("fetch");
  expect(read(BODY, said("fetch", "new"))).toBe("fetch");
  expect(told).toEqual([]);
  // Another touch comes after it, and the old word does not take the hands back.
  work.command({ kind: "door", id: "d" } as never, LOCKER, BODY);
  expect(read(BODY, said("fetch", "new"))).toBe("touch");
  expect(read(BODY, said("mend", "m"))).toBe("touch");
});

test("whoever put something away and walks on is not turned back to that place", () => {
  const { work, wait } = hands(),
    said = {
      ...{ kind: "stow" as const, key: "1", x: 1, y: 0, heightM: 0.5 },
    },
    away = { x: 6, y: 4 };
  work.read(BODY, false, undefined);
  expect(work.read(BODY, false, undefined, said)?.kind).toBe("stow");
  // The arms finish on the way.
  wait(400);
  expect(work.read(away, false, undefined, said)?.kind).toBe("stow");
  wait(1000);
  expect(work.read(away, false, undefined, said)).toBeUndefined();
});

test("one talks with people and reads signs, and types only at a screen", () => {
  const at = (panel: string) => workOfCommand({ kind: "panel", panel });
  expect(at(talkOffer({ id: "n", name: "A B" } as never).panel)).toBe("talk");
  expect(at(shopPanel("s", "part"))).toBe("read");
  expect(at(shopPanel("s"))).toBe("type");
  expect(at(stationMapPanel({ fixture: "f" }))).toBe("read");
  expect(at(READ_PANEL + "page")).toBe("read");
  expect(at("chart")).toBe("type");
});

test("what is bought or put away goes through the hands of whoever has the window open", () => {
  const { work } = hands();
  const said = (key: string) =>
    ({
      ...{ kind: "search", key: "s", x: 1, y: 0, heightM: 0.5 },
      thing: { what: "a", way: "take", key },
    }) as never;
  const read = (of: never) => work.read(BODY, true, undefined, of)?.thing?.key;
  expect(read(said("old"))).toBeUndefined();
  work.command({ kind: "container", id: "c" }, LOCKER, BODY);
  expect(read(said("old"))).toBeUndefined();
  expect(read(said("new"))).toBe("new");
});

test("a step that came just before it does not end it", () => {
  const { work, wait } = hands();
  work.command({ kind: "container", id: "c" }, LOCKER, BODY, true);
  const back = { x: BODY.x - 0.4, y: BODY.y };
  wait(100);
  expect(work.read(back, true, undefined)?.kind).toBe("search");
  wait(2000);
  expect(work.read(back, true, undefined)?.kind).toBe("search");
  expect(work.read(BODY, true, undefined)).toBeUndefined();
});

test("hands are over the bench of the field while its cue lasts", () => {
  const works = worksOf([]),
    cue = { characterId: "me", startedMicros: 5n };
  addBenchWork(works, [
    { ...cue, ability: "field-bench" },
    { ...cue, characterId: "mate", ability: "brace" },
  ]);
  expect([...works.keys()]).toEqual(["me"]);
  const { work, told } = hands();
  expect(work.read(BODY, false, undefined, works.get("me"))?.kind).toBe(
    "build",
  );
  expect(work.read(BODY, false, undefined)).toBeUndefined();
  expect(told).toEqual([]);
});
