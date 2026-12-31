import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { QUALITY, setSceneQuality } from "../quality-presets";
import { createViewCalm, HOLD_MS } from "../view-calm";
import { painted } from "../station-shops/bake";
import { paintedFace } from "../station-shops/painted-face";
import { extractMaterialPaint, livingBody } from "./body";
import { mergeLivingPartsCore, mergeStillPartsCore } from "./body-merge-core";
import { livingBodyKey, outfitCacheFor, stillBodyKey } from "./outfit-cache";
import { createStationPeople } from "./people";
import {
  canPreparePeopleAhead,
  chargePeopleBudget,
  PEOPLE_FRAME_BUDGET_MS,
  waitPeopleTurn,
} from "./people-budget";
import {
  createPeopleWorkerClient,
  peopleWorkerFor,
} from "./people-worker-client";

it("matches painted() and paintedFace() through the single shared body-merge-core rules", () => {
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

    const place = Matrix.Scaling(1, 1, -1).multiply(
      Matrix.Translation(0.2, 0.5, -0.3),
    );
    const expected = painted(mesh, data, place);

    const paint = extractMaterialPaint(mesh, true);
    const merged = mergeStillPartsCore({
      parts: [
        {
          ...paint,
          positions: Float32Array.from(data.positions),
          normals: Float32Array.from(data.normals),
          colors: Float32Array.from(data.colors),
          indices: Uint16Array.from(data.indices),
          matrix: Float32Array.from(place.m),
        },
      ],
      facePlates: [],
      farTriangles: 0,
    });
    expect(merged.parts).toHaveLength(1);
    const got = merged.parts[0]!.mesh;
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

    // Face plate baking also uses the same shared function.
    const plate = new VertexData();
    plate.positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    plate.normals = new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]);
    plate.uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    plate.indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const rgba = new Uint8Array([
      200, 120, 80, 255, 40, 40, 40, 255, 200, 120, 80, 255, 200, 120, 80, 255,
    ]);
    const expectedFace = paintedFace(plate, { size: 2, rgba }, 1.22);
    const withFace = mergeStillPartsCore({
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
    expect(withFace.parts[0]!.mesh.positions.length).toBe(
      9 + expectedFace.positions!.length,
    );
  } finally {
    engine.dispose();
  }
});

it("distinguishes outfit, visorOpen, and vertex colours in the unified cache key", () => {
  const base = { bodyType: "male" as const, skin: "#8F5B41" };
  expect(stillBodyKey({ ...base, outfit: "engineer" })).not.toBe(
    stillBodyKey({ ...base, outfit: "marine" }),
  );
  expect(stillBodyKey({ ...base, visorOpen: false })).not.toBe(
    stillBodyKey({ ...base, visorOpen: true }),
  );
  expect(livingBodyKey({ ...base, outfit: "engineer" }, [])).not.toBe(
    livingBodyKey({ ...base, outfit: "marine" }, []),
  );
  expect(livingBodyKey({ ...base, visorOpen: false }, [])).not.toBe(
    livingBodyKey({ ...base, visorOpen: true }, []),
  );

  // Two living bodies with identical look metadata but different mesh vertex
  // colours must not collide in the living cache.
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const finishes = {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  };
  const makeRig = (rgb: [number, number, number]) => {
    const stage = new TransformNode("stage", scene);
    const root = new TransformNode("root", scene);
    const model = new TransformNode("model", scene);
    const propR = new TransformNode("prop.R", scene);
    const propL = new TransformNode("prop.L", scene);
    const head = new TransformNode("head", scene);
    root.parent = stage;
    model.parent = root;
    propR.parent = root;
    propL.parent = root;
    head.parent = root;
    const m = new Mesh("torso", scene);
    const d = new VertexData();
    d.positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    d.normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    d.colors = new Float32Array([
      rgb[0],
      rgb[1],
      rgb[2],
      1,
      rgb[0],
      rgb[1],
      rgb[2],
      1,
      rgb[0],
      rgb[1],
      rgb[2],
      1,
    ]);
    d.indices = new Uint16Array([0, 1, 2]);
    d.matricesIndices = new Float32Array(12);
    d.matricesWeights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    d.applyToMesh(m);
    m.parent = model;
    return livingBody(
      scene,
      stage,
      {
        crew: {
          root,
          model,
          joints: new Map([
            ["prop.R", propR],
            ["prop.L", propL],
            ["head", head],
          ]),
          face: {
            setLook: () => {},
            setMouth: () => {},
            setExpression: () => {},
            setTalking: () => {},
          },
          setJobGuide: () => {},
          update: () => {},
          play: () => {},
        } as never,
        body: [m],
        leave: () => m.dispose(),
      },
      finishes,
      { look: base },
    );
  };
  try {
    const red = makeRig([1, 0, 0]);
    const blue = makeRig([0, 0, 1]);
    const redColors = red.meshes[0]!.getVerticesData("color")!;
    const blueColors = blue.meshes[0]!.getVerticesData("color")!;
    expect(redColors[0]).toBeCloseTo(1, 3);
    expect(redColors[2]).toBeCloseTo(0, 3);
    expect(blueColors[0]).toBeCloseTo(0, 3);
    expect(blueColors[2]).toBeCloseTo(1, 3);
    red.dispose();
    blue.dispose();
  } finally {
    finishes.lit.dispose();
    finishes.glow.dispose();
    engine.dispose();
  }
});

