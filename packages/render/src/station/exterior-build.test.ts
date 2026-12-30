import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Ray } from "@babylonjs/core/Culling/ray";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { UNDRAWN_PLANS } from "@sidereal/content/jump-gates";
import { NELCYNDA_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import {
  compileStation,
  PINNED_STATION_PLANS,
  pinnedStationPlan,
} from "@sidereal/sim/station-structure";
import { expect, it, vi } from "vitest";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { STATION_FIXED_PAINT_ROW } from "../station-kit/paints";
import { stationKitLinks } from "../station-ways-kit";
import {
  stationFurnishPaintSets,
  stationFurnishRow,
} from "../station-furnish/furnish";
import { stationFurnishPiecesOf } from "../station-furnish/game-furnish";
import { createStationExteriors } from "./exterior";
import {
  buildExteriorPacked,
  buildExteriorQuickFar,
  collectPackedTransfers,
} from "./exterior-build";
import { createExteriorWorkerClient } from "./exterior-worker-client";
import { createPrepackedStationMesh } from "./geometry";
import { createStationPieces } from "./pieces";
import { createStationTilt } from "./tilt";

const paintRow = (paint: string) =>
  STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW];

function readGlb(rel: string) {
  const buf = readFileSync(new URL(`../../../../${rel}`, import.meta.url));
  return readStationKitFile(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  );
}

let cachedPieces: ReturnType<typeof createStationPieces> | undefined;
function loadExteriorPieces() {
  if (cachedPieces) return cachedPieces;
  const kit = createStationKit(
    [
      "structure",
      "ways",
      "docks",
      "hull",
      "facade",
      "roof",
      "services",
    ].flatMap((g) => readGlb(`assets/runtime/station/kit-r001/${g}.glb`)),
    paintRow,
  );
  const furnishKit = createStationKit(
    readGlb("assets/runtime/station/furnish-r008/outpost.glb"),
    stationFurnishRow,
  );
  cachedPieces = createStationPieces({
    ...stationKitPieces(kit, { hullLod: 1 }),
    link: stationKitLinks(kit),
    ...stationFurnishPiecesOf(furnishKit),
  });
  return cachedPieces;
}

