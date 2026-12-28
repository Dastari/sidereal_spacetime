import "@babylonjs/core/Meshes/thinInstanceMesh";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import { orbitalBatchRegions } from "./orbital-batch";
import { paintFamily, tintShipPaint } from "./ship-palette";
import { ShipFinishes } from "./ship-finishes";
import { instanceRepeatedJoints } from "./instanced-joints";
import { articulateParts } from "../orbital-parts";
import { playback } from "../orbital-motion";
import {
  applyDecalTheme,
  buildDecals,
  decalAtlases,
  nextDecalSheet,
  decalInk,
  disposeDecals,
  writeDecalName,
} from "./decals";
import { createNameBoard, isNameMark } from "./name-boards";

const engines: NullEngine[] = [];
function makeScene() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return scene;
}

afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  vi.unstubAllGlobals();
});

describe("orbitalBatchRegions equipment coalescing", () => {
  const row = (
    object: string,
    role: string,
    piece: string,
    region: string,
    x: number,
    y: number,
    view?: string,
  ) => ({
    object,
    role,
    piece,
    region,
    ...(view ? { view } : {}),
    matrix: [
      [1, 0, 0, x],
      [0, 1, 0, y],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ],
  });

  it("coalesces unlit flight-bank equipment across >32 m bounds while preserving hull 32 m cells and lit groups", () => {
    const local = new Map<string, unknown>([["module.radiator.lg", true]]);
    const regions = orbitalBatchRegions(
      [
        row(
          "mount:rad-1",
          "equipment",
          "module.radiator.lg",
          "ext",
          -10,
          -10,
          "both",
        ),
        row(
          "mount:rad-2",
          "equipment",
          "module.radiator.lg",
          "ext",
          45,
          35,
          "both",
        ),
        row(
          "prop:a",
          "equipment",
          "prop.props_bridge.chair",
          "bridge",
          -10,
          0,
          "flight",
        ),
        row(
          "prop:b",
          "equipment",
          "prop.props_bridge.chair",
          "bridge",
          45,
          0,
          "flight",
        ),
        row("mount:lit", "equipment", "module.lamp.sm", "lit-room", 0, 0),
        row("hull:a", "hull", "hull.straight.a", "hull", -10, 0),
        row("hull:b", "hull", "hull.straight.a", "hull", 45, 0),
      ],
      local,
      (id) => id === "module.lamp.sm",
    );
    expect(regions.get("mount:rad-1")).toBe(regions.get("mount:rad-2"));
    expect(regions.get("prop:a")).toBe(regions.get("prop:b"));
    // Local coated equipment stays separate from non-local props.
    expect(regions.get("mount:rad-1")).not.toBe(regions.get("prop:a"));
    // Lit receiver groups stay independent.
    expect(regions.get("mount:lit")).toBe("equipment:lit-room");
    // Hull tiles keep 32 m cell culling.
    expect(regions.get("hull:a")).not.toBe(regions.get("hull:b"));
  });

  it("coalesces deck equipment without rotor reactors and preserves reactor cells when a rotor reactor exists", () => {
    const local = new Map<string, unknown>();
    const noRotor = orbitalBatchRegions(
      [
        row(
          "furnishing:galley",
          "equipment",
          "prop.props_galley.counter",
          "galley",
          0,
          0,
          "deck",
        ),
        row(
          "furnishing:arms",
          "equipment",
          "prop.props_armory.locker",
          "armory",
          40,
          0,
          "deck",
        ),
      ],
      local,
      () => false,
      () => false,
    );
    expect(noRotor.get("furnishing:galley")).toBe(
      noRotor.get("furnishing:arms"),
    );

    const withRotor = orbitalBatchRegions(
      [
        row("core:reactor-p", "equipment", "reactor.lg", "eng", 8, 8, "deck"),
        row(
          "mount:battery",
          "equipment",
          "module.battery.lg",
          "eng",
          10,
          10,
          "deck",
        ),
        row(
          "furnishing:bridge",
          "equipment",
          "prop.props_bridge.chair",
          "bridge",
          40,
          0,
          "deck",
        ),
        row(
          "furnishing:med",
          "equipment",
          "prop.props_quarters.bed_single",
          "medbay",
          40,
          -20,
          "deck",
        ),
      ],
      local,
      () => false,
      (id) => id === "reactor.lg",
    );
    // Rotor reactor stays isolated per object; reactor cell stays separate from away cells.
    expect(withRotor.get("core:reactor-p")).toBe("equipment:eng");
    expect(withRotor.get("mount:battery")).not.toBe(
      withRotor.get("furnishing:bridge"),
    );
    // Non-reactor cells are tagged `"away"` for deck-solid coalescing while
    // retaining cell coordinates so coated `orbital-paint` preserves exact
    // `CabinBounce` material naming per cell.
    expect(withRotor.get("furnishing:bridge")).toContain('"away"');
    expect(withRotor.get("furnishing:med")).toContain('"away"');
    expect(withRotor.get("furnishing:bridge")).not.toBe(
      withRotor.get("furnishing:med"),
    );
  });
});

