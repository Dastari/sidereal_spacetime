import { expect, test } from "vitest";
import { layCards, layWires, placeShip } from "./map";
import {
  healthWords,
  kindState,
  partsShown,
  type ShipWindowPart,
} from "./model";
import { partActions } from "./part-panel";
import { healthInk, newState, type ShipPageInput } from "./pieces";
import { palette } from "../toolkit";
import { chosen } from "./systems";
import { batteryFigure, verdict } from "./tabs";

const part = (
  id: string,
  more: Partial<ShipWindowPart> = {},
): ShipWindowPart => ({
  id: `mount:${id}`,
  kind: id,
  name: id,
  size: "",
  group: "weapons",
  does: "",
  words: "",
  place: "On the roof",
  inside: false,
  box: { x: 2, y: 5, w: 2, h: 4 },
  tone: "good",
  state: "Works",
  facts: [],
  needsKw: 0,
  heatKw: 0,
  coolsKw: 0,
  loud: 0,
  ...more,
});
const page = {
  flip() {},
  repair() {},
  aimDrones() {},
} as unknown as ShipPageInput;
const does = (p: ShipWindowPart) =>
  partActions(page, p).actions.map((a) => a.id);

test("a line ends where the picture shows the part, at every size of the window", () => {
  const gun = part("railgun"),
    at = [12, 7] as const,
    cut = { x: 300, y: 80, w: 40, h: 20, at, side: "roof" as const, pad: 0 },
    picture = {
      ...{ aft: -20, port: 10, k: 10, width: 400, height: 200 },
      parts: new Map([[gun.id, cut as never]]),
    };
  for (const [w, h] of [
    [1000, 500],
    [360, 200],
    [1600, 300],
  ]) {
    const placed = placeShip(
        { plan: {} as never, picture },
        { x: 50, y: 60, w, h },
      ),
      [x, y] = placed.spot(gun),
      box = placed.box(gun);
    expect(x).toBeCloseTo(box.x + (box.w * at[0]) / cut.w);
    expect(y).toBeCloseTo(box.y + (box.h * at[1]) / cut.h);
    // The same place in metres: 312 points from the stern, 87 from port.
    expect([x, y]).toEqual(placed.at(-1.3, 11.2).map((v) => expect.closeTo(v)));
  }
});

test("cards never cover each other or leave the page", () => {
  const cards = Array.from({ length: 9 }, (_, i) => ({
      x: 500 + i,
      y: 300 + i * 9,
    })),
    r = { x: 100, y: 50, w: 1200, h: 600 },
    places = layCards(r, cards, 116);
  expect(places).toHaveLength(9);
  for (const low of [true, false]) {
    const row = places.filter((p) => p.low === low).map((p) => p.rect);
    row.reduce((end, q) => {
      expect(q.x).toBeGreaterThan(end - 0.01);
      return q.x + q.w;
    }, r.x);
    expect(row.at(-1)!.x + row.at(-1)!.w).toBeLessThanOrEqual(r.x + r.w + 0.01);
  }
});

test("lines to parts behind each other run side by side, and each ends on its own part", () => {
  // Port, middle and starboard at one place along the ship, as the lights of a large ship are.
  const card = { x: 0, y: 0, w: 300, h: 100 },
    wires = [200, 340, 480].map((y) => ({
      ...{ card, low: false, level: 110, end: [150, y] as const },
      box: { x: 132, y: y - 18, w: 36, h: 36 },
    })),
    paths = layWires(wires);
  expect(paths.map((path) => path.at(-1))).toEqual(wires.map((w) => w.end));
  const lanes = paths.map((path) => path.find(([, y]) => y > 110)![0]);
  expect(lanes[0]).toBe(150);
  for (const [i, lane] of lanes.entries())
    for (const [n, { box }] of wires.entries())
      if (n < i) {
        expect(lane < box.x || lane > box.x + box.w).toBe(true);
        expect(Math.abs(lane - lanes[n]!)).toBeGreaterThan(6);
      }
  // A lit part without a line is not run over either.
  const beside = layWires([wires[1]!], [wires[0]!.box])[0]!;
  expect(beside.some(([x]) => x < 132 || x > 168)).toBe(true);
});

test("buttons only for what this player may and can do; the rest is said in words", () => {
  const repair = {
    targetId: "t",
    ...{ distanceM: 1, reachM: 2, kitsNeeded: 2, kitsHave: 3 },
    ...{ repairS: 10, patchS: 4, broken: true },
  };
  expect(does(part("a"))).toEqual([]);
  expect(does(part("a", { switch: { on: true } }))).toEqual(["switch"]);
  const away = part("a", {
    switch: { on: true, refusal: "Go to a console" },
    repair: { ...repair, distanceM: 9 },
  });
  expect(does(away)).toEqual([]);
  expect(partActions(page, away).notes).toEqual([
    "To repair it, go to it. It is 9 m away.",
    "Go to a console.",
  ]);
  expect(does(part("a", { repair }))).toEqual(["repair"]);
  expect(does(part("a", { repair: { ...repair, kitsHave: 0 } }))).toEqual([
    "patch",
  ]);
  expect(
    does(part("a", { repair: { ...repair, dronesFirst: false } })),
  ).toEqual(["repair", "drones"]);
});