it("gates ahead preparation by loading cover, viewCalm 5 s window, low quality, and strict per-frame CPU budget", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  try {
    // 1. Under loading cover (frameId === 0): never prepare ahead.
    expect(canPreparePeopleAhead(scene)).toBe(false);

    // 2. First 5 s after a view change (`viewCalm`): blocked until HOLD_MS passes.
    frame = 1;
    const calm = createViewCalm(scene);
    calm(1000, ["dock"], false);
    calm(1100, ["hall"], false);
    expect(canPreparePeopleAhead(scene)).toBe(false);
    calm(1100 + HOLD_MS - 10, ["hall"], false);
    expect(canPreparePeopleAhead(scene)).toBe(false);
    calm(1100 + HOLD_MS + 10, ["hall"], false);
    expect(canPreparePeopleAhead(scene)).toBe(true);

    // 3. Low quality disables ahead preparation, worker, and outfit cache.
    setSceneQuality(scene, QUALITY.low);
    expect(canPreparePeopleAhead(scene)).toBe(false);
    expect(peopleWorkerFor(scene)).toBeUndefined();
    expect(outfitCacheFor(scene)).toBeUndefined();

    // 4. Exhausted 3 ms budget never resets on timers inside the same frameId.
    setSceneQuality(scene, QUALITY.high);
    chargePeopleBudget(scene, 0, PEOPLE_FRAME_BUDGET_MS + 0.5);
    expect(canPreparePeopleAhead(scene)).toBe(false);
    let resumed = false;
    const turn = waitPeopleTurn(scene, () => false).then((ok) => {
      resumed = ok;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(resumed).toBe(false);
    frame++;
    scene.onAfterRenderObservable.notifyObservers(scene);
    await turn;
    expect(resumed).toBe(true);
  } finally {
    engine.dispose();
  }
});

it("pauses worker timeout while the document is hidden and prioritizes upcoming rooms ahead", async () => {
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
  expect(
    people
      .upcoming(
        (id) => id === "r-behind" || id === "r-ahead",
        new Set(["r-own"]),
      )
      .map((u) => u.spot.npc.id),
  ).toEqual(["ahead", "behind"]);
  people.dispose();

  // Hidden-tab timeout pause verification.
  vi.useFakeTimers();
  const listeners = new Set<() => void>();
  let hidden = false;
  const origDoc = globalThis.document;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      get hidden() {
        return hidden;
      },
      addEventListener(type: string, fn: () => void) {
        if (type === "visibilitychange") listeners.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        if (type === "visibilitychange") listeners.delete(fn);
      },
    },
  });
  let workerRef: {
    onmessage: ((e: MessageEvent) => void) | null;
    lastId: number;
  } | null = null;
  try {
    const client = createPeopleWorkerClient({
      timeoutMs: 100,
      createWorker: () => {
        const w = {
          onmessage: null as ((e: MessageEvent) => void) | null,
          onerror: null,
          onmessageerror: null,
          lastId: 0,
          postMessage(msg: { id: number }) {
            this.lastId = msg.id;
          },
          terminate() {},
        };
        workerRef = w;
        return w as unknown as Worker;
      },
    });
    const pending = client.mergeLiving([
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
    // Hide tab after 40 ms and stay hidden for 10 seconds -> must NOT time out.
    await vi.advanceTimersByTimeAsync(40);
    hidden = true;
    for (const fn of listeners) fn();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.usesWorker).toBe(true);

    // Return to tab; reply within remaining 60 ms succeeds.
    hidden = false;
    for (const fn of listeners) fn();
    await vi.advanceTimersByTimeAsync(20);
    workerRef!.onmessage?.({
      data: { id: workerRef!.lastId, kind: "mergeLiving", result: {} },
    } as MessageEvent);
    expect(await pending).toEqual({});
    client.dispose();
    expect(listeners.size).toBe(0);
  } finally {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: origDoc,
    });
    vi.useRealTimers();
  }
});

it("keeps separate simplified far mesh for shop figures and goods when separateFar is enabled", () => {
  // Build a simple multi-triangle strip so simplification target is smaller than near mesh.
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= 12; i++) {
    positions.push(i, 0, 0, i, 1, 0);
  }
  for (let i = 0; i < 12; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const merged = mergeStillPartsCore(
    {
      parts: [
        {
          kind: "lit",
          tint: [0.6, 0.7, 0.8],
          glows: false,
          positions: new Float32Array(positions),
          normals: null,
          colors: null,
          indices: new Uint16Array(indices),
        },
      ],
      facePlates: [],
      farTriangles: 0,
      farShare: 1 / 3,
      farMinTriangles: 2,
      separateFar: true,
    },
    (idx, pos, norm, col, wanted) => ({
      positions: pos.slice(0, 12),
      normals: norm.slice(0, 12),
      colors: col.slice(0, 16),
      indices: new Uint16Array(idx.slice(0, Math.min(wanted, 6))),
    }),
  );
  expect(merged.parts).toHaveLength(1);
  const part = merged.parts[0]!;
  expect(part.hasFar).toBe(false);
  expect(part.mesh.indices.length).toBe(indices.length);
  expect(part.farMesh).toBeDefined();
  expect(part.farMesh!.indices.length).toBeLessThan(part.mesh.indices.length);
});