describe("paintFamily moving joint suffixes", () => {
  it("normalizes projector, slew, field and jaw suffixes identically to yaw/scan", () => {
    const scene = makeScene();
    const make = (name: string) => {
      const m = new PBRMaterial(name, scene);
      m.metallic = 0;
      m.roughness = 0.3;
      return m;
    };
    const base = paintFamily(make("primary~yaw"), true);
    expect(base).toBeDefined();
    expect(paintFamily(make("primary~projector"), true)).toBe(base);
    expect(paintFamily(make("trim~slew"), true)).toBe(base);
    expect(paintFamily(make("secondary~field"), true)).toBe(base);
    expect(paintFamily(make("accent~jaw0"), true)).toBe(base);
  });
});

describe("instanceRepeatedJoints", () => {
  function makeJointMesh(
    scene: Scene,
    parent: TransformNode,
    material: PBRMaterial,
    name: string,
    object: string,
    tag: string,
    piece: string,
    frame: Matrix,
    offset: Vector3,
  ) {
    // Asymmetric triangle so any rotation sign or axis bug is immediately caught.
    const localPts = [
      new Vector3(0.4, 0.05, 0.1),
      new Vector3(-0.2, 0.05, 0.35),
      new Vector3(-0.15, -0.05, -0.3),
    ];
    const localNorm = new Vector3(0.1, 0.9, 0.424264).normalize();
    const positions: number[] = [];
    const normals: number[] = [];
    for (const p of localPts) {
      const world = Vector3.TransformCoordinates(p.add(offset), frame);
      positions.push(world.x, world.y, world.z);
      const wn = Vector3.TransformNormal(localNorm, frame).normalize();
      normals.push(wn.x, wn.y, wn.z);
    }
    const mesh = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.indices = [0, 1, 2];
    vd.applyToMesh(mesh);
    mesh.parent = parent;
    mesh.material = material;
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    mesh.hasVertexAlpha = false;
    mesh.metadata = {
      orbitalJoint: tag,
      orbitalFrame: frame,
      orbitalPiece: piece,
      paintSpans: [
        { start: 0, name: "metal", piece, colour: [0.5, 0.5, 0.5], finish: 3 },
      ],
      authoredStudy: {
        materialKey: "solid",
        placementRanges: [
          {
            object,
            piece,
            role: "equipment",
            material: "metal",
            indexStart: 0,
            indexCount: 3,
          },
        ],
        equipmentOnly: true,
      },
    };
    return mesh;
  }

  function transformedVertices(mesh: Mesh, instanceMatrix?: Matrix): Vector3[] {
    const pos = mesh.getVerticesData("position")!;
    const world = instanceMatrix
      ? instanceMatrix.multiply(mesh.computeWorldMatrix(true))
      : mesh.computeWorldMatrix(true);
    const out: Vector3[] = [];
    for (let i = 0; i < pos.length; i += 3) {
      out.push(
        Vector3.TransformCoordinates(
          new Vector3(pos[i], pos[i + 1], pos[i + 2]),
          world,
        ),
      );
    }
    return out;
  }

  it("collapses identical solid fan joints across mounts and matches non-instanced rotation & per-mount faults", () => {
    const scene = makeScene();
    const parentA = new TransformNode("ref", scene);
    const parentB = new TransformNode("inst", scene);
    const solid = new PBRMaterial("solid", scene);
    new ShipFinishes(solid);

    const frame1 = Matrix.RotationY(Math.PI / 2).multiply(
      Matrix.Translation(4, 2, -3),
    );
    const frame2 = Matrix.RotationY(-Math.PI / 2).multiply(
      Matrix.Translation(-6, 2, 5),
    );
    const specs = [
      ["mount:rad-1", "fan0", frame1, new Vector3(0.5, 0, 0.5)],
      ["mount:rad-1", "fan1", frame1, new Vector3(-0.5, 0, 0.5)],
      ["mount:rad-2", "fan0", frame2, new Vector3(0.5, 0, 0.5)],
      ["mount:rad-2", "fan1", frame2, new Vector3(-0.5, 0, 0.5)],
    ] as const;

    const refMeshes = specs.map(([obj, tag, fr, off], i) =>
      makeJointMesh(
        scene,
        parentA,
        solid,
        `ref-${i}`,
        obj,
        tag,
        "module.radiator.lg",
        fr,
        off,
      ),
    );
    const instMeshes = specs.map(([obj, tag, fr, off], i) =>
      makeJointMesh(
        scene,
        parentB,
        solid,
        `inst-${i}`,
        obj,
        tag,
        "module.radiator.lg",
        fr,
        off,
      ),
    );

    const saved = instanceRepeatedJoints(instMeshes, parentB, "ship");
    expect(saved).toBe(3);
    expect(instMeshes).toHaveLength(1);
    const master = instMeshes[0];
    expect(master.material).toBe(solid);
    expect(master.thinInstanceCount).toBe(4);
    expect(tintShipPaint(master, () => [0.2, 0.4, 0.8])).toBe(true);

    const controls = playback();
    controls.mountFaults = new Map([["mount:rad-2", "off"]]);
    const stepRef = articulateParts(refMeshes, controls)!;
    const stepInst = articulateParts(instMeshes, controls)!;
    for (let k = 0; k < 5; k++) {
      stepRef(0.05);
      stepInst(0.05);
    }

    const buf = master.metadata.instancedJointMatrices as Float32Array;
    for (let i = 0; i < specs.length; i++) {
      const expected = transformedVertices(refMeshes[i]);
      const actual = transformedVertices(master, Matrix.FromArray(buf, i * 16));
      for (let v = 0; v < expected.length; v++) {
        expect(Vector3.Distance(actual[v], expected[v])).toBeLessThan(1e-4);
      }
    }

    // Break only the first bearing of the first radiator, then repair it.
    controls.damage = new Map([["mount:rad-1", 1]]);
    stepRef(0.05);
    stepInst(0.05);
    expect(refMeshes[0].isEnabled()).toBe(false);
    expect(refMeshes[1].isEnabled()).toBe(true);
    expect(Matrix.FromArray(buf).determinant()).toBe(0);
    for (const i of [1, 2, 3])
      expect(Matrix.FromArray(buf, i * 16).determinant()).toBeCloseTo(1);
    controls.damage = undefined;
    stepRef(0.05);
    stepInst(0.05);
    expect(refMeshes[0].isEnabled()).toBe(true);
    expect(Matrix.FromArray(buf).determinant()).toBeCloseTo(1);
  });

  it("keeps mount-scoped deck louvers grouped per mount and matches exact louver tilt", () => {
    const scene = makeScene();
    const parentA = new TransformNode("ref", scene);
    const parentB = new TransformNode("inst", scene);
    const solid = new PBRMaterial("solid", scene);
    new ShipFinishes(solid);

    const frame1 = Matrix.Translation(2, 1, 0);
    const frame2 = Matrix.Translation(-8, 1, 4);
    const specs = [
      ["mount:ls-1", "louver0", frame1, new Vector3(0, 0.2, 0)],
      ["mount:ls-1", "louver1", frame1, new Vector3(0, 0.4, 0)],
      ["mount:ls-2", "louver0", frame2, new Vector3(0, 0.2, 0)],
      ["mount:ls-2", "louver1", frame2, new Vector3(0, 0.4, 0)],
    ] as const;

    const refMeshes = specs.map(([obj, tag, fr, off], i) =>
      makeJointMesh(
        scene,
        parentA,
        solid,
        `ref-${i}`,
        obj,
        tag,
        "module.life-support.md",
        fr,
        off,
      ),
    );
    const instMeshes = specs.map(([obj, tag, fr, off], i) =>
      makeJointMesh(
        scene,
        parentB,
        solid,
        `inst-${i}`,
        obj,
        tag,
        "module.life-support.md",
        fr,
        off,
      ),
    );

    const saved = instanceRepeatedJoints(instMeshes, parentB, "mount");
    expect(saved).toBe(2);
    expect(instMeshes).toHaveLength(2);
    expect(instMeshes.every((m) => m.metadata.roomCullWhole === true)).toBe(
      true,
    );
    expect(instMeshes[0].thinInstanceCount).toBe(2);
    expect(instMeshes[1].thinInstanceCount).toBe(2);

    const controls = playback();
    const stepRef = articulateParts(refMeshes, controls)!;
    const stepInst = articulateParts(instMeshes, controls)!;
    stepRef(0.08);
    stepInst(0.08);

    for (let g = 0; g < 2; g++) {
      const master = instMeshes[g];
      const buf = master.metadata.instancedJointMatrices as Float32Array;
      for (let j = 0; j < 2; j++) {
        const expected = transformedVertices(refMeshes[g * 2 + j]);
        const actual = transformedVertices(
          master,
          Matrix.FromArray(buf, j * 16),
        );
        for (let v = 0; v < expected.length; v++)
          expect(Vector3.Distance(actual[v], expected[v])).toBeLessThan(1e-4);
      }
    }
  });

  it("merges UV-bearing solid louvers with per-louver paintSpan suffixes and groups deck fans by room", () => {
    const scene = makeScene();
    const parent = new TransformNode("deck", scene);
    const solid = new PBRMaterial("solid", scene);
    new ShipFinishes(solid);

    const frame = Matrix.Translation(3, 1, 1);
    const meshes = [0, 1, 2].map((i) => {
      const m = makeJointMesh(
        scene,
        parent,
        solid,
        `louver-${i}`,
        "mount:life",
        `louver${i}`,
        "module.life-support.lg",
        frame,
        new Vector3(0, 0.2 * i, 0),
      );
      // Authored GLBs carry UV channels even on untextured `solid` materials,
      // and paintSpans carry distinct `~louverN` suffixes.
      m.setVerticesData("uv", new Float32Array(m.getTotalVertices() * 2));
      m.metadata.paintSpans[0].name = `metal~louver${i}`;
      return m;
    });

    const saved = instanceRepeatedJoints(meshes, parent, (x) =>
      x >= 0 ? "eng" : "other",
    );
    expect(saved).toBe(2);
    expect(meshes).toHaveLength(1);
    expect(meshes[0].thinInstanceCount).toBe(3);
    expect(meshes[0].metadata.roomCullWhole).toBe(true);
  });
});