test("a group that has emptied gives way to the whole ship", () => {
  const view = { ...newState(), choice: "trouble" as const },
    at = (tone: ShipWindowPart["tone"], kind = "") =>
      chosen({
        view: { ...view, kind },
        ship: { parts: [part("a", { tone })] },
      } as unknown as ShipPageInput);
  expect(at("danger")).toMatchObject({ choice: "trouble", kind: "a" });
  expect(at("good")).toMatchObject({ choice: "all", whole: true, kinds: [] });
  // The part that was just repaired stays in the panel.
  expect(at("good", "a").kind).toBe("a");
});

test("nobody waits for a reading that the server does not give them", () => {
  const told = (access: "owner" | "crew" | "pilot", status: string) => {
    const { title, words } = verdict({
      ship: {
        access,
        makers: { count: 1, kw: 9 },
        parts: [part("a", { tone: access === "pilot" ? "unknown" : "good" })],
      },
      flight: { status, power: { generation: 5, demand: 5, stored: 1 } },
    } as unknown as ShipPageInput);
    return `${title}. ${words}`;
  };
  expect(told("owner", "pending")).toMatch(/takes a moment/);
  expect(told("owner", "rejected")).toMatch(/no way to fly/);
  expect(told("crew", "pending")).toMatch(/for the owner/);
  expect(told("pilot", "pending")).toMatch(/for the owner/);
  expect(told("pilot", "pending")).not.toMatch(/All 1 parts work/);
});

test("a battery that is not empty is never called empty", () => {
  const said = (holds: number, demand: number, lasts?: string) =>
    batteryFigure(
      { share: 0.8, holds, full: 100, flowKw: 0, givesKw: 50, lasts },
      { demand, generation: 0 } as never,
      { count: 0, access: "owner" },
    ).words;
  expect(said(0, 5)).toMatch(/empty/);
  expect(said(80, 0)).toMatch(/Nothing on the ship needs power/);
  expect(said(80, 20, "4 min")).toMatch(/keeps running/);
  expect(said(80, 90, "1 min")).toMatch(/too little/);
});

test("a search knows what a part does, and puts what does it before what has to do with it", () => {
  const beam = part("Tractor projector", {
      does: "Brings scrap to the ship.",
      group: "cargo",
    }),
    door = part("Cargo door", { words: "scrap crate load", group: "cargo" }),
    gun = part("Scrap gun");
  expect(partsShown([door, beam, gun], "all", "scrap")).toEqual([
    gun,
    beam,
    door,
  ]);
  expect(partsShown([door, beam, gun], "weapons")).toEqual([gun]);
  expect(partsShown([door, beam], "all", "beam me up")).toEqual([]);
});

test("the state of several equal parts is said in words", () => {
  const lost = part("a", { tone: "danger", state: "Destroyed" }),
    asleep = part("a", { tone: "off", state: "No power" });
  expect(kindState([part("a"), lost, part("a")])).toEqual({
    tone: "danger",
    words: "1 of 3 destroyed",
  });
  expect(kindState([asleep, asleep]).words).toBe("2 of 2 no power");
  expect(healthWords([part("a"), lost, asleep]).words).toBe(
    "1 of 3 parts needs help. 1 of 3 parts is without power.",
  );
});

test("uses one colour rule for part health across overview and systems", () => {
  const mk = (parts: ShipWindowPart[]) =>
    verdict({
      ship: { access: "owner", makers: { count: 1, kw: 9 }, parts },
      flight: {
        status: "ready",
        flight: { acceleration: [10, 5, 5, 5] },
        power: { generation: 5, demand: 5, stored: 1 },
      },
    } as unknown as ShipPageInput);
  const ok = [part("a"), part("b")];
  const switchedOff = [
    part("a"),
    part("spot", { tone: "off", state: "Switched off" }),
  ];
  const waiting = [part("a"), part("rad", { tone: "off", state: "No power" })];
  const hurt = [part("a"), part("gun", { tone: "warning", state: "Damaged" })];
  const unseen = [part("a", { tone: "unknown", state: "Unknown" })];

  expect(healthInk(healthWords(ok))).toBe(palette.green);
  expect(mk(ok).wordsInk).toBe(palette.green);

  for (const parts of [switchedOff, waiting]) {
    const ink = healthInk(healthWords(parts));
    expect(ink).not.toBe(palette.green);
    expect(ink).toBe(palette.text);
    expect(mk(parts).wordsInk).toBe(ink);
  }

  expect(healthInk(healthWords(hurt))).toBe(palette.gold);
  expect(mk(hurt).wordsInk).toBe(palette.gold);

  expect(healthInk(healthWords(unseen))).toBe(palette.muted);
  expect(mk(unseen).wordsInk).toBe(palette.muted);
});
