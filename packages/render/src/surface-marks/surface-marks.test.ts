import { damageOf, paneBetween, type DamageRow } from "./from-server";
import type { SurfaceMarks } from "./index";
import { createDamageOnScene } from "./on-scene";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FromHalfFloat } from "@babylonjs/core/Misc/textureTools";
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import { describe, expect, it } from "vitest";
import { paintMark } from "../../../../scripts/surface-marks/draw";
import { reliefPictures } from "../surface/relief-file";
import {
  CELL_M,
  frameLift,
  HEAD_BITS,
  HEADS,
  LISTED,
  markGrid,
  POOL_AT,
  type GridMark,
} from "./grid";
import {
  MARKED,
  MARK_LAYERS,
  markFace,
  SINGLE,
  VARIANTS,
  WITHOUT_MARKS,
} from "./looks";
import { panePieces, type GlassKind } from "./pane-pieces";

describe("marks of hits", () => {
  it("knows an own set for every material, or says why there is none", () => {
    for (const { id } of SURFACE_MATERIALS) {
      const why = (WITHOUT_MARKS as Record<string, string>)[id];
      if (why) expect(MARKED).not.toContain(id);
      else expect(MARKED, id).toContain(id);
      expect(!!markFace({ material: id, hits: 1, seed: 1 }), id).toBe(!why);
    }
  });
  it("paints no two materials alike, nor two holes of one", () => {
    const size = 24,
      layer = (i: number) =>
        paintMark(i, size, new Uint8Array(size * size * 4)),
      // Mean difference of height and bare skin, of 255.
      apart = (a: Uint8Array, b: Uint8Array) => {
        let sum = 0;
        for (let i = 0; i < a.length; i += 4)
          sum +=
            Math.abs(a[i + 2]! - b[i + 2]!) + Math.abs(a[i + 3]! - b[i + 3]!);
        return sum / (size * size);
      },
      first = MARKED.map((_, i) => layer(i * VARIANTS));
    for (let i = 0; i < first.length; i++) {
      for (let j = 0; j < i; j++)
        expect(
          apart(first[i]!, first[j]!),
          `${MARKED[i]} and ${MARKED[j]}`,
        ).toBeGreaterThan(4);
      for (let k = 1; k < SINGLE; k++)
        expect(
          apart(first[i]!, layer(i * VARIANTS + k)),
          MARKED[i],
        ).toBeGreaterThan(0.8);
    }
  });
  it("has a file with all pictures in both sizes", () => {
    for (const size of [128, 256]) {
      const file = readFileSync(
        fileURLToPath(
          new URL(
            `../../../../assets/runtime/surface-marks/r001/marks-${size}.bin`,
            import.meta.url,
          ),
        ),
      );
      expect(
        reliefPictures(
          file.buffer.slice(
            file.byteOffset,
            file.byteOffset + file.length,
          ) as ArrayBuffer,
          size,
          MARK_LAYERS,
        ),
      ).toHaveLength(MARK_LAYERS);
    }
  });
  it("finds every one of 400 marks where it is, on two ships at once", () => {
    const roll = (i: number, n: number) => {
        const v = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
        return v - Math.floor(v);
      },
      marks = Array.from({ length: 400 }, (_, i): GridMark => ({
        frame: i % 2,
        at: [roll(i, 1) * 180 - 60, roll(i, 2) * 3, -roll(i, 3) * 120],
        normal: i % 3 ? [0, 0, 1] : [1, 0, 0],
        face: markFace({ material: "enamel", hits: 1 + (i % 5), seed: i })!,
        ...{ coldAt: 0, endsAt: 60_000 },
        // Every other ship has its marks on a hull, which reach further.
        reachM: i % 2 ? 0.5 : undefined,
      })),
      { texels, left } = markGrid(marks),
      read = (texel: number) =>
        [0, 1, 2, 3].map((k) => FromHalfFloat(texels[texel * 4 + k]!));
    expect(left).toBe(0);
    for (const { frame, at, face } of marks) {
      // The same steps as in the shader.
      const cell = at.map((v) => Math.floor(v / CELL_M)) as [
          number,
          number,
          number,
        ],
        key = [cell[0], cell[1] + frameLift(frame), cell[2]],
        h =
          Math.imul(key[0]!, 73856093) ^
          Math.imul(key[1]!, 19349663) ^
          Math.imul(key[2]!, 83492791),
        head = [h & (HEADS - 1), (h >> HEAD_BITS) & (HEADS - 1)]
          .map(read)
          .find((t) => t[3]! >= 0 && key.every((k, i) => k === t[i]));
      expect(head).toBeDefined();
      let found = false;
      for (let i = 0; i < LISTED; i++) {
        const a = read(POOL_AT + (head![3]! + i) * 4);
        found ||=
          at.every(
            (v, k) => Math.abs((cell[k]! + 0.5) * CELL_M + a[k]! - v) < 0.002,
          ) && Math.abs(Math.abs(a[3]!) - face.radiusM) < 0.001;
        if (a[3]! < 0) break;
      }
      expect(found).toBe(true);
    }
  });
  it("keeps no half of a hole where too many lie on one spot", () => {
    const at = (i: number): GridMark => ({
        ...{ frame: 0, normal: [0, 0, 1], coldAt: 0, endsAt: 60_000 },
        // The first one lies across the border of two cells.
        at: [i ? 0.7 + (i % 5) * 0.02 : 0.49, 0.25, 0.01 * (i % 7)],
        face: markFace({ material: "enamel", hits: 1, seed: i })!,
      }),
      alone = markGrid([at(0)]),
      crowd = Array.from({ length: LISTED + 1 }, (_, i) => at(i));
    expect(alone.left).toBe(0);
    expect(markGrid(crowd).texels).toEqual(markGrid(crowd.slice(1)).texels);
  });
  it("lets energy melt and bullets not, and a torn place be larger than one hole", () => {
    const of = (weaponId: string, hits = 1) =>
      markFace({ material: "enamel", weaponId, hits, seed: 7 })!;
    expect(of("compact-pistol").coolS).toBe(0);
    expect(of("plasma.pistol").coolS).toBeGreaterThan(2);
    expect(of("compact-pistol", 6).radiusM).toBeGreaterThan(
      1.5 * of("compact-pistol").radiusM,
    );
    expect(of("ballistic.sniper-rifle").radiusM).toBeGreaterThan(
      of("compact-pistol").radiusM,
    );
  });
});