describe("buildDecals atlas mode", () => {
  it("shares one upload turn among exteriors that finish loading together", async () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (next: () => void) =>
      callbacks.push(next),
    );
    const scene = makeScene();
    const draws: number[] = [];
    const work = [1, 2, 3].map(async (n) => {
      await nextDecalSheet(scene);
      draws.push(n);
    });
    for (let i = 1; i <= 3; i++) {
      expect(callbacks).toHaveLength(1);
      callbacks.shift()!();
      await Promise.resolve();
      expect(draws).toHaveLength(i);
    }
    await Promise.all(work);
    expect(draws).toEqual([1, 2, 3]);
    expect(callbacks).toHaveLength(0);
  });

  function stubCanvas() {
    const ops: string[] = [];
    const ctx: Record<string, unknown> = {
      save: () => ops.push("save"),
      restore: () => ops.push("restore"),
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      translate: () => {},
      clearRect: () => {},
      fillText: (text: string) => ops.push(`text:${text}`),
      measureText: () => ({ width: 100 }),
      beginPath2: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      ellipse: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      fillRect: () => {},
      rotate: () => {},
    };
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        first = true;
        getContext(_type: string, options?: CanvasRenderingContext2DSettings) {
          if (this.first && options?.willReadFrequently) ops.push("cpu");
          this.first = false;
          return ctx;
        }
      },
    );
    return ops;
  }

  const quad = (x: number) =>
    [
      [x, 0, 0],
      [x + 2, 0, 0],
      [x + 2, 0, 0.5],
      [x, 0, 0.5],
    ] as const;

  it("packs decals per view into one atlas mesh, updates theme vertex colors, redraws names, and disposes cleanly", () => {
    const ops = stubCanvas();
    const scene = makeScene();
    const parent = new TransformNode("ship", scene);
    const dressed = {
      id: "test-ship",
      markings: { name: "OLD NAME", number: "FG-01", emblem: "planet" },
      decals: [
        {
          kind: "name",
          view: "both",
          normal: [0, 1, 0],
          corners: quad(0),
          light: true,
        },
        {
          kind: "number",
          view: "both",
          normal: [0, 1, 0],
          corners: quad(4),
          light: false,
        },
        {
          kind: "emblem",
          view: "flight",
          normal: [0, 1, 0],
          corners: quad(8),
          light: false,
        },
        {
          kind: "name",
          view: "flight",
          normal: [0, 1, 0],
          corners: quad(12),
          light: true,
        },
      ],
    } as unknown as DressedShip;

    const handles = buildDecals(
      scene,
      parent,
      dressed,
      "federation",
      true,
      true,
      true,
    );
    expect(handles).toHaveLength(2);
    expect(handles[0].slots).toHaveLength(2);
    expect(handles[1].slots).toHaveLength(2);
    expect(handles[0].mesh.getTotalVertices()).toBe(8);
    expect(handles[0].mesh.getTotalIndices()).toBe(12);
    expect(handles[0].mesh.hasVertexAlpha).toBe(false);

    // Per-quad ink colors reflect each decal's own `light` flag independently.
    const colorsBefore = handles[0].mesh.getVerticesData(
      VertexBuffer.ColorKind,
    )!;
    const inkLight = decalInk("federation", dressed.decals[0], true, true);
    const inkDark = decalInk("federation", dressed.decals[1], true, true);
    expect(colorsBefore[0]).toBeCloseTo(inkLight[0], 4);
    expect(colorsBefore[16]).toBeCloseTo(inkDark[0], 4);

    // Theme switch updates vertex colors cleanly.
    applyDecalTheme(handles[0], "riftjack");
    const colorsAfter = handles[0].mesh.getVerticesData(
      VertexBuffer.ColorKind,
    )!;
    const rjInk0 = decalInk("riftjack", dressed.decals[0], true, true);
    expect(colorsAfter[0]).toBeCloseTo(rjInk0[0], 4);

    // Renaming redraws only the `name` slots across atlases.
    ops.length = 0;
    writeDecalName(handles, "NEW NAME");
    expect(ops.filter((o) => o === "text:NEW NAME")).toHaveLength(2);

    disposeDecals(handles);
    expect(handles.every((h) => h.mesh.isDisposed())).toBe(true);

    // A ship of another player: the names, which a name of its own replaces, and all the rest.
    ops.length = 0;
    const sheets = [
      ...decalAtlases(scene, parent, dressed, "federation", true, true, true),
    ];
    expect(ops).toEqual([]);
    const first = sheets[0]!();
    expect(ops.filter((o) => o === "cpu")).toHaveLength(1);
    const outside = [first, sheets[1]!()],
      names = outside.filter(({ mesh }) => isNameMark(mesh)),
      kinds = (of: typeof outside) =>
        of.map(({ slots }) => slots!.map(({ decal }) => decal.kind));
    expect(ops.filter((o) => o === "cpu")).toHaveLength(2);
    expect(outside).toHaveLength(2);
    expect(kinds(names)).toEqual([["name", "name"]]);
    expect(kinds(outside.filter((one) => !names.includes(one)))).toEqual([
      ["number", "emblem"],
    ]);
    const board = createNameBoard(
        parent,
        names.map(({ mesh }) => mesh),
        "OWN",
      )!,
      of = (mesh: Mesh, kind: string) => [...mesh.getVerticesData(kind)!];
    for (const kind of [VertexBuffer.PositionKind, VertexBuffer.ColorKind])
      expect(of(board.mesh, kind)).toEqual(of(names[0]!.mesh, kind));
    board.dispose();
    disposeDecals(outside);
  });
});
