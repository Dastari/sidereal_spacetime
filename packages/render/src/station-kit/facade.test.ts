import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { compileStation } from "@sidereal/sim/station-structure";
import { describe, expect, it } from "vitest";
import index from "../../../../assets/runtime/station/kit-r001/index.json";
import { stationFronts } from "../station/facades";
import {
  composeFacade,
  type Facade,
  type FacadeSpec,
  type FacadeStretch,
} from "./facade";

const stretch = (
  from: number,
  to: number,
  behind: FacadeStretch["behind"],
  room: string,
  more: Partial<FacadeStretch> = {},
): FacadeStretch => ({ from, to, behind, room, ...more });
const glass = { glass: true } as const;
/** Metres that no part of these names covers, and metres that two cover. */
function cover(
  { parts }: Facade,
  names: RegExp,
  [from, to]: [number, number],
  z = 0,
) {
  const runs = parts
    .filter((part) => names.test(part.id) && part.z === z)
    .map(({ at, length }) => [at, at + length] as const)
    .sort((a, b) => a[0] - b[0]);
  let at = from,
    gap = 0,
    twice = 0;
  for (const [a, b] of runs) {
    gap += Math.max(0, a - at);
    twice += Math.max(0, Math.min(at, b) - a);
    at = Math.max(at, b);
  }
  return { gap: gap + Math.max(0, to - at), twice };
}
const mixed = (length: number): FacadeSpec => ({
  length,
  decks: [
    [
      stretch(0, length * 0.4, "freight", "store", { code: "K2" }),
      stretch(length * 0.4, length, "hall", "hall", glass),
    ],
    [
      stretch(0, length * 0.7, "cabins", "crew"),
      stretch(length * 0.7, length, "hall", "deck", glass),
    ],
  ],
  ends: ["corner", "free"],
});

describe("outside walls", () => {
  it("fills a wall of any length exactly", () => {
    for (let length = 2.5; length < 200; length += 0.75) {
      const facade = composeFacade(mixed(length));
      for (const name of [/\.base\./, /\.cornice\./]) {
        const { gap, twice } = cover(facade, name, [1, length]);
        expect(gap, `${name} ${length}`).toBeLessThan(0.01);
        expect(twice, `${name} ${length}`).toBeLessThan(0.01);
      }
      for (const { at, length: wide } of facade.parts) {
        expect(at).toBeGreaterThan(-0.01);
        expect(at + wide).toBeLessThan(length + 0.01);
      }
    }
  });
  it("leaves no hole between the panels", () => {
    for (let length = 4; length < 200; length += 1.25)
      for (const [behind, look] of [
        ["freight", {}],
        ["plant", {}],
        ["cabins", {}],
        ["hall", glass],
      ] as const) {
        const facade = composeFacade({
          length,
          decks: [[stretch(0, length, behind, "one", look)]],
          ends: ["free", "corner"],
        });
        const panel =
          /\.(plate|cabin|louvre|grid|tanks|boxes|code|back|glass|pylon)\./;
        expect(
          cover(facade, panel, [0, length - 1]).gap,
          `${behind} ${length}`,
        ).toBeLessThan(0.01);
      }
  });
  it("draws the same wall twice the same", () => {
    expect(composeFacade(mixed(83))).toEqual(composeFacade(mixed(83)));
  });
  it("makes blocks larger on longer walls and never repeats one", () => {
    const widest = [20, 60, 156].map((length) => {
      const { blocks } = composeFacade({
        length,
        decks: [
          [stretch(0, length, "freight", "a")],
          [stretch(0, length, "freight", "b")],
        ],
        ends: ["corner", "corner"],
      });
      blocks.forEach(({ kind }, i) =>
        expect(kind).not.toBe(blocks[i - 1]?.kind),
      );
      expect(blocks.length).toBeLessThanOrEqual(5);
      return Math.max(...blocks.map(({ from, to }) => to - from));
    });
    expect(widest[1]).toBeGreaterThan(widest[0]!);
    expect(widest[2]).toBeGreaterThan(widest[1]!);
  });
  it("shows no panel more than three times running", () => {
    for (let length = 10; length < 200; length += 7)
      for (const behind of ["freight", "plant", "cabins"] as const) {
        const { parts } = composeFacade({
          length,
          decks: [[stretch(0, length, behind, `room${length}`)]],
          ends: ["corner", "corner"],
        });
        const row = parts
          .filter(({ id }) =>
            /\.(plate|cabin|louvre|grid|tanks|boxes)\./.test(id),
          )
          .sort((a, b) => a.at - b.at)
          .map(({ id }) => id);
        row.forEach((id, i) =>
          expect(
            row.slice(i, i + 4).length === 4 &&
              row.slice(i, i + 4).every((other) => other === id),
          ).toBe(false),
        );
      }
  });
  it("changes only near a new room", () => {
    const wall = (last: FacadeStretch): FacadeSpec => ({
        length: 120,
        decks: [
          [
            stretch(0, 40, "freight", "a"),
            stretch(40, 80, "hall", "b", glass),
            last,
          ],
        ],
        ends: ["corner", "corner"],
      }),
      left = ({ parts }: Facade) =>
        parts.filter(({ at, length }) => at + length < 78);
    expect(left(composeFacade(wall(stretch(80, 120, "plant", "new"))))).toEqual(
      left(composeFacade(wall(stretch(80, 120, "cabins", "old")))),
    );
  });
  it("keeps the mouth of a bay and an airlock free", () => {
    const { parts } = composeFacade({
      length: 60,
      decks: [
        [
          stretch(0, 20, "freight", "a"),
          stretch(20, 44, "mouth", "bay"),
          stretch(44, 50, "plant", "p"),
          stretch(50, 53, "gate", "lock"),
          stretch(53, 60, "plant", "p"),
        ],
      ],
      ends: ["corner", "corner"],
    });
    const inside = (from: number, to: number) =>
      parts
        .filter(({ at, length }) => at < to - 0.01 && at + length > from + 0.01)
        .map(({ id }) => id.split(".")[1]);
    expect(new Set(inside(20, 44))).toEqual(new Set(["bay", "mouth", "sill"]));
    expect(new Set(inside(50, 53))).toEqual(new Set(["cornice", "gate"]));
  });
});

describe("the fronts of Keystone", () => {
  const station = compileStation(KEYSTONE_PLAN),
    cargo = new Set(["cargo"]),
    fronts = stationFronts(station, new Map(), cargo);
  it("has every outer wall in a front", () => {
    const walls = fronts.flatMap((front) => front.walls),
      outer = [...station.decks.values()]
        .flatMap((deck) => deck.walls)
        .filter(
          ({ kind, rooms }) =>
            kind === "hull" ||
            (kind === "curtain" && !cargo.has((rooms[0] ?? rooms[1])!)),
        );
    expect(new Set(walls)).toEqual(new Set(outer));
  });
  it("runs one pane over two decks where halls lie above each other", () => {
    const tall = fronts.filter(
      ({ decks, facade }) =>
        decks === 2 &&
        facade.parts.some(({ id }) => /\.glass\.\d\.2$/.test(id)),
    );
    expect(tall.map(({ at }) => at)).toEqual(
      expect.arrayContaining([
        [156, 138],
        [220, 60],
      ]),
    );
    expect(tall).toHaveLength(2);
  });
  it("uses only pieces that are in the kit", () => {
    const known = new Set(Object.keys(index.pieces));
    for (const { facade } of fronts)
      for (const { id } of facade.parts) expect(known).toContain(id);
  });
});
