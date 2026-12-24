import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationChannel } from "@sidereal/sim/station-channel";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { TEXELS, layerBounds } from "@sidereal/sim/structure/layers";
import {
  compileStation,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  prefabById,
} from "@sidereal/content/prefabs";
import { prefabEvaModel, rotate } from "@sidereal/sim/eva";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  berthFrame,
  fitBerth,
  shipDockProfile,
} from "@sidereal/sim/station-docking";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import index from "../../../../assets/runtime/station/kit-r001/index.json";
import { stationFronts } from "../station/facades";
import {
  composeFacade,
  type Facade,
  type FacadeSpec,
  facadeKeepOut,
  type FacadeStretch,
} from "./facade";
import { readStationKitFile } from "./kit-file";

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
      const { parts } = facade;
      expect(Math.min(...parts.map(({ at }) => at))).toBeGreaterThan(-0.01);
      expect(
        Math.max(...parts.map(({ at, length: wide }) => at + wide)),
      ).toBeLessThan(length + 0.01);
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
          /\.(plate|badge|cabin|lounge|louvre|grid|tanks|boxes|fans|pipes|code|back|glass|pylon)\./;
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
            /\.(plate|badge|cabin|lounge|louvre|grid|tanks|boxes|fans|pipes)\./.test(
              id,
            ),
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

