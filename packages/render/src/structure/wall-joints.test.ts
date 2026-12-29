/**
 * No two walls of a ship may share a plane where one sees it (#3014). The rules are tested
 * beside `wall-joints.ts`; this looks at the triangles that are drawn.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SHIP_PLANS,
  STATION_CORE_PLAN,
  STATION_PLANS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { HULL_ACCESS_PHYSICAL } from "@sidereal/content/hull-access-profile";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { authoredWallJoints } from "../prefab-ship/authored-wall-joints";
import { flatOverlaps, type FlatFaces } from "../station/flat-overlaps";
import { trianglesOf } from "./draw";

type Faces = Record<"positions" | "normals" | "indices", number[]>;
/** From above, and from above in each corner, as one looks into an open ship. */
const TOWARDS = [
  [0, 1, 0],
  ...[-1, 1].flatMap((x) => [-1, 1].map((z) => [0.56 * x, 0.61, 0.56 * z])),
] as unknown as [number, number, number][];
/** Things that join: each has a name, and a thing does not meet itself. */
function overlaps(things: ReadonlyMap<string, Faces>) {
  return flatOverlaps(
    [...things].map(
      // Two walls of one paint also shimmer: their patterns do not match.
      ([name, faces]): FlatFaces => ({ name, ...faces, paint: () => name }),
    ),
    { gapM: 0.0005, leastM2: 0.001, towards: TOWARDS },
  ).filter(({ a, b }) => a !== b);
}
function add(things: Map<string, Faces>, name: string, faces: Faces) {
  let all = things.get(name);
  if (!all)
    things.set(name, (all = { positions: [], normals: [], indices: [] }));
  const start = all.positions.length / 3;
  for (const v of faces.positions) all.positions.push(v);
  for (const v of faces.normals) all.normals.push(v);
  for (const v of faces.indices) all.indices.push(v + start);
}

describe("walls that are built in layers", () => {
  const catalog = defaultPrefabComponentCatalog(),
    plans = [...SHIP_PLANS, ...STATION_PLANS, STATION_CORE_PLAN];
  it.each([
    ["cut low", 32],
    ["whole", undefined],
  ])("share no plane in any plan, %s", { timeout: 60_000 }, (_, cut) => {
    for (const plan of plans) {
      const things = new Map<string, Faces>();
      for (const layer of buildStructure(structureOfShip(plan, catalog, 0, cut))
        .layers)
        if (
          /^(wall|door)\./.test(layer.part) &&
          !["void", "leaf"].includes(layer.role) &&
          layer.zone !== "outside"
        ) {
          const { x, y, turn } = layer.frame;
          add(
            things,
            layer.run ??
              (layer.part === "wall.post"
                ? "corners"
                : `hull ${x} ${y} ${turn}`),
            trianglesOf(layer),
          );
        }
      expect([plan.id, overlaps(things)]).toEqual([plan.id, []]);
    }
  });
});