function bufferBytes(mesh: Mesh, kind: string) {
  const data = mesh.getVertexBuffer(kind)?.getData();
  if (!data || !ArrayBuffer.isView(data)) return undefined;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function allDrawnPinnedPlans() {
  const plans = [
    ...PINNED_STATION_PLANS.map(({ plan }) => plan),
    HOME_PAD_PLAN,
  ];
  return plans.filter((p) => !UNDRAWN_PLANS.has(p.id));
}

it("leaves a single exposed face at Tumbe’s vents and both sides of each wing joint", () => {
  const { plan, furnish } = pinnedStationPlan(
    TUMBE_PLAN.id,
    TUMBE_PLAN.revision,
  )!;
  const { near } = buildExteriorPacked(
    compileStation(plan, furnish),
    loadExteriorPieces(),
  );
  // Station XY, exposed height in metres. Sample inside the faces, clear
  // of their triangle edges, on the real flight mesh with both wing paints.
  const probes = [
    [11.13, 19.35, 4.9], // quay, between the fan bank and hatch
    [0.1, -2.37, 4.9], // core and pad deck sheets
    [-5.09, -2.19, 4.9],
    [35.91, 20.27, 4.9], // core and pier deck sheets
    [41.04, 19.96, 4.9],
    [37.45, 22.49, 4.84], // flashing closes the gap at the angled pier cornice
    [-5.15, 0.7, 5.06], // pad, both returns
    [-3.24, -5.69, 5.06],
    [41.9, 23.4, 5.06], // pier, both returns
    [38.9, 18.1, 5.06],
  ] as const;
  for (const [x, y, top] of probes) {
    const ray = new Ray(new Vector3(x, 10, -y), Vector3.Down());
    let faces = 0;
    for (const {
      tag,
      packed: { positions, indices },
    } of near.meshes) {
      if (tag !== "shell") continue;
      const vertex = (i: number) =>
        Vector3.FromArray(positions, 3 * indices[i]!);
      for (let i = 0; i < indices.length; i += 3) {
        if (Math.abs(positions[3 * indices[i]! + 1]! - top) > 0.001) continue;
        const hit = ray.intersectsTriangle(
          vertex(i),
          vertex(i + 1),
          vertex(i + 2),
        );
        if (hit && Math.abs(10 - hit.distance - top) < 0.001) faces++;
      }
    }
    expect(faces, `${x},${y} at ${top} m`).toBe(1);
  }
});

it("matches the main-thread exterior builder across every pinned plan (near, far, joined, and open pad bays)", () => {
  const pieces = loadExteriorPieces();
  const paintSets = stationFurnishPaintSets();
  const plans = allDrawnPinnedPlans();
  expect(plans.length).toBeGreaterThanOrEqual(5);

  for (const plan of plans) {
    const doc = pinnedStationPlan(plan.id, plan.revision)!;
    const station = compileStation(doc.plan, doc.furnish);
    const factionId = plan.id === NELCYNDA_PLAN.id ? "free" : undefined;

    // Build via worker pure pipeline
    const quick = buildExteriorQuickFar(station);
    const { near, far } = buildExteriorPacked(station, pieces, {
      paintSets,
      factionId,
    });
    expect(near.meshes.length, `${plan.id}: near meshes`).toBeGreaterThan(0);

    // Verify transferables cover every packed buffer without duplicates
    const transfers = collectPackedTransfers(
      [...near.meshes.map((m) => m.packed), far.far, far.joined],
      [...near.shellCards, ...near.roofCards.map(([, c]) => c)],
    );
    expect(transfers.length).toBeGreaterThan(near.meshes.length * 4);

    // Build via main-thread fallback on NullEngine
    const engine = new NullEngine();
    const refScene = new Scene(engine);
    refScene.useRightHandedSystem = true;
    const refCam = new FreeCamera("cam", new Vector3(0, 200, 0), refScene);
    const pose = {
      id: `ref:${plan.id}`,
      planId: plan.id,
      planRevision: plan.revision,
      x: 0,
      y: 0,
      heading: 0,
      factionId,
    };
    const ref = createStationExteriors(refScene, {
      pieces,
      paintSets,
      glassFadeMs: 0,
    });

    // Also mount through createStationExteriors in worker mode to verify open pad bays & glow parity.
    const wScene = new Scene(engine);
    wScene.useRightHandedSystem = true;
    const wCam = new FreeCamera("wcam", new Vector3(0, 200, 0), wScene);
    const fakeWorker = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      onerror: null,
      onmessageerror: null,
      postMessage(msg: { kind: string; request?: { id: number } }) {
        if (msg.kind === "build" && msg.request) {
          const id = msg.request.id;
          this.onmessage?.({
            data: { kind: "quickFar", id, data: quick },
          } as MessageEvent);
          this.onmessage?.({
            data: { kind: "near", id, data: near },
          } as MessageEvent);
          this.onmessage?.({
            data: { kind: "far", id, data: far },
          } as MessageEvent);
        }
      },
      terminate: vi.fn(),
    };
    const wExt = createStationExteriors(wScene, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => fakeWorker as unknown as Worker,
      }),
      pieces,
      paintSets,
      glassFadeMs: 0,
    });

    try {
      let settled = 0;
      for (let i = 0; i < 2000 && settled < 30; i++) {
        ref.update([pose], pose, undefined, refCam, 720);
        if (
          refScene.getMeshByName("station-exterior:far") &&
          (!far.joined || refScene.getMeshByName("station-exterior:joined"))
        )
          settled++;
      }
      for (let i = 0; i < 200; i++) {
        wExt.update([pose], pose, undefined, wCam, 720);
        if (wScene.getMeshByName("station-exterior:far")) break;
      }

      const refMeshes = new Map(
        ref
          .root(pose.id)!
          .getChildMeshes()
          .filter((m) => m.name.startsWith("station-exterior:"))
          .map((m) => [m.name, m as Mesh]),
      );
      const tilt = createStationTilt();
      for (const desc of near.meshes) {
        const expected = refMeshes.get(desc.name);
        expect(
          expected,
          `${plan.id}: missing reference mesh ${desc.name}`,
        ).toBeDefined();
        const uploaded = createPrepackedStationMesh(
          desc.name + ":worker",
          refScene,
          desc.packed,
        );
        tilt.addPrecomputed(uploaded, desc.packed.tiltEnds);
        expect(uploaded.getTotalVertices(), `${plan.id}:${desc.name}`).toBe(
          expected!.getTotalVertices(),
        );
        expect(uploaded.getTotalIndices(), `${plan.id}:${desc.name}`).toBe(
          expected!.getTotalIndices(),
        );
        for (const kind of [
          VertexBuffer.PositionKind,
          VertexBuffer.NormalKind,
          VertexBuffer.UV2Kind,
          VertexBuffer.ColorKind,
        ]) {
          expect(
            bufferBytes(uploaded, kind),
            `${plan.id}:${desc.name}:${kind}`,
          ).toEqual(bufferBytes(expected!, kind));
        }
        expect(
          Array.from(uploaded.getIndices()!),
          `${plan.id}:${desc.name}:indices`,
        ).toEqual(Array.from(expected!.getIndices()!));
      }

      if (far.far) {
        const refFar = refMeshes.get("station-exterior:far")!;
        const workerFar = createPrepackedStationMesh(
          "worker-far",
          refScene,
          far.far,
        );
        expect(workerFar.getTotalVertices(), `${plan.id}:far:v`).toBe(
          refFar.getTotalVertices(),
        );
        expect(workerFar.getTotalIndices(), `${plan.id}:far:i`).toBe(
          refFar.getTotalIndices(),
        );
        expect(
          bufferBytes(workerFar, VertexBuffer.PositionKind),
          `${plan.id}:far:pos`,
        ).toEqual(bufferBytes(refFar, VertexBuffer.PositionKind));
        expect(
          bufferBytes(workerFar, VertexBuffer.ColorKind),
          `${plan.id}:far:col`,
        ).toEqual(bufferBytes(refFar, VertexBuffer.ColorKind));
        expect(
          Array.from(workerFar.getIndices()!),
          `${plan.id}:far:idx`,
        ).toEqual(Array.from(refFar.getIndices()!));
      }

      if (far.joined) {
        const refJoined = refMeshes.get("station-exterior:joined")!;
        const workerJoined = createPrepackedStationMesh(
          "worker-joined",
          refScene,
          far.joined,
        );
        expect(workerJoined.getTotalVertices(), `${plan.id}:joined:v`).toBe(
          refJoined.getTotalVertices(),
        );
        expect(workerJoined.getTotalIndices(), `${plan.id}:joined:i`).toBe(
          refJoined.getTotalIndices(),
        );
        expect(
          bufferBytes(workerJoined, VertexBuffer.PositionKind),
          `${plan.id}:joined:pos`,
        ).toEqual(bufferBytes(refJoined, VertexBuffer.PositionKind));
        expect(
          bufferBytes(workerJoined, VertexBuffer.UV2Kind),
          `${plan.id}:joined:uv2`,
        ).toEqual(bufferBytes(refJoined, VertexBuffer.UV2Kind));
        expect(
          Array.from(workerJoined.getIndices()!),
          `${plan.id}:joined:idx`,
        ).toEqual(Array.from(refJoined.getIndices()!));
      }

      // Verify open pad bay floorSeen + glow vertex parity on every plan that has a landing pad.
      const padBerth = plan.berths.find((b) => b.kind === "pad");
      if (padBerth) {
        ref.setOpenRoofs(pose.id, new Set([padBerth.room]));
        wExt.setOpenRoofs(pose.id, new Set([padBerth.room]));
        for (let i = 0; i < 10; i++) {
          ref.update([pose], pose, undefined, refCam, 720);
          wExt.update([pose], pose, undefined, wCam, 720);
        }
        expect(wExt.floorSeen(pose.id, padBerth.room), `${plan.id}:bay`).toBe(
          ref.floorSeen(pose.id, padBerth.room),
        );
        expect(wExt.floorSeen(pose.id, padBerth.room), `${plan.id}:bay`).toBe(
          true,
        );
        const refGlow = refScene.getMeshByName("station-glow");
        const wGlow = wScene.getMeshByName("station-glow");
        expect(wGlow?.getTotalVertices(), `${plan.id}:glow`).toBe(
          refGlow?.getTotalVertices(),
        );
      }
    } finally {
      wExt.dispose();
      ref.dispose();
      refScene.dispose();
      wScene.dispose();
      engine.dispose();
    }
  }
}, 120_000);