describe("walls beside a berth", () => {
  /** How far each piece stands out; the porch of a collar is 3 m deep. */
  const relief = /\.(pylon|buttress|crest|corner)\./;
  const wall = (
    length: number,
    at: number[],
    clearM: number,
    decks: 1 | 2,
  ): FacadeSpec => ({
    length,
    decks: Array.from({ length: decks }, (_, d) => {
      const out: FacadeStretch[] = [];
      let from = 0;
      for (const middle of d ? [] : at) {
        out.push(stretch(from, middle - 1.5, "hall", "hall", glass));
        out.push(
          stretch(middle - 1.5, middle + 1.5, "gate", "lock", { clearM }),
        );
        from = middle + 1.5;
      }
      return [...out, stretch(from, length, "hall", "hall", glass)];
    }),
    ends: ["corner", "free"],
  });
  it("keeps the way of a sliding collar flat on any wall", () => {
    for (const decks of [1, 2] as const)
      for (const clearM of [9, 4, 2.5])
        for (let length = 12; length < 90; length += 2.5)
          for (const at of [[length / 2], [length / 3, (length * 2) / 3]]) {
            const spec = wall(length, at, clearM, decks),
              { parts } = composeFacade(spec);
            for (const part of parts)
              if (relief.test(part.id))
                for (const middle of at) {
                  const off = Math.max(
                    part.at - middle,
                    middle - part.at - part.length,
                  );
                  expect(off, `${part.id} ${length}`).toBeGreaterThan(
                    Math.min(clearM, 7) - 0.01,
                  );
                }
            const { gap } = cover(
              { blocks: [], parts },
              /\.(glass|gate|pylon|back|wing)\./,
              [1, length],
            );
            expect(gap, `${length} ${at}`).toBeLessThan(0.01);
          }
  });
  it("uses the full 9 m where the wall is long enough", () => {
    expect(facadeKeepOut(wall(64, [18, 52], 9, 1))).toEqual([
      [9, 27],
      [43, 61],
    ]);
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
  it("leaves the collars, gates and airlocks room to work", () => {
    const seen = new Map<string, number>();
    for (const berth of KEYSTONE_PLAN.berths) {
      if (!["collar", "gate", "eva"].includes(berth.kind)) continue;
      for (const { at, turn, facade } of fronts) {
        const [x, y] = [berth.at[0] - at[0], berth.at[1] - at[1]],
          along = x * Math.cos(turn) + y * Math.sin(turn),
          off = Math.abs(y * Math.cos(turn) - x * Math.sin(turn));
        if (off > 0.5) continue;
        for (const { id, at: from, length } of facade.parts) {
          if (!/\.(pylon|buttress|corner|crest)\./.test(id)) continue;
          const gap = Math.max(from - along, along - from - length);
          seen.set(berth.id, Math.min(seen.get(berth.id) ?? 99, gap));
        }
      }
    }
    for (const { id, kind } of KEYSTONE_PLAN.berths)
      if (seen.has(id))
        expect(seen.get(id), id).toBeGreaterThanOrEqual(
          { collar: 9, gate: 4, eva: 2.5 }[kind as "collar"] - 0.01,
        );
    expect([...seen.keys()]).toEqual(
      expect.arrayContaining(["N1", "N2", "N3", "N4", "L1", "L2", "EVA"]),
    );
  });
  it("leaves the mouth of every bay open for the lower hull of a ship (#903)", () => {
    const { pieces } = JSON.parse(
        readFileSync(
          new URL(
            "../../../../scripts/art_library/station_kit/pieces.json",
            import.meta.url,
          ),
          "utf8",
        ),
      ) as { pieces: { id: string; bounds: [number[], number[]] }[] },
      bounds = new Map(pieces.map(({ id, bounds }) => [id, bounds])),
      dock = station.decks.get(stationDockDeck(KEYSTONE_PLAN))!.elevationM,
      // From the keel of the deepest ship to the roof of the highest.
      heights = [...PREFAB_SHIPS, ...SHIP_PLANS].flatMap((doc) =>
        buildStructure(
          structureOfShip(
            doc,
            prefabComponentCatalogFor("ship-components-v1@4"),
            0,
          ),
        ).layers.flatMap((layer) => {
          if (layer.role === "void") return [];
          const { low, high } = layerBounds(layer);
          return [low[2]! / TEXELS, high[2]! / TEXELS];
        }),
      ),
      keel = heights.reduce((a, b) => Math.min(a, b)),
      roof = heights.reduce((a, b) => Math.max(a, b));
    for (const berth of KEYSTONE_PLAN.berths) {
      const channel = stationChannel(KEYSTONE_PLAN, berth);
      if (!channel) continue;
      const { at, along } = berthFrame(KEYSTONE_PLAN, berth),
        under: string[] = [],
        inWay: string[] = [];
      for (const { at: from, turn, elevationM, facade } of fronts) {
        const place = (u: number) => {
            const x = at[0] + along[0] * u - from[0],
              y = at[1] + along[1] * u - from[1];
            return [
              x * Math.cos(turn) + y * Math.sin(turn),
              y * Math.cos(turn) - x * Math.sin(turn),
            ] as const;
          },
          [p, q] = [place(channel.sides[0]), place(channel.sides[1])];
        if (Math.abs(p[1]) > 0.5 || Math.abs(q[1]) > 0.5) continue;
        const [lo, hi] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])];
        for (const { id, at: start, length, z } of facade.parts) {
          if (start + length < lo + 0.05 || start > hi - 0.05) continue;
          // The stand-in for the room goes with its roof, before a ship is there.
          if (id.startsWith("facade.bay.")) continue;
          const box = bounds.get(id)!,
            base = elevationM + z - dock;
          under.push(id);
          if (base + box[1][2]! > keel && base + box[0][2]! < roof)
            inWay.push(`${id} at ${start}`);
        }
      }
      expect(inWay, berth.id).toEqual([]);
      expect(
        under.some((id) => id.startsWith("facade.channel.")),
        berth.id,
      ).toBe(true);
    }
  });
  it("stands at least a metre clear of every ship at its berth", () => {
    const file = readFileSync(
        new URL(
          "../../../../assets/runtime/station/kit-r001/facade.glb",
          import.meta.url,
        ),
      ),
      deepest = Math.max(
        ...readStationKitFile(new Uint8Array(file).buffer)
          // The corner pieces turn: their depth is not along Y.
          .filter(({ id }) => !id.startsWith("facade.corner"))
          .flatMap(({ lods }) =>
            lods.flatMap((lod) => Object.values(lod).flat()),
          )
          .flatMap(({ positions }) =>
            positions.filter((_, i) => i % 3 === 1).map((y) => -y),
          ),
      ),
      catalog = prefabComponentCatalogFor("ship-components-v1@4");
    expect(deepest).toBeLessThan(2.3);
    let docked = 0;
    for (const { id } of PREFAB_SHIPS) {
      const doc = prefabById(id)!,
        ship = shipDockProfile(prefabEvaModel(doc, catalog), doc.sizeClass);
      for (const berth of KEYSTONE_PLAN.berths) {
        if (berth.kind !== "collar" && berth.kind !== "gate") continue;
        const result = fitBerth(KEYSTONE_PLAN, berth.id, ship);
        if (!result.ok) continue;
        docked++;
        const { at, out } = berthFrame(KEYSTONE_PLAN, berth),
          { x, y, heading } = result.fit.pose,
          nearest = Math.min(
            ...ship.hull.map((p) => {
              const [a, b] = rotate(p, heading);
              return (a + x - at[0]) * out[0] + (b + y - at[1]) * out[1];
            }),
          );
        expect(nearest - deepest, `${id} at ${berth.id}`).toBeGreaterThan(1);
      }
    }
    expect(docked).toBeGreaterThan(40);
  });
  it("uses only pieces that are in the kit", () => {
    const known = new Set(Object.keys(index.pieces));
    for (const { facade } of fronts)
      for (const { id } of facade.parts) expect(known).toContain(id);
  });
});
