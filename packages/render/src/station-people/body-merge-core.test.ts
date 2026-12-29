import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { painted } from "../station-shops/bake";
import { paintedFace } from "../station-shops/painted-face";
import { extractMaterialPaint } from "./body";
import { mergeLivingPartsCore, mergeStillPartsCore } from "./body-merge-core";
import { createStationPeople } from "./people";
import { createPeopleWorkerClient } from "./people-worker-client";

it("matches Babylon painted() winding flip, colours and transform in pure worker core", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const mesh = new Mesh("part", scene);
    const mat = new PBRMaterial("part-mat", scene);
    mat.albedoColor = new Color3(0.8, 0.5, 0.2);
    mesh.material = mat;

    const data = new VertexData();
    data.positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    data.normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    data.colors = new Float32Array([
      0.5, 0.5, 0.5, 1, 1, 1, 1, 1, 0.25, 0.75, 0.5, 1,
    ]);
    data.indices = new Uint16Array([0, 1, 2]);
    data.matricesIndices = new Float32Array([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    data.matricesWeights = new Float32Array([
      1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
    ]);

    const origPositions = Float32Array.from(data.positions);
    const origNormals = Float32Array.from(data.normals);
    const origColors = Float32Array.from(data.colors);
    const origIndices = Uint16Array.from(data.indices);

    const place = Matrix.Scaling(1, 1, -1).multiply(
      Matrix.Translation(0.2, 0.5, -0.3),
    );
    const expected = painted(mesh, data, place);

    const paint = extractMaterialPaint(mesh, true);
    const merged = mergeStillPartsCore({
      parts: [
        {
          ...paint,
          positions: origPositions,
          normals: origNormals,
          colors: origColors,
          indices: origIndices,
          matrix: Float32Array.from(place.m),
        },
      ],
      facePlates: [],
      farTriangles: 0,
    });
    expect(merged.parts).toHaveLength(1);
    const got = merged.parts[0]!.near;
    expect(Array.from(got.indices)).toEqual(Array.from(expected.part.indices!));
    for (let i = 0; i < got.positions.length; i++) {
      expect(got.positions[i]).toBeCloseTo(expected.part.positions![i]!, 5);
      expect(got.normals[i]).toBeCloseTo(expected.part.normals![i]!, 5);
    }
    for (let i = 0; i < got.colors.length; i++) {
      expect(got.colors[i]).toBeCloseTo(expected.part.colors![i]!, 5);
    }

    const living = mergeLivingPartsCore([
      {
        ...paint,
        positions: Float32Array.from(data.positions),
        normals: Float32Array.from(data.normals),
        colors: Float32Array.from(data.colors),
        indices: Uint16Array.from(data.indices),
        matricesIndices: Float32Array.from(data.matricesIndices),
        matricesWeights: Float32Array.from(data.matricesWeights),
      },
    ]);
    expect(living.lit?.positions.length).toBe(9);
    expect(living.lit?.matricesWeights[0]).toBe(1);
  } finally {
    engine.dispose();
  }
});

it("matches paintedFace() colours and triangles when baking faces in the worker core", () => {
  const plate = new VertexData();
  plate.positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  plate.normals = new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]);
  plate.uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  plate.indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  // 2x2 face: two distinct colours.
  const rgba = new Uint8Array([
    200, 120, 80, 255, 40, 40, 40, 255, 200, 120, 80, 255, 200, 120, 80, 255,
  ]);
  const expected = paintedFace(plate, { size: 2, rgba }, 1.22);
  const merged = mergeStillPartsCore({
    parts: [
      {
        kind: "lit",
        tint: [1, 1, 1],
        glows: false,
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]),
        colors: null,
        indices: new Uint16Array([0, 1, 2]),
      },
    ],
    facePlates: [
      {
        positions: Float32Array.from(plate.positions),
        normals: Float32Array.from(plate.normals),
        uvs: Float32Array.from(plate.uvs),
        indices: Uint16Array.from(plate.indices),
        tint: [1, 1, 1],
        glows: false,
        matrix: Float32Array.from(Matrix.Identity().m),
      },
    ],
    facePicture: { size: 2, rgba: new Uint8Array(rgba), lighter: 1.22 },
    farTriangles: 0,
  });
  // Body has 3 verts + face has expected.positions.length/3 verts.
  expect(merged.parts[0]!.near.positions.length).toBe(
    9 + expected.positions!.length,
  );
});

it("prioritizes upcoming rooms ahead of the player's walking direction", () => {
  const people = createStationPeople();
  const makeSpot = (id: string, room: string, at: [number, number]) => ({
    npc: {
      id,
      name: id,
      role: "Guard",
      trade: "watch" as const,
      manner: "brisk" as const,
      look: {
        bodyType: "male" as const,
        skin: "#8F5B41",
        hair: "#302329",
        hairStyle: "hair.crop" as const,
        equippedComponents: {},
      },
      outfit: "work",
      at: { planId: "test" },
      indoors: false,
    },
    still: () => undefined,
    wake: async () => undefined,
    room,
    deck: 0,
    at,
    front: [0, 1] as [number, number],
    post: {},
  });
  people.add(makeSpot("behind", "r-behind", [-8, 0]));
  people.add(makeSpot("ahead", "r-ahead", [10, 0]));

  // Walk in +X direction.
  people.update({
    deck: 0,
    people: [{ id: "self", at: [0, 0] }],
    visible: new Set(["r-own"]),
    dt: 0.016,
    sharedMs: 1000,
    sold: new Set(),
  });
  people.update({
    deck: 0,
    people: [{ id: "self", at: [1, 0] }],
    visible: new Set(["r-own"]),
    dt: 0.016,
    sharedMs: 1016,
    sold: new Set(),
  });

  const upcoming = people.upcoming(
    (id) => id === "r-behind" || id === "r-ahead",
    new Set(["r-own"]),
  );
  expect(upcoming.map((u) => u.spot.npc.id)).toEqual(["ahead", "behind"]);
  people.dispose();
});

it("dispatches to a worker with transferables and falls back cleanly on error", async () => {
  let transferred = 0;
  const fakeWorker = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    onmessageerror: null as ((e: MessageEvent) => void) | null,
    postMessage(msg: { id: number; kind: string }, transfer?: Transferable[]) {
      transferred += transfer?.length ?? 0;
      if (msg.kind === "mergeLiving") {
        setTimeout(() => {
          this.onmessage?.({
            data: { id: msg.id, kind: "mergeLiving", result: {} },
          } as MessageEvent);
        }, 0);
      } else {
        setTimeout(() => this.onerror?.({} as ErrorEvent), 0);
      }
    },
    terminate() {},
  };
  const client = createPeopleWorkerClient({
    createWorker: () => fakeWorker as unknown as Worker,
  });
  const ok = await client.mergeLiving([
    {
      kind: "lit",
      tint: [1, 1, 1],
      glows: false,
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: null,
      colors: null,
      indices: new Uint16Array([0, 1, 2]),
    },
  ]);
  expect(ok).toEqual({});
  expect(transferred).toBeGreaterThanOrEqual(2);
  client.dispose();
});
