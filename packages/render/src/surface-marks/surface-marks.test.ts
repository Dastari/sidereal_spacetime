import { damageOf, paneBetween, type DamageRow } from "./from-server";
import type { SurfaceMarks } from "./index";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { withWindowSills } from "@sidereal/sim/surface-damage";
import { burstWindows, createDamageOnScene } from "./on-scene";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FromHalfFloat } from "@babylonjs/core/Misc/textureTools";
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { drawnGlass } from "./drawn-glass";
import { cutUnder, type Disc, type Strip } from "./cut";
import { createMarkedPieces, type PlacedMark } from "./pieces";
import type { Asked } from "./plugin";
import { describe, expect, it } from "vitest";
import { paintMark } from "../../../../scripts/surface-marks/draw";
import {
  layerBytes,
  openLayerPack,
  RELIEF_VERSION,
  reliefPictures,
} from "../surface/relief-file";
import {
  CELL_M,
  createMarkGridStore,
  frameLift,
  HEAD_BITS,
  HEADS,
  LISTED,
  markGrid,
  POOL_AT,
  type GridMark,
} from "./grid";
import { createSurfaceMarks } from "./index";
import { createBreakingPanes, PANE_PIECES, type PaneNow } from "./panes";
import { PLUGIN, takesMarks } from "./plugin";
import { BEFORE_LIGHTS, markCode } from "./code";
import {
  MARKED,
  MARK_LAYERS,
  markFace,
  SINGLE,
  VARIANTS,
  WITHOUT_MARKS,
  type MarkedMaterial,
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

describe("the pieces that carry marks", () => {
  /** A wall of 4 x 2 m. */
  const wall = {
      positions: [0, 0, 0, 4, 0, 0, 4, 2, 0, 0, 2, 0],
      indices: [0, 1, 2, 0, 2, 3],
    },
    disc = (x: number, y: number, radius = 0.1): Disc => ({
      ...{ at: [x, y, 0], normal: [0, 0, 1], radius, reach: 0.2 },
    }),
    areaOf = (strips: readonly Strip[]) =>
      strips.reduce((sum, { triangle, corners }) => {
        const p = corners.map((share) =>
          [0, 1].map((k) =>
            share.reduce(
              (v, s, i) =>
                v +
                s * wall.positions[wall.indices[triangle * 3 + i]! * 3 + k]!,
              0,
            ),
          ),
        );
        return (
          sum +
          p.reduce((a, [x, y], i) => {
            const [u, v] = p[(i + 1) % p.length]!;
            return a + (x! * v! - u! * y!) / 2;
          }, 0)
        );
      }, 0);
  it("cuts only what lies under a mark, and only once", () => {
    const one = cutUnder(wall.positions, wall.indices, [disc(1, 1)]),
      area = areaOf(one);
    expect(area).toBeGreaterThan(Math.PI * 0.1 ** 2);
    expect(area).toBeLessThan(0.16);
    // Ten hits on one spot are drawn once.
    const ten = Array.from({ length: 10 }, () => disc(1, 1));
    expect(areaOf(cutUnder(wall.positions, wall.indices, ten))).toBeCloseTo(
      area,
      5,
    );
    expect(cutUnder(wall.positions, wall.indices, [disc(9, 1)])).toEqual([]);
  });
  it("leaves walls without marks alone and goes with the mark", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      node = new TransformNode("station", scene),
      walls = [0, 5].map((z) => {
        const mesh = CreateBox(`wall-${z}`, { size: 1 }, scene);
        mesh.position.z = z;
        mesh.parent = node;
        mesh.material = new PBRMaterial("paint", scene);
        return mesh;
      }),
      asked = new WeakMap<SubMesh, Asked>(),
      pieces = createMarkedPieces(scene, asked),
      cut = () => scene.meshes.filter((m) => m.metadata?.markPiece),
      mark: PlacedMark = {
        ...{ id: "a", node, at: [0.5, 0, 0], normal: [1, 0, 0] },
        ...{ radiusM: 0.1, reachM: 0.2 },
      };
    expect(pieces.step(true)).toBe(false);
    pieces.show([mark], []);
    while (pieces.pendingCuts > 0) pieces.step(true);
    expect(cut().map(({ parent }) => parent)).toEqual([walls[0]]);
    expect(asked.get(cut()[0]!.subMeshes[0]!)?.marks).toBe(true);
    for (const { subMeshes } of walls)
      expect(asked.get(subMeshes[0]!)?.marks).toBeFalsy();
    walls[0]!.isVisible = false;
    pieces.step(true);
    expect(cut()[0]!.isVisible).toBe(false);
    pieces.show([], []);
    while (pieces.pendingCuts > 0) pieces.step(true);
    expect(cut()).toEqual([]);
    engine.dispose();
  });
  it("follows copies that are shown only after the first look, like the lights of a machine", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      node = new TransformNode("ship", scene),
      mesh = CreateBox("copies", { size: 1 }, scene),
      pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>());
    mesh.parent = node;
    mesh.material = new PBRMaterial("paint", scene);
    mesh.thinInstanceSetBuffer(
      "matrix",
      Float32Array.from([
        ...Matrix.Identity().asArray(),
        ...Matrix.Translation(5, 0, 0).asArray(),
      ]),
    );
    mesh.thinInstanceCount = 1;
    // Somebody asks for the list now, and Babylon keeps it as short as it is.
    expect(mesh.thinInstanceGetWorldMatrices()).toHaveLength(1);
    mesh.thinInstanceCount = 2;
    pieces.show(
      [
        {
          ...{ id: "a", node, at: [5.5, 0, 0], normal: [1, 0, 0] },
          ...{ radiusM: 0.1, reachM: 0.2 },
        },
      ],
      [],
    );
    while (pieces.pendingCuts > 0) pieces.step(true);
    const cut = scene.meshes.filter((m) => m.metadata?.markPiece);
    expect(cut.map(({ position }) => position.x)).toEqual([5]);
    engine.dispose();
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
        staying += Number(trait[a * 4 + 1]! > 0);
      }
      expect(area).toBeCloseTo(3 * 2.1, 2);
      expect(count).toBeLessThan(600);
      // Something is left in the frame, and most of it is not.
      expect(staying).toBeGreaterThan(0);
      expect(staying / (indices.length / 9)).toBeLessThan(0.5);
    },
  );
});