it("recovers scenery after a transient furnish failure via askAgain()", () => {
  const pieces = loadExteriorPieces();
  const doc = pinnedStationPlan(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const station = compileStation(doc.plan, doc.furnish);
  const paintSets = stationFurnishPaintSets();
  const quick = buildExteriorQuickFar(station);
  const withoutScenery = buildExteriorPacked(
    station,
    createStationPieces({ ...pieces, scenery: undefined }),
    { paintSets, factionId: "free" },
  );
  const withScenery = buildExteriorPacked(station, pieces, {
    paintSets,
    factionId: "free",
  });

  let attempt = 0;
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const cam = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  const worker = {
    onmessage: null as ((ev: MessageEvent) => void) | null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg: { kind: string; request?: { id: number } }) {
      if (msg.kind === "build" && msg.request) {
        const id = msg.request.id;
        attempt++;
        const payload = attempt === 1 ? withoutScenery : withScenery;
        this.onmessage?.({
          data: { kind: "quickFar", id, data: quick },
        } as MessageEvent);
        this.onmessage?.({
          data: {
            kind: "near",
            id,
            data:
              attempt === 1
                ? {
                    ...payload.near,
                    missingFurnish: [
                      "/assets/station/furnish-r008/outpost.glb",
                    ],
                  }
                : payload.near,
          },
        } as MessageEvent);
        this.onmessage?.({
          data: { kind: "far", id, data: payload.far },
        } as MessageEvent);
      }
    },
    terminate: vi.fn(),
  };
  const ext = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => worker as unknown as Worker,
    }),
    paintSets,
  });
  const pose = {
    id: "rock-retry",
    planId: NELCYNDA_PLAN.id,
    planRevision: NELCYNDA_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
    factionId: "free",
  };
  try {
    for (let i = 0; i < 20; i++) ext.update([pose], pose, undefined, cam, 720);
    expect(attempt).toBe(1);
    expect(
      scene.meshes.filter((m) => m.name.startsWith("station-exterior:scenery")),
    ).toHaveLength(0);

    // Late file recovery triggers askAgain() -> worker rebuilds with scenery present.
    ext.askAgain();
    for (let i = 0; i < 20; i++) ext.update([pose], pose, undefined, cam, 720);
    expect(attempt).toBe(2);
    expect(
      scene.meshes.filter((m) => m.name.startsWith("station-exterior:scenery"))
        .length,
    ).toBeGreaterThan(0);
  } finally {
    ext.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 60_000);

it("builds a lightweight plan-derived quick far silhouette in a tiny fraction of near triangles", () => {
  const doc = pinnedStationPlan(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const station = compileStation(doc.plan, doc.furnish);
  const t0 = performance.now();
  const quick = buildExteriorQuickFar(station);
  const elapsed = performance.now() - t0;
  expect(quick.quickFar).toBeDefined();
  expect(quick.radius).toBeGreaterThan(50);
  expect(quick.quickFar!.indices.length / 3).toBeGreaterThan(20);
  expect(quick.quickFar!.indices.length / 3).toBeLessThan(5000);
  expect(elapsed).toBeLessThan(50);
});
