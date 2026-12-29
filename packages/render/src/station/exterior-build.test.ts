import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import {
  compileStation,
  pinnedStationPlan,
} from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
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

function loadExteriorPieces() {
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
  return createStationPieces({
    ...stationKitPieces(kit, { hullLod: 1 }),
    link: stationKitLinks(kit),
    ...stationFurnishPiecesOf(furnishKit),
  });
}

function bufferBytes(mesh: Mesh, kind: string) {
  const data = mesh.getVertexBuffer(kind)?.getData();
  if (!data || !ArrayBuffer.isView(data)) return undefined;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

it("matches the main-thread exterior builder bit-for-bit on a large station in a rock", () => {
  const pieces = loadExteriorPieces();
  const doc = pinnedStationPlan(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const station = compileStation(doc.plan, doc.furnish);
  const paintSets = stationFurnishPaintSets();

  // Build via worker pure pipeline
  const { near, far } = buildExteriorPacked(station, pieces, {
    paintSets,
    factionId: "free",
  });
  expect(near.meshes.length).toBeGreaterThan(0);
  expect(far.far).toBeDefined();
  expect(far.joined).toBeDefined();

  // Verify transferables cover every packed buffer without duplicates
  const transfers = collectPackedTransfers(
    [...near.meshes.map((m) => m.packed), far.far, far.joined],
    [...near.shellCards, ...near.roofCards.map(([, c]) => c)],
  );
  expect(transfers.length).toBeGreaterThan(near.meshes.length * 4);

  // Build via main-thread fallback on NullEngine
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  const pose = {
    id: "ref",
    planId: NELCYNDA_PLAN.id,
    planRevision: NELCYNDA_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
    factionId: "free",
  };
  const ref = createStationExteriors(scene, {
    pieces,
    paintSets,
    glassFadeMs: 0,
  });
  try {
    ref.update([pose], pose, undefined, camera, 720);
    // Run until exact far and joined meshes (including tilt sort) finish on the reference
    let settled = 0;
    for (let i = 0; i < 2000 && settled < 30; i++) {
      ref.update([pose], pose, undefined, camera, 720);
      if (
        scene.getMeshByName("station-exterior:far") &&
        scene.getMeshByName("station-exterior:joined")
      )
        settled++;
    }

    const refMeshes = new Map(
      ref
        .root("ref")!
        .getChildMeshes()
        .filter((m) => m.name.startsWith("station-exterior:"))
        .map((m) => [m.name, m as Mesh]),
    );
    const tilt = createStationTilt();
    for (const desc of near.meshes) {
      const expected = refMeshes.get(desc.name);
      expect(expected, `missing reference mesh ${desc.name}`).toBeDefined();
      const uploaded = createPrepackedStationMesh(
        desc.name + ":worker",
        scene,
        desc.packed,
      );
      tilt.addPrecomputed(uploaded, desc.packed.tiltEnds);
      expect(uploaded.getTotalVertices()).toBe(expected!.getTotalVertices());
      expect(uploaded.getTotalIndices()).toBe(expected!.getTotalIndices());
      for (const kind of [
        VertexBuffer.PositionKind,
        VertexBuffer.NormalKind,
        VertexBuffer.UV2Kind,
        VertexBuffer.ColorKind,
      ]) {
        expect(bufferBytes(uploaded, kind)).toEqual(
          bufferBytes(expected!, kind),
        );
      }
      expect(Array.from(uploaded.getIndices()!)).toEqual(
        Array.from(expected!.getIndices()!),
      );
    }

    const refFar = refMeshes.get("station-exterior:far")!;
    const workerFar = createPrepackedStationMesh("worker-far", scene, far.far!);
    expect(workerFar.getTotalVertices()).toBe(refFar.getTotalVertices());
    expect(workerFar.getTotalIndices()).toBe(refFar.getTotalIndices());
    expect(bufferBytes(workerFar, VertexBuffer.PositionKind)).toEqual(
      bufferBytes(refFar, VertexBuffer.PositionKind),
    );
    expect(bufferBytes(workerFar, VertexBuffer.ColorKind)).toEqual(
      bufferBytes(refFar, VertexBuffer.ColorKind),
    );
    expect(Array.from(workerFar.getIndices()!)).toEqual(
      Array.from(refFar.getIndices()!),
    );

    const refJoined = refMeshes.get("station-exterior:joined")!;
    const workerJoined = createPrepackedStationMesh(
      "worker-joined",
      scene,
      far.joined!,
    );
    expect(workerJoined.getTotalVertices()).toBe(refJoined.getTotalVertices());
    expect(workerJoined.getTotalIndices()).toBe(refJoined.getTotalIndices());
    expect(bufferBytes(workerJoined, VertexBuffer.PositionKind)).toEqual(
      bufferBytes(refJoined, VertexBuffer.PositionKind),
    );
    expect(Array.from(workerJoined.getIndices()!)).toEqual(
      Array.from(refJoined.getIndices()!),
    );
  } finally {
    ref.dispose();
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