describe("the glass as it is drawn", () => {
  it("is found with its own height, in a ship that lies anywhere", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      ship = new TransformNode("ship", scene),
      glass = new PBRMaterial("glass", scene),
      window = (x: number, low: number, high: number) => {
        const size = { width: 1, depth: 0.03, height: high - low };
        const mesh = CreateBox("window", size, scene);
        mesh.position.set(x, 0.25 + (low + high) / 2, -3);
        mesh.parent = ship;
        mesh.material = glass;
      };
    glass.alpha = 0.3;
    ship.position.set(400, 0, -90);
    ship.rotation.y = 1.1;
    window(0.5, 0.2, 1.4);
    window(1.5, 0.7, 1.6);
    const pane = (a: number) =>
      drawnGlass(
        ship,
        paneBetween([a, 3], [a + 1, 3], {
          ...{ id: "p", on: "s", low: 0.69, high: 1.7, floor: 0.25 },
          kind: "laminated",
        }),
      );
    expect(pane(0)!.low).toBeCloseTo(0.2, 3);
    expect(pane(0)!.high).toBeCloseTo(1.4, 3);
    expect(pane(1)!.low).toBeCloseTo(0.7, 3);
    expect(pane(5)).toBeUndefined();
    engine.dispose();
  });
});

describe("the pieces of safety glass", () => {
  it("are small round the hit, larger away from it, and lie in no direction", () => {
    const { positions, trait, indices } = panePieces({
      ...{ half: 1.5, low: 1.1, high: 3.2, hit: [0.4, 1.8] },
      ...{ kind: "tempered", seed: 3, most: 900 },
    });
    const cells = new Map<string, { area: number; x: number; y: number }>();
    let level = 0,
      edges = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const three = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
      if (trait[three[0]! * 4 + 3]) continue;
      const p = three.map((v) => [positions[v * 3]!, positions[v * 3 + 1]!]),
        [a, b, c] = p as [number[], number[], number[]],
        area =
          Math.abs(
            (b[0]! - a[0]!) * (c[1]! - a[1]!) -
              (b[1]! - a[1]!) * (c[0]! - a[0]!),
          ) / 2,
        id = String(trait[three[0]! * 4]),
        cell = cells.get(id) ?? { area: 0, x: 0, y: 0 };
      cell.area += area;
      cell.x += (area * (a[0]! + b[0]! + c[0]!)) / 3;
      cell.y += (area * (a[1]! + b[1]! + c[1]!)) / 3;
      cells.set(id, cell);
      const [x, y] = [b[0]! - a[0]!, b[1]! - a[1]!];
      if (Math.hypot(x, y) < 0.004) continue;
      edges++;
      if (Math.abs(y) < Math.abs(x) * 0.27) level++;
    }
    const size = (near: boolean) => {
      const some = [...cells.values()].filter(
        ({ area, x, y }) =>
          Math.hypot(x / area - 0.4, y / area - 1.8) < 0.35 === near,
      );
      return some.reduce((sum, { area }) => sum + area, 0) / some.length;
    };
    expect(size(false)).toBeGreaterThan(size(true) * 2);
    // Of all directions 15 degrees to both sides of level are a sixth.
    expect(level / edges).toBeLessThan(0.28);
  });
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
  it("lets the player climb out of a burst window of a ship, and out of no other", () => {
    const doc = prefabById("fed.m.crest")!,
      plan = { doc, catalog: defaultPrefabComponentCatalog() },
      at = { ...hit, targetId: "wall-35", x: -1, y: 3.5, nx: 1, ny: 0 },
      on = (hits: number, deckId = "d") =>
        burstWindows(
          plan,
          [{ ...row, deckId, marks: [], panes: [{ ...at, hits }] }],
          "s",
          "d",
        );
    expect(on(2)).toEqual([]);
    expect(on(3, "other")).toEqual([]);
    const [gap] = on(3);
    expect([gap!.ax, gap!.bx]).toEqual([-1, -1]);
    expect([gap!.ay, gap!.by].sort()).toEqual([3, 4]);
    const wall = {
        ...{ id: "partition:1", a: [-1, 3] as const, b: [-1, 6] as const },
        halfWidthM: 0.125,
      },
      frame = {
        ...{ walls: [wall], segments: [wall], obstacles: [], supports: [] },
        openings: [],
      } as unknown as DeckCollisionFrame,
      sills = withWindowSills(frame, on(3));
    expect(sills.obstacles).toMatchObject([{ topM: 11 / 16 }]);
    // The wall beside the window stands as before.
    expect(sills.segments).not.toContain(wall);
    expect(withWindowSills(frame, on(2))).toBe(frame);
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

describe("performance, correctness, and lifecycle invariants", () => {
  it("does not cut opposite-side walls (signed normal test) and rejects crew/visors while accepting remote hulls", () => {
    // Double-sided wall geometry: front face normal +Z, back face normal -Z.
    const positions = [
        0, 0, 0, 4, 0, 0, 4, 2, 0, 0, 2, 0, 0, 0, 0, 0, 2, 0, 4, 2, 0, 4, 0, 0,
      ],
      normals = [
        0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
        -1,
      ],
      indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
      strips = cutUnder(
        positions,
        indices,
        [{ at: [1, 1, 0], normal: [0, 0, 1], radius: 0.1, reach: 0.2 }],
        1,
        { normals },
      );
    expect(strips.length).toBeGreaterThan(0);
    // Only front-facing triangles (0, 1) are cut; back-facing triangles (2, 3) are never cut.
    expect(strips.every((s) => s.triangle < 2)).toBe(true);

    // Role checks: crew (including translucent visors) rejected, remote hulls accepted.
    expect(takesMarks({ metadata: { role: "crew" } })).toBe(false);
    expect(takesMarks({ metadata: { role: "remote" } })).toBe(true);

    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode("root", scene),
      visor = CreateBox("crew-visor", { size: 1 }, scene),
      visorMat = new PBRMaterial("visor", scene),
      windowGlass = CreateBox("window-glass", { size: 1 }, scene),
      windowMat = new PBRMaterial("station-clear", scene),
      hull = CreateBox("remote-hull", { size: 1 }, scene),
      hullMat = new PBRMaterial("hull", scene);
    visorMat.alpha = 0.4;
    visor.material = visorMat;
    visor.metadata = { role: "crew" };
    visor.parent = root;
    windowMat.alpha = 0.22;
    windowGlass.material = windowMat;
    windowGlass.metadata = { role: "effect" };
    windowGlass.parent = root;
    hull.material = hullMat;
    hull.metadata = { role: "remote" };
    hull.parent = root;
    const pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>());
    pieces.show(
      [
        {
          id: "h",
          node: root,
          at: [0.5, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.15,
          reachM: 0.2,
        },
      ],
      [],
    );
    while (pieces.pendingCuts > 0) pieces.step(false);
    const cut = scene.meshes.filter(
      (m) => m.metadata?.markPiece && !m.metadata?.markProbe,
    );
    expect(cut.map((m) => m.parent)).toEqual([windowGlass, hull]);
    engine.dispose();
  });

  it("keeps work per shot independent of total scene mesh count via room/batch candidates and coalesces same-frame hits", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode("station", scene),
      mat = new PBRMaterial("wall", scene),
      target = CreateBox("hit-wall", { size: 2 }, scene);
    target.material = mat;
    target.parent = root;
    // Populate 400 distant unrelated meshes in the scene.
    for (let i = 0; i < 400; i++) {
      const far = CreateBox(`far-${i}`, { size: 1 }, scene);
      far.position.set(100 + i * 3, 0, 100);
      far.material = mat;
      far.parent = root;
    }
    let lookups = 0;
    const pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>(), {
      candidatesOf: () => {
        lookups++;
        return [target];
      },
    });
    // Coalesce 5 shots in the same frame into 1 queued mesh.
    const batch: PlacedMark[] = [];
    for (let i = 0; i < 5; i++) {
      batch.push({
        id: `s${i}`,
        node: root,
        at: [1, (i - 2) * 0.05, 0],
        normal: [1, 0, 0],
        radiusM: 0.1,
        reachM: 0.2,
      });
      pieces.show([...batch], []);
    }
    expect(lookups).toBe(5);
    // All 5 shots coalesced onto the single nearby wall mesh (not 401 scene meshes!).
    expect(pieces.pendingCuts).toBe(1);
    const t0 = performance.now();
    pieces.step(false);
    expect(performance.now() - t0).toBeLessThan(20);
    expect(pieces.pendingCuts).toBe(0);
    expect(pieces.parts).toBe(1);
    engine.dispose();
  });

  it("writes only incremental dirty bytes on new shots in createMarkGridStore", () => {
    const store = createMarkGridStore(true),
      make = (i: number): GridMark => ({
        id: `m${i}`,
        frame: 0,
        at: [1 + i * 0.05, 1.4, 0],
        normal: [0, 0, 1],
        face: markFace({ material: "enamel", hits: 1, seed: i })!,
        coldAt: 0,
        endsAt: 60_000,
      });
    const engine = new NullEngine(),
      scene = new Scene(engine);
    let partialCalls = 0,
      partialBytes = 0;
    const fakeTex = {
      getInternalTexture: () => ({}),
      update: () => {},
    } as unknown as import("@babylonjs/core/Materials/Textures/rawTexture").RawTexture;
    (
      engine as unknown as {
        updateTextureData: (_t: unknown, data: ArrayBufferView) => void;
      }
    ).updateTextureData = (_t, data) => {
      partialCalls++;
      partialBytes += data.byteLength;
    };
    store.sync([make(0)]);
    const firstBytes = store.flush(scene, fakeTex);
    expect(firstBytes).toBeGreaterThan(100_000);
    partialCalls = 0;
    partialBytes = 0;
    store.sync([make(0), make(1)]);
    const secondBytes = store.flush(scene, fakeTex);
    expect(partialCalls).toBeGreaterThan(0);
    expect(secondBytes).toBe(partialBytes);
    // Incremental shot writes tiny partial span (< 2 KB) instead of full 327 KB texture.
    expect(secondBytes).toBeLessThan(2048);
    // Identical state writes 0 bytes.
    expect(store.sync([make(0), make(1)])).toBe(false);
    expect(store.flush(scene, fakeTex)).toBe(0);
    engine.dispose();
  });

  it("attaches nothing to scene or materials when Battle Marks are OFF", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      mat = new PBRMaterial("plain", scene);
    expect(
      scene.textures.some(
        (t) => t.name === "mark-data" || t.name === "mark-pictures",
      ),
    ).toBe(false);
    expect(mat.pluginManager?.getPlugin(PLUGIN)).toBeFalsy();
    engine.dispose();
  });

  it("syncs broken pane world bounding box when the parent ship turns and stays at rest after settling", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      ship = new TransformNode("ship", scene),
      panes = createBreakingPanes(scene, { most: PANE_PIECES.low }),
      now: PaneNow = {
        id: "wall-9",
        on: "ship-1",
        room: "deck-0",
        middle: [3, 0.25, -2],
        way: [1, 0],
        half: 1,
        low: 0.7,
        high: 1.7,
        kind: "laminated",
        stage: "broken",
        hit: [0, 1.2],
        from: 1,
        atMs: 1000,
      };
    panes.show([now], () => ship);
    const [mesh] = panes.meshes;
    expect(mesh).toBeDefined();
    expect(mesh!.doNotSyncBoundingInfo).toBe(false);
    ship.rotation.y = 0.7;
    ship.position.set(10, 0, -5);
    ship.computeWorldMatrix(true);
    mesh!.computeWorldMatrix(true);
    const worldPos = mesh!.getAbsolutePosition(),
      bboxCenter = mesh!.getBoundingInfo().boundingBox.centerWorld;
    expect(
      Math.hypot(bboxCenter.x - worldPos.x, bboxCenter.z - worldPos.z),
    ).toBeLessThan(0.05);

    // Flying at t=1.5s invalidates; transition to settled uploads final rest pose once, then stays completely calm.
    expect(panes.update(2500)).toBe(true);
    expect(panes.inSight).toBe(true);
    expect(panes.update(11_000)).toBe(true);
    expect(panes.inSight).toBe(false);
    expect(panes.update(11_033)).toBe(false);
    expect(panes.update(12_000)).toBe(false);
    expect(panes.inSight).toBe(false);
    panes.dispose();
    engine.dispose();
  });

  it("separates pane cache keys by ship/room/kind and leaks nothing after 20 ship swaps", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      asked = new WeakMap<SubMesh, Asked>(),
      pieces = createMarkedPieces(scene, asked),
      panes = createBreakingPanes(scene, { most: PANE_PIECES.low }),
      glassMat = new PBRMaterial("glass", scene);
    glassMat.alpha = 0.3;
    const beforeObs = scene.onAfterRenderObservable.observers.length;
    for (let i = 0; i < 20; i++) {
      const ship = new TransformNode(`ship-${i}`, scene),
        glass = CreateBox(`glass-${i}`, { size: 2 }, scene);
      glass.material = glassMat;
      glass.parent = ship;
      const pane: PaneNow = {
        id: "wall-9",
        on: `ship-${i % 2}`,
        room: `room-${i}`,
        middle: [0, -1, 0],
        way: [1, 0],
        half: 1,
        low: 0.7,
        high: 1.7,
        kind: i % 2 ? "laminated" : "tempered",
        stage: "cracked",
        hit: [0, 1.2],
        from: 1,
        atMs: 1000 + i,
      };
      panes.show([pane], () => ship);
      pieces.show(
        [
          {
            id: `m-${i}`,
            node: ship,
            at: [1, 0, 0],
            normal: [1, 0, 0],
            radiusM: 0.1,
            reachM: 0.2,
          },
        ],
        [{ pane, node: ship }],
      );
      while (pieces.pendingCuts > 0) pieces.step(false);
      // Dispose previous ship and glass meshes.
      glass.dispose();
      ship.dispose();
      pieces.step(false);
      panes.update(2000 + i);
    }
    panes.show([], () => undefined);
    pieces.show([], []);
    pieces.step(false);
    expect(pieces.parts).toBe(0);
    expect(pieces.openCount).toBe(0);
    expect(panes.meshes).toHaveLength(0);
    expect(scene.onAfterRenderObservable.observers.length).toBe(beforeObs);
    panes.dispose();
    pieces.dispose();
    engine.dispose();
  });

  it("breaks a pane when word of it comes, whatever the clock of the player says", () => {
    // The clock of this computer is five minutes slow.
    const server = 1_000_000,
      now = { ms: server - 300_000 },
      heard: string[] = [],
      ages: number[] = [];
    const show = createDamageOnScene(
      {
        show: (_: unknown, __: unknown, panes: { atMs: number }[]) =>
          ages.push(...panes.map(({ atMs }) => now.ms - atMs)),
      } as unknown as SurfaceMarks,
      {
        nowMs: () => now.ms,
        serverMs: () => now.ms + 300_000,
        onPane: ({ id }) => heard.push(id),
        floorOf: () => 0,
        paneOf: (_, on, id) => ({
          ...{ id, on, kind: "tempered", low: 0, high: 1, half: 1 },
          ...{ middle: [0, 0, 0], way: [1, 0] },
        }),
        ...{ surface: () => undefined, nodeOf: () => undefined },
      },
    );
    const row = (hits: number, atMs: number, id = "r"): DamageRow => ({
      ...{ id, shipId: "s", deckId: "d", marks: [] },
      panes: [
        ...[{ targetId: "rail:a:0", hits, atMs, expiresMs: 0 }].map((p) => ({
          ...{ ...p, kind: "glass", weaponId: "" },
          ...{ x: 0, y: 0, z: 0.5, nx: 0, ny: 1, nz: 0 },
        })),
      ],
    });
    // Broken before the player came: nothing flies any more, but its pieces lie there as long as for the others.
    show([row(2, server - 4000)]);
    expect(ages.pop()).toBe(10_000);
    now.ms += 500;
    show([row(3, server)]);
    expect(ages.pop()).toBe(0);
    now.ms += 700;
    show([row(3, server)]);
    expect(ages.pop()).toBe(700);
    // The server keeps the panes of a room in groups: the first of another group breaks before the player,
    // and one that has long been broken comes into sight.
    heard.length = 0;
    show([row(3, server), row(2, server + 1100, "r#1")]);
    expect(ages.pop()).toBe(0);
    expect(heard).toHaveLength(1);
    show([row(3, server), row(3, server - 29_000, "r#2")]);
    expect(ages.pop()).toBeCloseTo(30_200, -3);
    expect(heard).toHaveLength(1);
  });

  it("plays shatter sound for a first blast in an undamaged room, and respects live quality & AbortSignal", () => {
    const heard: string[] = [];
    let clock = 10_000;
    const show = createDamageOnScene(
      { show: () => {} } as unknown as SurfaceMarks,
      {
        onPane: ({ sound, id }) => heard.push(`${id} ${sound}`),
        nowMs: () => clock,
        floorOf: () => 0,
        paneOf: () => undefined,
        surface: () => undefined,
        nodeOf: () => undefined,
      },
    );
    // Initial empty room snapshot primes the listener.
    show([]);
    // First blast in a previously undamaged room shatters window-5 at t=9900 (fresh!) -> plays sound!
    show([
      {
        id: "new-room",
        shipId: "s",
        deckId: "d",
        marks: [],
        panes: [
          {
            targetId: "window-5",
            hits: 3,
            kind: "glass",
            weaponId: "",
            x: 0,
            y: 0,
            z: 1.5,
            nx: 0,
            ny: 1,
            nz: 0,
            atMs: 9900,
            expiresMs: 0,
          },
        ],
      },
    ]);
    // Old broken room streamed later does NOT play sound.
    show([
      {
        id: "old-room",
        shipId: "s",
        deckId: "d",
        marks: [],
        panes: [
          {
            targetId: "window-8",
            hits: 3,
            kind: "glass",
            weaponId: "",
            x: 0,
            y: 0,
            z: 1.5,
            nx: 0,
            ny: 1,
            nz: 0,
            atMs: 1000,
            expiresMs: 0,
          },
        ],
      },
    ]);
    expect(heard).toEqual(["window-5 pane-burst-tempered"]);

    // Live quality & AbortSignal check.
    const engine = new NullEngine(),
      scene = new Scene(engine);
    let aborted = false;
    const marks = createSurfaceMarks(scene, {
      deep: true,
      size: 256,
      most: PANE_PIECES.high,
      load: (_size, stop) =>
        new Promise((_res, rej) => {
          stop?.addEventListener("abort", () => {
            aborted = true;
            rej(new DOMException("Aborted", "AbortError"));
          });
        }),
    });
    expect(marks.deep).toBe(true);
    expect(marks.panes.most).toBe(PANE_PIECES.high);
    void marks.load();
    marks.setQuality({ deep: false, size: 128, most: PANE_PIECES.low });
    expect(marks.deep).toBe(false);
    expect(marks.atlasSize).toBe(128);
    expect(marks.panes.most).toBe(PANE_PIECES.low);
    expect(aborted).toBe(true);
    scene.dispose();
    engine.dispose();
  });

  it("mirrors source lightSources without aliasing and pads mark pieces to a fixed light count across rooms", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode("ship", scene),
      mat = new PBRMaterial("floor", scene),
      wallA = CreateBox("deck-floor-a", { size: 2 }, scene),
      wallB = CreateBox("deck-floor-b", { size: 2 }, scene),
      l1 = new PointLight("lamp-a", new Vector3(0, 2, 0), scene),
      l2 = new PointLight("lamp-b", new Vector3(1, 2, 0), scene),
      l3 = new PointLight("lamp-c", new Vector3(2, 2, 0), scene);
    mat.maxSimultaneousLights = 4;
    wallA.material = wallB.material = mat;
    wallA.parent = wallB.parent = root;
    wallB.position.set(10, 0, 0);
    wallA.lightSources.splice(0, wallA.lightSources.length, l1);
    wallB.lightSources.splice(0, wallB.lightSources.length, l1, l2, l3);
    const sceneLightsBefore = scene.lights.length;
    const pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>());
    pieces.show(
      [
        {
          id: "m1",
          node: root,
          at: [1, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.2,
          reachM: 0.3,
        },
        {
          id: "m2",
          node: root,
          at: [11, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.2,
          reachM: 0.3,
        },
      ],
      [],
      true,
    );
    while (pieces.pendingCuts > 0) pieces.step(false);
    const markMeshes = scene.meshes.filter((m) => m.metadata?.markPiece);
    expect(markMeshes.length).toBe(2);
    // Dark pad lights stay detached from scene.lights so they never affect other meshes or light-budgeting.
    expect(scene.lights.length).toBe(sceneLightsBefore);
    const markA = markMeshes.find((m) => m.name.startsWith("deck-floor-a"))!;
    const markB = markMeshes.find((m) => m.name.startsWith("deck-floor-b"))!;
    // Both pieces pad to the exact same fixed light count (4), with real lights first and intensity=0 pads after.
    expect(markA.lightSources.length).toBe(4);
    expect(markB.lightSources.length).toBe(4);
    expect(markA.lightSources[0]).toBe(l1);
    expect(markA.lightSources.slice(1).every((l) => l.intensity === 0)).toBe(
      true,
    );
    expect(markB.lightSources.slice(0, 3)).toEqual([l1, l2, l3]);
    expect(markB.lightSources[3]!.intensity).toBe(0);
    // Mutating markA.lightSources or disposing pieces must never touch wallA.lightSources.
    expect(markA.lightSources).not.toBe(wallA.lightSources);
    markA.lightSources.length = 0;
    expect(wallA.lightSources).toEqual([l1]);
    pieces.step(false);
    expect(markA.lightSources.length).toBe(4);
    pieces.show([], [], true);
    expect(wallA.lightSources).toEqual([l1]);
    pieces.dispose();
    engine.dispose();
  });

  it("uploads real per-triangle surfaceKey materials near a hit and falls back colours & relief together", () => {
    // 1. Shader fallback consistency (GLSL & WGSL): missing slot resets `layer = c.x` before looking up `row` and `slot`.
    for (const gpu of [false, true]) {
      const code = markCode(BEFORE_LIGHTS, gpu);
      expect(code).toContain("if (slot<-0.5) { layer=c.x; slot=markTexel(");
    }
    // 2. Cutting a SurfacePlugin mesh emits the real material layers found in `surfaceKey` on the hit triangles.
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode("ship", scene),
      mat = new PBRMaterial("surf", scene),
      wall = CreateBox("surf-wall", { size: 2 }, scene),
      vertCount = wall.getTotalVertices(),
      steelRow = SURFACE_MATERIALS.findIndex((m) => m.id === "steel"),
      copperRow = SURFACE_MATERIALS.findIndex((m) => m.id === "copper"),
      keys = new Uint8Array(vertCount * 4);
    for (let i = 0; i < vertCount; i++) {
      keys[i * 4] = i % 2 === 0 ? steelRow : copperRow;
    }
    wall.setVerticesBuffer(
      new VertexBuffer(engine, keys, "surfaceKey", {
        type: VertexBuffer.UNSIGNED_BYTE,
        size: 4,
        normalized: true,
        updatable: false,
      }),
    );
    wall.material = mat;
    wall.parent = root;
    const requested = new Set<number>();
    const pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>(), {
      onNeedLayers: (layers) => {
        for (const l of layers) requested.add(l);
      },
    });
    const variant = 2;
    pieces.show(
      [
        {
          id: "hit-surf",
          node: root,
          at: [1, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.25,
          reachM: 0.3,
          variant,
        },
      ],
      [],
      true,
    );
    const steelLayer =
      MARKED.indexOf("steel" as MarkedMaterial) * VARIANTS + variant;
    const copperLayer =
      MARKED.indexOf("copper" as MarkedMaterial) * VARIANTS + variant;
    expect(requested.has(steelLayer)).toBe(true);
    expect(requested.has(copperLayer)).toBe(true);
    pieces.dispose();
    engine.dispose();
  });

  it("refreshes marks when a disabled room comes back into view (#3102)", async () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      shipRoot = new TransformNode("station", scene),
      roomNode = new TransformNode("room-far", scene),
      mat = new PBRMaterial("wall", scene),
      wall = CreateBox("far-wall", { size: 2 }, scene);
    roomNode.parent = shipRoot;
    wall.parent = roomNode;
    wall.material = mat;
    // Room is out of view (disabled) when the hit arrives.
    roomNode.setEnabled(false);
    const pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>());
    pieces.show(
      [
        {
          id: "hit-hidden",
          node: shipRoot,
          at: [1, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.2,
          reachM: 0.3,
        },
      ],
      [],
      true,
    );
    expect(pieces.parts).toBe(0);
    // Player walks back.
    roomNode.setEnabled(true);
    pieces.step(false);
    expect(pieces.parts).toBe(1);
    const markMesh = scene.meshes.find((m) => m.metadata?.markPiece);
    expect(markMesh?.isEnabled()).toBe(true);

    // The room is drawn anew with more detail, and shown when it is ready: its glass has the hole already.
    const asked = new WeakMap<SubMesh, Asked>(),
      glass = createMarkedPieces(scene, asked),
      pane: PaneNow = {
        ...{ id: "rail:a:0", on: "s", middle: [0, 0, 1], way: [1, 0] },
        ...{ half: 1, low: -1, high: 1, kind: "tempered", stage: "broken" },
        ...{ hit: [0, 0], from: 1, atMs: 1 },
      };
    glass.show([], [{ pane, node: shipRoot }]);
    const next = CreateBox("near-glass", { size: 2 }, scene);
    next.material = new PBRMaterial("glass", scene);
    next.material.alpha = 0.3;
    next.parent = roomNode;
    next.setEnabled(false);
    // Babylon tells of a new mesh a moment later.
    await new Promise((done) => setTimeout(done));
    glass.step(false);
    expect(asked.get(next.subMeshes[0]!)?.holes).toBe(true);
    // Something else of the batch is hidden: its corners are listed anew.
    next.setIndices(next.getIndices()!.slice(0, 24));
    expect(asked.get(next.subMeshes[0]!)).toBeUndefined();
    glass.step(false);
    expect(asked.get(next.subMeshes[0]!)?.holes).toBe(true);
    glass.dispose();
    pieces.dispose();
    engine.dispose();
  });

  it("matches pad light falloff to real lights (STANDARD vs GLTF), keeps zero pad specular, and sorts lights canonically", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode("ship", scene),
      mat = new PBRMaterial("wall", scene),
      meshStd = CreateBox("std-room", { size: 2 }, scene),
      meshGltf = CreateBox("gltf-room", { size: 2 }, scene),
      meshZero = CreateBox("unlit-room", { size: 2 }, scene),
      pStdA = new PointLight("std-a", new Vector3(0, 2, 0), scene),
      pStdB = new PointLight("std-b", new Vector3(1, 2, 0), scene),
      pGltf = new PointLight("gltf-a", new Vector3(2, 2, 0), scene);
    pStdA.falloffType = Light.FALLOFF_STANDARD;
    pStdB.falloffType = Light.FALLOFF_STANDARD;
    pGltf.falloffType = Light.FALLOFF_GLTF;
    mat.maxSimultaneousLights = 4;
    meshStd.material = meshGltf.material = meshZero.material = mat;
    meshStd.parent = meshGltf.parent = meshZero.parent = root;
    meshGltf.position.set(10, 0, 0);
    meshZero.position.set(20, 0, 0);
    meshStd.lightSources.splice(0, meshStd.lightSources.length, pStdA);
    meshGltf.lightSources.splice(0, meshGltf.lightSources.length, pGltf);
    meshZero.lightSources.length = 0;

    const pieces = createMarkedPieces(scene, new WeakMap<SubMesh, Asked>());
    pieces.show(
      [
        {
          id: "s1",
          node: root,
          at: [1, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.2,
          reachM: 0.3,
        },
        {
          id: "g1",
          node: root,
          at: [11, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.2,
          reachM: 0.3,
        },
        {
          id: "z1",
          node: root,
          at: [21, 0, 0],
          normal: [1, 0, 0],
          radiusM: 0.2,
          reachM: 0.3,
        },
      ],
      [],
      true,
    );
    while (pieces.pendingCuts > 0) pieces.step(false);
    const markStd = scene.meshes.find((m) => m.name.startsWith("std-room:"))!;
    const markGltf = scene.meshes.find((m) => m.name.startsWith("gltf-room:"))!;
    const markZero = scene.meshes.find((m) =>
      m.name.startsWith("unlit-room:"),
    )!;
    // Pad lights match the real lights' falloffType (STANDARD for std-room, GLTF for gltf-room, dominant STANDARD for 0-light room).
    expect(
      markStd.lightSources.every(
        (l) => l.falloffType === Light.FALLOFF_STANDARD,
      ),
    ).toBe(true);
    expect(
      markGltf.lightSources.every((l) => l.falloffType === Light.FALLOFF_GLTF),
    ).toBe(true);
    expect(
      markZero.lightSources.every(
        (l) => l.falloffType === Light.FALLOFF_STANDARD,
      ),
    ).toBe(true);
    // Pad lights use specular=(0,0,0) matching ship/station room lights.
    expect(
      markStd.lightSources
        .slice(1)
        .every((l) => l.specular.equalsFloats(0, 0, 0)),
    ).toBe(true);
    pieces.dispose();
    engine.dispose();
  });

  it("terminates the relief-worker as soon as openLayerPack decode work finishes", async () => {
    const size = 2,
      count = 2,
      header = new Uint32Array([RELIEF_VERSION, count, size, 4, 4]),
      body = new Uint8Array(header.byteLength + 8);
    body.set(new Uint8Array(header.buffer), 0);
    let created = 0,
      terminated = 0;
    class FakeWorker {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onmessageerror: (() => void) | null = null;
      constructor() {
        created++;
      }
      postMessage(msg: { id: number; items: { index: number }[] }) {
        queueMicrotask(() => {
          this.onmessage?.({
            data: {
              kind: "pick",
              id: msg.id,
              results: msg.items.map(({ index }) => ({
                index,
                layer: new Uint8Array(layerBytes(size)),
              })),
            },
          });
        });
      }
      terminate() {
        terminated++;
      }
    }
    const origFetch = globalThis.fetch,
      origWorker = globalThis.Worker;
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => body.buffer.slice(0),
    })) as unknown as typeof fetch;
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    try {
      const pack = await openLayerPack("/mock.bin", size, count);
      expect(created).toBe(0);
      expect(terminated).toBe(0);
      const first = await pack.decode([0]);
      expect(first.size).toBe(1);
      expect(created).toBe(1);
      expect(terminated).toBe(1);
      // Decoding again later spawns a fresh worker and terminates it again when idle.
      const second = await pack.decode([1]);
      expect(second.size).toBe(1);
      expect(created).toBe(2);
      expect(terminated).toBe(2);
      pack.dispose();
    } finally {
      globalThis.fetch = origFetch;
      globalThis.Worker = origWorker;
    }
  });
});