describe("the low walls of the authored Wayfarer", () => {
  const assets = new URL("../../../../assets/runtime/", import.meta.url),
    study = "ship-study/wayfarer-authored-r001/",
    read = (file: string) => readFileSync(new URL(file, assets)),
    json = (file: string) => JSON.parse(read(file).toString("utf8")),
    pieces = new Map<string, string>(
      json(`${study}manifest.json`).pieces.map(
        (p: { id: string; file: string }) => [p.id, `${study}${p.file}`],
      ),
    ).set("native.deck", "hull-access/r002/native.deck.glb"),
    moved = new Set<string>(HULL_ACCESS_PHYSICAL.omitted.deck),
    rows: { object: string; piece: string; matrix: number[][] }[] = [
      ...json(`${study}layout.json`).placements.filter(
        (r: { object: string; piece: string }) =>
          /^int\.(halfwall|post)\./.test(r.piece) && !moved.has(r.object),
      ),
      {
        object: "native.deck",
        piece: "native.deck",
        matrix: [0, 1, 2, 3].map((i) =>
          [0, 1, 2, 3].map((k) => Number(i === k)),
        ),
      },
    ];
  /** Surfaces of a model by material, with the place of the model in its file. */
  function model(piece: string) {
    const bytes = read(pieces.get(piece)!),
      long = bytes.readUInt32LE(12),
      doc = JSON.parse(bytes.subarray(20, 20 + long).toString("utf8")),
      numbers = (index: number) => {
        const {
            bufferView,
            byteOffset = 0,
            componentType,
            count,
            type,
          } = doc.accessors[index],
          from =
            28 +
            long +
            byteOffset +
            (doc.bufferViews[bufferView].byteOffset ?? 0),
          n = count * (type === "VEC3" ? 3 : 1),
          size = componentType === 5123 ? 2 : 4;
        return Array.from({ length: n }, (_, i) =>
          componentType === 5126
            ? bytes.readFloatLE(from + i * 4)
            : bytes.readUIntLE(from + i * size, size),
        );
      };
    return doc.nodes.flatMap(
      (node: { mesh?: number; translation?: number[] }) =>
        doc.meshes[node.mesh!].primitives.map(
          (p: {
            material: number;
            indices: number;
            attributes: Record<string, number>;
          }) => ({
            name: doc.materials[p.material].name as string,
            at: node.translation ?? [0, 0, 0],
            faces: {
              positions: numbers(p.attributes.POSITION!),
              normals: numbers(p.attributes.NORMAL!),
              indices: numbers(p.indices),
            },
          }),
        ),
    ) as { name: string; at: number[]; faces: Faces }[];
  }
  const models = new Map(
      [...new Set(rows.map((r) => r.piece))].map((id) => [id, model(id)]),
    ),
    /** Up is y; the frame is that of the prefab, seen from its left side. */
    drawn = (joints?: ReturnType<typeof authoredWallJoints>) => {
      const things = new Map<string, Faces>();
      for (const row of rows)
        for (const { name, at, faces } of models.get(row.piece)!) {
          const [[a, b, , x], [c, d, , y]] = row.matrix as [number[], number[]],
            // To the renderer, whose X is -y and whose Z is -x of the prefab.
            shown = [-c!, 0, -a!, 0, 0, 1, 0, 0, d!, 0, b!, 0, 0, 0, 0, 1],
            turn = (v: readonly number[]) =>
              [0, 1, 2].map(
                (k) =>
                  v[0]! * shown[k]! +
                  v[1]! * shown[4 + k]! +
                  v[2]! * shown[8 + k]!,
              );
          const [tx, ty, tz] = turn(at) as [number, number, number];
          shown.splice(12, 3, tx - y!, ty, tz - x!);
          const fitted = joints?.fit(row, faces, name, shown) ?? faces,
            { positions, normals, indices } = fitted,
            triple = (data: number[], by: (v: number[]) => number[]) =>
              Array.from({ length: data.length / 3 }, (_, i) =>
                by(data.slice(i * 3, i * 3 + 3)),
              ).flat();
          // Only what the walls are made of; the hull around the wide doors is not theirs.
          if (row.piece !== "native.deck")
            add(things, row.object, {
              positions: triple(positions, (v) =>
                turn(v).map((n, k) => n + shown[12 + k]!),
              ),
              normals: triple(normals, turn),
              indices,
            });
        }
      return things;
    },
    count = (things: Map<string, Faces>) =>
      [...things.values()].reduce(
        (n, { indices }) => n + indices.length / 3,
        0,
      );

  it("lie in each other as they were modelled, and no longer once fitted", () => {
    const joints = authoredWallJoints(rows),
      before = drawn(),
      after = drawn(joints),
      corner = ({ a, b }: { a: string; b: string }) =>
        [a, b].sort().join() === "PART_lounge_front,PART_x1.5_far";
    // The corner of the owner's picture: two caps in one plane.
    expect(overlaps(before).some(corner)).toBe(true);
    expect(joints.posts.get("1.5,-1")).toMatchObject({ kind: "corner" });
    expect(overlaps(after)).toEqual([]);
  });
  it("takes the walls out of the model with the wide doors, and nothing else", () => {
    const joints = authoredWallJoints(rows),
      deck = rows.at(-1)!,
      node = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
      left = models.get("native.deck")!.map(({ name, at, faces }) => {
        const m = [...node, at[2]!, at[1]!, -at[0]!, 1];
        return { name, was: faces, now: joints.fit(deck, faces, name, m) };
      }),
      gone = left.filter(({ was, now }) => was !== now),
      lost = gone.reduce(
        (n, { was, now }) => n + (was.indices.length - now.indices.length) / 3,
        0,
      );
    // No more triangles than before, with four walls drawn anew and five posts.
    expect(count(drawn(joints))).toBeLessThan(count(drawn()) + lost);
    expect(
      gone.every(({ name }) =>
        /^(secondary|dark|primary|trim|emit_b(@low)?)(\.\d+)?$/.test(name),
      ),
    ).toBe(true);
  });
});