describe("glass that breaks", () => {
  it.each<GlassKind>(["tempered", "laminated"])(
    "cuts a %s pane into pieces without gaps",
    (kind) => {
      const pane = {
          half: 1.5,
          low: 1.1,
          high: 3.2,
          hit: [0.4, 1.8] as const,
          kind,
          seed: 3,
        },
        { positions, trait, indices, count } = panePieces({
          ...pane,
          most: 300,
        }),
        at = (i: number) => [positions[i * 3]!, positions[i * 3 + 1]!] as const;
      let area = 0,
        staying = 0;
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
        if (trait[a * 4 + 3]) continue;
        const [p, q, r] = [at(a), at(b), at(c)];
        area +=
          Math.abs(
            (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]),
          ) / 2;
        staying += trait[a * 4 + 1]!;
      }
      expect(area).toBeCloseTo(3 * 2.1, 2);
      expect(count).toBeLessThan(600);
      // Something is left in the frame, and most of it is not.
      expect(staying).toBeGreaterThan(0);
      expect(staying / (indices.length / 9)).toBeLessThan(0.5);
    },
  );
});

describe("what the server keeps", () => {
  const hit = {
      ...{ targetId: "wall-3", kind: "wall", weaponId: "compact-pistol" },
      ...{ x: 4.5, y: 2, z: 1.3, nx: 0, ny: -1, nz: 0 },
      ...{ hits: 1, atMs: 5, expiresMs: 0 },
    },
    row = { id: "r", shipId: "s", deckId: "d", marks: [hit], panes: [] },
    read = (rows: DamageRow[]) =>
      damageOf(rows, {
        floorOf: (_, deck) => (deck === "d" ? 3 : undefined),
        paneOf: (_, id) =>
          paneBetween([3, 2], [6, 2], {
            ...{ id, on: "s", low: 1.1, high: 3.2, kind: "tempered" },
            floor: 3,
          }),
      });
  it("puts a mark at its height, keeps it when it is hit again, and leaves other decks out", () => {
    const [one] = read([row]).marks,
      again = { ...hit, hits: 4, atMs: 9 },
      [two] = read([{ ...row, marks: [again] }]).marks;
    expect(one).toMatchObject({ material: "enamel", x: 4.5, y: 2, z: 4.3 });
    expect(two!.id).toBe(one!.id);
    expect(read([{ ...row, deckId: "other" }]).marks).toEqual([]);
  });
  it("knows where a pane was hit and from which side", () => {
    const at = (hits: number, ny: number) =>
      read([{ ...row, marks: [], panes: [{ ...hit, hits, ny }] }]);
    expect(at(3, -1).panes[0]).toMatchObject({ stage: "broken", from: 1 });
    expect(at(3, 1).panes[0]!.from).toBe(-1);
    expect(at(2, -1).panes[0]!.hit).toEqual([0, 1.3]);
    // A star is a mark on the pane that is still there.
    expect(at(1, -1).marks).toMatchObject([{ material: "glass" }]);
    expect(at(3, -1).marks).toEqual([]);
  });
});

it("tells of a pane that breaks in sight, not of one that was broken before", () => {
  const heard: string[] = [],
    show = createDamageOnScene({ show: () => {} } as unknown as SurfaceMarks, {
      onPane: ({ sound, id }) => heard.push(`${id} ${sound}`),
      ...{ floorOf: () => 0, paneOf: () => undefined },
      ...{ surface: () => undefined, nodeOf: () => undefined },
    }),
    row = (id: string, ...hits: [string, number][]): DamageRow => ({
      ...{ id, shipId: "s", deckId: "d", marks: [] },
      panes: hits.map(([targetId, hits]) => ({
        ...{ targetId, hits, kind: "glass", weaponId: "" },
        ...{ x: 0, y: 0, z: 1.5, nx: 0, ny: 1, nz: 0, atMs: 1, expiresMs: 0 },
      })),
    });
  show([row("a", ["window-1", 3])]);
  show([row("a", ["window-1", 3], ["wall-2", 1])]);
  show([row("a", ["window-1", 3], ["wall-2", 2])]);
  show([row("a", ["window-1", 3], ["wall-2", 3]), row("b", ["window-9", 3])]);
  expect(heard).toEqual(["wall-2 pane-crack", "wall-2 pane-burst-laminated"]);
});
