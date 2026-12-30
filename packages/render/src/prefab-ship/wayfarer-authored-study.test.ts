import { configureShipGlass } from "./ship-glass";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { WAYFARER_ACCESS_PHYSICAL } from "@sidereal/content/wayfarer-access-profile";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { appendTransformed, type MergeGroup } from "./batch";
import { transformPoint } from "./frames";
import {
  authoredInstanceMatrix,
  authoredMaterialIdentity,
  authoredThemeSlot,
  precomputeDocumentImageDigests,
  readAuthoredGlb,
  loadAuthoredStudy,
  type AuthoredGlbDocument,
} from "./wayfarer-authored-study";

const identity = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
];
describe("authored study frame admission", () => {
  it("places reusable indexed corner witnesses once in the game frame", () => {
    // Independent column-vector source formula: A*(x,-z,y), then F at origin(-2,0).
    const source = [
      [0, -1, 0, 4.75],
      [1, 0, 0, 2],
      [0, 0, 1, 0.2],
      [0, 0, 0, 1],
    ];
    const matrix = authoredInstanceMatrix("piece-local", source, [-2, 0]);
    for (const x of [-1, 2])
      for (const y of [-0.2, 0.8])
        for (const z of [-0.6, 1.3]) {
          const author = [x, -z, y];
          const placed = [4.75 - author[1], 2 + author[0], 0.2 + author[2]];
          expect(transformPoint(matrix, [x, y, z])).toEqual([
            -placed[1],
            placed[2],
            -(placed[0] + 2),
          ]);
        }
  });
  it("does not repeat baked unique node placements", () => {
    const repeated = [
      [0, -1, 0, 4.75],
      [1, 0, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    const matrix = authoredInstanceMatrix("ship-node-baked", repeated, [-2, 0]);
    // Point is already transformed by the imported bulkhead node in glTF Y-up.
    expect(transformPoint(matrix, [4.75, 1.4, -0.5])).toEqual([
      -0.5, 1.4, -6.75,
    ]);
    expect(matrix).toEqual(
      authoredInstanceMatrix("ship-node-baked", identity, [-2, 0]),
    );
  });
  it("preserves true prop scale and signed mirrors without a second mirror flag", () => {
    const source = [
      [-1, 0, 0, 3],
      [0, 1, 0, 2],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    const matrix = authoredInstanceMatrix("piece-local", source, [0, 0]);
    expect(transformPoint(matrix, [0.25, 1.2, 0.5])).toEqual([
      -1.5, 1.2, -2.75,
    ]);
    expect(Matrix.FromArray(matrix).determinant()).toBe(-1);
  });
  it("keeps reflected winding, inverse-transpose normals and tangent sign coherent", () => {
    const group: MergeGroup = {
      key: "test",
      positions: [],
      normals: [],
      indices: [],
    };
    const matrix = Matrix.Scaling(-2, 3, 1).asArray();
    appendTransformed(
      group,
      [0, 0, 0, 1, 0, 0, 0, 1, 0],
      [0, 0, 1, 0, 0, 1, 0, 0, 1],
      [0, 1, 2],
      matrix,
      {
        uvs: [0, 0, 1, 0, 0, 1],
        tangents: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1],
      },
      { correctNormals: true },
    );
    expect(group.indices).toEqual([0, 2, 1]);
    expect(group.normals).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(group.tangents).toEqual([-1, 0, 0, -1, -1, 0, 0, -1, -1, 0, 0, -1]);
    expect(group.uvs).toEqual([0, 0, 1, 0, 0, 1]);
  });
  it("rejects non-finite placement data", () => {
    expect(() =>
      authoredInstanceMatrix("piece-local", [[NaN]], [0, 0]),
    ).toThrow();
  });
});

function textured(index: number, pixels: number[]): AuthoredGlbDocument {
  return {
    binary: Uint8Array.from(pixels),
    json: {
      textures: Array.from({ length: index + 1 }, () => ({
        source: 0,
        sampler: 0,
      })),
      images: [{ mimeType: "image/png", bufferView: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pixels.length }],
      samplers: [
        { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
      ],
    },
  };
}
describe("authored material pooling", () => {
  it("uses complete embedded image bytes and sampler, independent of local texture index", () => {
    const a = {
      name: "screen",
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      extras: { sr_family: "emissive" },
    };
    const b = {
      ...a,
      pbrMetallicRoughness: { baseColorTexture: { index: 1 } },
    };
    const first = authoredMaterialIdentity(
      textured(0, [1, 2, 3]),
      a,
      "emissive",
    );
    expect(
      authoredMaterialIdentity(textured(1, [1, 2, 3]), b, "emissive"),
    ).toBe(first);
    expect(
      authoredMaterialIdentity(textured(0, [1, 2, 4]), a, "emissive"),
    ).not.toBe(first);
    const changed = textured(0, [1, 2, 3]);
    changed.json.samplers = [{ magFilter: 9728 }];
    expect(authoredMaterialIdentity(changed, a, "emissive")).not.toBe(first);
  });
  it("pre-hashed image digests produce identical authored material identity", async () => {
    const doc = textured(0, [11, 22, 33, 44]);
    const mat = {
      name: "screen",
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      extras: { sr_family: "emissive" },
    };
    const syncId = authoredMaterialIdentity(doc, mat, "emissive");
    const pre = textured(0, [11, 22, 33, 44]);
    await precomputeDocumentImageDigests(pre);
    expect(authoredMaterialIdentity(pre, mat, "emissive")).toBe(syncId);
  });
  it("does not pool same-name glass, decal or opaque definitions", () => {
    const source = textured(0, [1, 2, 3]);
    const material = {
      name: "primary",
      alphaMode: "OPAQUE",
      doubleSided: true,
    };
    const key = authoredMaterialIdentity(source, material, "plastic-light");
    expect(
      authoredMaterialIdentity(
        source,
        { ...material, alphaMode: "BLEND" },
        "plastic-light",
      ),
    ).not.toBe(key);
    expect(
      authoredMaterialIdentity(
        source,
        {
          ...material,
          extensions: { KHR_materials_transmission: { transmissionFactor: 1 } },
        },
        "glass",
      ),
    ).not.toBe(key);
  });
  it("pools Blender duplicate aliases only when every rendering property and family matches", () => {
    const source = textured(0, [1, 2, 3]);
    const material = {
      name: "trim.001",
      pbrMetallicRoughness: {
        baseColorFactor: [0.1, 0.2, 0.3, 1],
        roughnessFactor: 0.6,
      },
      extras: { sr_family: "plastic-dark" },
    };
    const key = authoredMaterialIdentity(source, material, "plastic-dark");
    expect(
      authoredMaterialIdentity(
        source,
        { ...material, name: "trim.002" },
        "plastic-dark",
      ),
    ).toBe(key);
    for (const changed of [
      { ...material, alphaMode: "BLEND" },
      { ...material, doubleSided: true },
      {
        ...material,
        pbrMetallicRoughness: {
          ...material.pbrMetallicRoughness,
          roughnessFactor: 0.7,
        },
      },
      { ...material, extras: { sr_family: "plastic-dark", mutable: true } },
      {
        ...material,
        extensions: {
          KHR_materials_emissive_strength: { emissiveStrength: 2 },
        },
      },
    ])
      expect(
        authoredMaterialIdentity(source, changed, "plastic-dark"),
      ).not.toBe(key);
    expect(authoredMaterialIdentity(source, material, "metal")).not.toBe(key);
    expect(
      authoredMaterialIdentity(
        source,
        { ...material, name: "primary" },
        "plastic-dark",
      ),
    ).not.toBe(key);
    expect(
      authoredMaterialIdentity(
        source,
        { ...material, name: "trim.1" },
        "plastic-dark",
      ),
    ).not.toBe(key);
  });
  it("rejects borrowed changed bytes before import", () => {
    expect(() =>
      readAuthoredGlb(Uint8Array.of(1, 2, 3), "0".repeat(64)),
    ).toThrow("hash mismatch");
  });
  it("rejects external images rather than substituting a flat screen", () => {
    const source = textured(0, [1]);
    source.json.images = [{ uri: "mutable.png" }];
    expect(() =>
      authoredMaterialIdentity(
        source,
        { name: "screen", emissiveTexture: { index: 0 } },
        "emissive",
      ),
    ).toThrow("External authored image");
  });
});

it("partitions receiver placements without changing indexed attributes or material pooling", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const bytes = new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/ship-study/wayfarer-authored-r001/glb/floor/floor.grate.glb",
        import.meta.url,
      ),
    ),
  );
  const pieces = [
    {
      id: "floor.grate",
      file: "floor.grate.glb",
      sha256:
        "55d663ea86cef90fb3f155e3e8c436aa4ac7c4e467842066f6852c7834ee9317",
      triangles: 1404,
      frame: "piece-local" as const,
    },
  ];
  const instances = [
    {
      object: "lounge-grate",
      piece: "floor.grate",
      role: "floor",
      matrix: identity,
    },
    {
      object: "rest-grate",
      piece: "floor.grate",
      role: "floor",
      matrix: identity.map((row, i) =>
        row.map((v, j) => (i === 0 && j === 3 ? 2 : v)),
      ),
    },
  ];
  const palette = {
    deck_dark: { family: "plastic-deck" },
    secondary: { family: "plastic-dark" },
    trim: { family: "plastic-dark" },
  };
  const snapshot = (candidate: Awaited<ReturnType<typeof loadAuthoredStudy>>) =>
    candidate.meshes
      .flatMap((mesh) => {
        const indices = mesh.getIndices()!;
        return mesh.metadata.authoredStudy.placementRanges.map(
          (range: {
            object: string;
            material: string;
            indexStart: number;
            indexCount: number;
          }) => ({
            object: range.object,
            material: range.material,
            materialKey: mesh.metadata.authoredStudy.materialKey,
            attributes: mesh
              .getVerticesDataKinds()
              .sort()
              .map((kind) => {
                const values = mesh.getVerticesData(kind)!;
                const size = values.length / mesh.getTotalVertices();
                return [
                  kind,
                  Array.from(
                    indices.slice(
                      range.indexStart,
                      range.indexStart + range.indexCount,
                    ),
                  ).flatMap((i) =>
                    Array.from(values.slice(i * size, (i + 1) * size)),
                  ),
                ];
              }),
          }),
        );
      })
      .sort((a, b) =>
        `${a.object}:${a.material}`.localeCompare(`${b.object}:${b.material}`),
      );
  try {
    const original = await loadAuthoredStudy(
      scene,
      pieces,
      instances,
      palette,
      [0, 0],
      async () => bytes,
    );
    const expected = snapshot(original);
    expect(original.meshes).toHaveLength(3);
    original.dispose();
    const regions = new Map([["lounge-grate", "lounge"]]);
    const split = await loadAuthoredStudy(
      scene,
      pieces,
      instances,
      palette,
      [0, 0],
      async () => {
        regions.clear(); // Async caller changes must not alter the admitted cohort.
        return bytes;
      },
      { batchRegions: regions },
    );
    expect(split.meshes).toHaveLength(6);
    expect(split.report.placedTriangles).toBe(2808);
    expect(snapshot(split)).toEqual(expected);
    expect(new Set(split.meshes.map((mesh) => mesh.material)).size).toBe(3);
    for (const mesh of split.meshes) {
      const metadata = mesh.metadata.authoredStudy;
      expect(metadata.placementRanges).toHaveLength(1);
      expect(metadata.receiverRegion).toBe(
        metadata.placementRanges[0].object === "lounge-grate"
          ? "lounge"
          : "rest",
      );
    }
    split.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(0);
    // Regions with lamps of their own: the same surfaces, no paint in two of them.
    const rooms = await loadAuthoredStudy(
      scene,
      pieces,
      instances,
      palette,
      [0, 0],
      async () => bytes,
      {
        batchRegions: new Map([["lounge-grate", "lounge"]]),
        regionPaints: true,
        reuseSources: true,
      },
    );
    expect(snapshot(rooms)).toEqual(expected);
    const paints = new Set(
      rooms.meshes.map((mesh) => mesh.material as PBRMaterial),
    );
    expect(paints.size).toBe(rooms.meshes.length);
    expect(scene.materials).toHaveLength(paints.size);
    for (const paint of paints)
      expect(
        [...paints].filter(
          (other) =>
            other.name === paint.name &&
            other.albedoColor.equals(paint.albedoColor) &&
            other.roughness === paint.roughness &&
            other.maxSimultaneousLights === paint.maxSimultaneousLights,
        ),
      ).toHaveLength(2);
    rooms.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(0);
    let imports = 0;
    await expect(
      loadAuthoredStudy(
        scene,
        pieces,
        instances,
        palette,
        [0, 0],
        async () => {
          imports++;
          return bytes;
        },
        { batchRegions: new Map([["unknown-grate", "lounge"]]) },
      ),
    ).rejects.toThrow("Unknown authored receiver placement");
    expect(imports).toBe(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("registers retained materials for shader invalidation and removes them on disposal", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  try {
    new PBRMaterial("unrelated", scene);
    const bytes = new Uint8Array(
      readFileSync(
        new URL(
          "../../../../assets/runtime/ship-study/wayfarer-authored-r001/glb/floor/floor.grate.glb",
          import.meta.url,
        ),
      ),
    );
    const before = [...scene.materials];
    const candidate = await loadAuthoredStudy(
      scene,
      [
        {
          id: "floor.grate",
          file: "floor.grate.glb",
          sha256:
            "55d663ea86cef90fb3f155e3e8c436aa4ac7c4e467842066f6852c7834ee9317",
          triangles: 1404,
          frame: "piece-local",
        },
      ],
      [
        {
          object: "test-grate",
          piece: "floor.grate",
          role: "floor",
          matrix: identity,
        },
      ],
      {
        deck_dark: { family: "plastic-deck" },
        secondary: { family: "plastic-dark" },
        trim: { family: "plastic-dark" },
      },
      [0, 0],
      async () => bytes,
    );
    const used = [...new Set(candidate.meshes.map((mesh) => mesh.material))];
    expect(used).toHaveLength(3);
    expect(used.every((material) => scene.materials.includes(material!))).toBe(
      true,
    );
    expect(scene.meshes).toEqual(candidate.meshes);
    candidate.dispose();
    candidate.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toEqual(before);
    // A second invalid asset must release the first imported container while
    // preserving unrelated registered resources.
    await expect(
      loadAuthoredStudy(
        scene,
        [
          {
            id: "floor.grate",
            file: "floor.grate.glb",
            sha256:
              "55d663ea86cef90fb3f155e3e8c436aa4ac7c4e467842066f6852c7834ee9317",
            triangles: 1404,
            frame: "piece-local",
          },
          {
            id: "broken",
            file: "broken.glb",
            sha256: "0".repeat(64),
            triangles: 1,
            frame: "piece-local",
          },
        ],
        [
          {
            object: "test-grate",
            piece: "floor.grate",
            role: "floor",
            matrix: identity,
          },
        ],
        {
          deck_dark: { family: "plastic-deck" },
          secondary: { family: "plastic-dark" },
          trim: { family: "plastic-dark" },
        },
        [0, 0],
        async (piece) => (piece.id === "broken" ? Uint8Array.of(1) : bytes),
      ),
    ).rejects.toThrow("hash mismatch");
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toEqual(before);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("cancels a pending asset fetch when its scene is disposed", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  let finish!: (bytes: Uint8Array) => void;
  const pending = new Promise<Uint8Array>((resolve) => (finish = resolve));
  const load = loadAuthoredStudy(
    scene,
    [
      {
        id: "test",
        file: "test.glb",
        sha256: "0".repeat(64),
        triangles: 1,
        frame: "piece-local",
      },
    ],
    [],
    {},
    [0, 0],
    () => pending,
  );
  scene.dispose();
  finish(Uint8Array.of(1, 2, 3));
  await expect(load).rejects.toThrow("load cancelled");
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  expect(scene.textures).toHaveLength(0);
  engine.dispose();
});

it("cancels a pending asset fetch when only its owning vessel is revoked", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  let finish!: (bytes: Uint8Array) => void;
  const pending = new Promise<Uint8Array>((resolve) => (finish = resolve));
  const owner = new TransformNode("pending-vessel", scene);
  owner.setEnabled(false);
  const load = loadAuthoredStudy(
    scene,
    [
      {
        id: "test",
        file: "test.glb",
        sha256: "0".repeat(64),
        triangles: 1,
        frame: "piece-local",
      },
    ],
    [],
    {},
    [0, 0],
    () => pending,
    { parent: owner },
  );
  owner.dispose();
  finish(Uint8Array.of(1, 2, 3));
  await expect(load).rejects.toThrow("load cancelled");
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  expect(scene.textures).toHaveLength(0);
  scene.dispose();
  engine.dispose();
});

it("pinned object emission preserves source strength without changing unrelated pooled uses", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const source = new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/ship-study/wayfarer-authored-r001/glb/props/bridge/prop.props_bridge.wall_light_cyan_v.glb",
        import.meta.url,
      ),
    ),
  );
  const manifest = JSON.parse(
    readFileSync(
      new URL(
        "../../../../assets/runtime/ship-study/wayfarer-authored-r001/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const palette = manifest.palette;
  const lamp = {
    id: "lamp",
    file: "",
    sha256: "9614d20e384a9a4d4d89bcee74f319a2418263d456853ae14917d87b1d43065b",
    triangles: 1080,
    frame: "piece-local" as const,
  };
  const pieces = [lamp];
  const candidate = await loadAuthoredStudy(
    scene,
    pieces,
    pieces.map((piece) => ({
      object: piece.id,
      piece: piece.id,
      role: "room-content",
      matrix: identity,
    })),
    palette,
    [0, 0],
    async () => source,
    {
      assetLighting: new Map([
        [
          lamp.sha256,
          {
            id: "reusable-fixture",
            sha256: lamp.sha256,
            emissions: {
              emit_a: {
                factor: [0.05000000074505806, 0.47999998927116394, 1],
                strength: 5,
              },
            },
            sockets: [],
          },
        ],
      ]),
    },
  );
  const cyan = candidate.meshes.filter(
    (mesh) => mesh.material?.name === "emit_a",
  );
  expect(cyan).toHaveLength(1);
  expect(
    cyan.map((mesh) => (mesh.material as PBRMaterial).emissiveIntensity).sort(),
  ).toEqual([5]);
  expect(cyan[0].material?.metadata.authoredAssetEmission.strength).toBe(5);
  expect(
    candidate.meshes.filter((mesh) => mesh.material?.name === "emit_b"),
  ).toHaveLength(1);
  expect(candidate.report.placedTriangles).toBe(1080);
  candidate.dispose();
  scene.dispose();
  engine.dispose();
});

it("accounts for clipped native placement ranges and disposes an entirely removed placement", async () => {
  const { clipAuthoredGeometry } = await import("./authored-template-geometry");
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const data = new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/ship-study/wayfarer-authored-r001/glb/floor/floor.grate.glb",
        import.meta.url,
      ),
    ),
  );
  const source = [
    {
      id: "floor.grate",
      file: "floor.grate.glb",
      sha256:
        "55d663ea86cef90fb3f155e3e8c436aa4ac7c4e467842066f6852c7834ee9317",
      triangles: 1404,
      frame: "piece-local" as const,
    },
  ];
  try {
    const candidate = await loadAuthoredStudy(
      scene,
      source,
      [
        {
          object: "half",
          piece: "floor.grate",
          role: "floor",
          matrix: identity,
        },
        {
          object: "removed",
          piece: "floor.grate",
          role: "floor",
          matrix: identity,
        },
      ],
      {
        deck_dark: { family: "plastic-deck" },
        secondary: { family: "plastic-dark" },
        trim: { family: "plastic-dark" },
      },
      [0, 0],
      async () => data,
      {
        transformGeometry: (row, geometry, transform) => ({
          geometry: clipAuthoredGeometry(
            geometry,
            transform,
            row.object === "half" ? [[1, 0, 0, 0.5]] : [[1, 0, 0, -10]],
          ),
          transform: Matrix.Identity(),
        }),
      },
    );
    expect(candidate.report.uniqueTriangles).toBe(1404);
    expect(candidate.report.placedTriangles).toBeGreaterThan(0);
    expect(candidate.report.placedTriangles).toBeLessThan(1404);
    expect(
      candidate.report.placementRanges
        .filter((r) => r.object === "removed")
        .every((r) => r.indexCount === 0),
    ).toBe(true);
    expect(
      candidate.report.placementRanges.reduce(
        (n, r) => n + r.indexCount / 3,
        0,
      ),
    ).toBe(candidate.report.placedTriangles);
    for (const mesh of candidate.meshes)
      expect(mesh.getTotalIndices()).toBeGreaterThan(0);
    candidate.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("keeps native access geometry and provenance while pooling Blender material copies", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const piece = {
    ...WAYFARER_ACCESS_PHYSICAL.pieces.find((p) => p.id === "native.flight")!,
    frame: "piece-local" as const,
  };
  const bytes = new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/wayfarer-access/r003/native.flight.glb",
        import.meta.url,
      ),
    ),
  );
  const source = readAuthoredGlb(bytes, piece.sha256);
  const candidate = await loadAuthoredStudy(
    scene,
    [piece],
    [
      {
        object: "native-flight",
        piece: piece.id,
        role: "structure",
        matrix: identity,
      },
    ],
    WAYFARER_ACCESS_PHYSICAL.palette,
    [0, 0],
    async () => bytes,
  );
  try {
    expect(candidate.report.placedTriangles).toBe(piece.triangles);
    const definitions = source.json.materials as { name: string }[];
    expect(definitions.length).toBeGreaterThan(100);
    expect(
      candidate.meshes.filter(
        (mesh) => !mesh.material!.needAlphaBlendingForMesh(mesh),
      ).length,
    ).toBeLessThan(30);
    const originalNames = new Set(definitions.map((d) => d.name));
    const ranges = candidate.meshes.flatMap(
      (mesh) => mesh.metadata.authoredStudy.placementRanges,
    );
    expect(new Set(ranges.map((range) => range.material))).toEqual(
      originalNames,
    );
    expect(ranges.reduce((n, range) => n + range.indexCount, 0)).toBe(
      piece.triangles * 3,
    );
    expect(
      ranges.every(
        (range) => range.object === "native-flight" && range.piece === piece.id,
      ),
    ).toBe(true);
    expect(
      candidate.meshes.every(
        (mesh) =>
          mesh.isVerticesDataPresent("normal") &&
          mesh.isVerticesDataPresent("uv"),
      ),
    ).toBe(true);
  } finally {
    candidate.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it("preserves independent theme policies for otherwise identical Blender aliases", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const piece = {
    ...WAYFARER_ACCESS_PHYSICAL.pieces.find((p) => p.id === "native.flight")!,
    frame: "piece-local" as const,
  };
  const bytes = new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/wayfarer-access/r003/native.flight.glb",
        import.meta.url,
      ),
    ),
  );
  const source = readAuthoredGlb(bytes, piece.sha256);
  const definitions = source.json.materials as {
    name: string;
    extras: { sr_family: string };
  }[];
  const names = definitions
    .filter((d) => /^primary\.\d{3,}$/.test(d.name))
    .slice(0, 2);
  expect(names).toHaveLength(2);
  const candidate = await loadAuthoredStudy(
    scene,
    [piece],
    [
      {
        object: "theme-policy",
        piece: piece.id,
        role: "structure",
        matrix: identity,
      },
    ],
    {
      ...WAYFARER_ACCESS_PHYSICAL.palette,
      [names[0].name]: {
        family: names[0].extras.sr_family,
        sourceSlotName: "primary",
      },
      [names[1].name]: {
        family: names[1].extras.sr_family,
        sourceSlotName: "accent",
      },
    },
    [0, 0],
    async () => bytes,
  );
  try {
    const first = candidate.meshes.find(
      (mesh) => mesh.material?.name === names[0].name,
    )!;
    const second = candidate.meshes.find(
      (mesh) => mesh.material?.name === names[1].name,
    )!;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first.material).not.toBe(second.material);
    (first.material as PBRMaterial).albedoColor.set(1, 0, 0);
    expect((second.material as PBRMaterial).albedoColor.r).not.toBe(1);
  } finally {
    candidate.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it("uses the same effective theme fallback policy for pooling and template edits", () => {
  expect(authoredThemeSlot("primary", {})).toBe("primary");
  expect(authoredThemeSlot("primary.001", {})).toBeUndefined();
  expect(authoredThemeSlot("emit_a@high", {})).toBe("emit_a");
  expect(
    authoredThemeSlot("trim.002", {
      "trim.002": { family: "plastic-dark", sourceSlotName: "accent" },
    }),
  ).toBe("accent");
});

describe("scene-owned public authored sources", () => {
  const piece = {
    id: "floor.grate",
    file: "floor.grate.glb",
    sha256: "55d663ea86cef90fb3f155e3e8c436aa4ac7c4e467842066f6852c7834ee9317",
    triangles: 1404,
    frame: "piece-local" as const,
  };
  const bytes = () =>
    new Uint8Array(
      readFileSync(
        new URL(
          "../../../../assets/runtime/ship-study/wayfarer-authored-r001/glb/floor/floor.grate.glb",
          import.meta.url,
        ),
      ),
    );
  const placement = (id: string, x = 0) => ({
    object: id,
    piece: piece.id,
    role: "floor",
    matrix: identity.map((row, i) =>
      row.map((v, j) => (i === 0 && j === 3 ? x : v)),
    ),
  });
  const palette = {
    deck_dark: { family: "plastic-dark" },
    secondary: { family: "plastic-dark" },
    trim: { family: "plastic-dark" },
  };
  it("retains only the finished paint batches across repeated visits", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const unrelated = new PBRMaterial("unrelated", scene);
    try {
      for (const id of ["first", "return"]) {
        const visit = await loadAuthoredStudy(
          scene,
          [piece],
          [placement(id)],
          palette,
          [0, 0],
          async () => bytes(),
          { reuseSources: true, paintKit: new Map() },
        );
        const used = new Set(visit.meshes.map((mesh) => mesh.material));
        expect(used.size).toBeLessThan(visit.report.materialPolicy.length);
        expect(scene.materials).toHaveLength(used.size + 1);
        for (const material of used)
          expect(scene.materials).toContain(material);
        visit.dispose();
        expect(scene.materials).toEqual([unrelated]);
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
  it("imports once, rebuilds new placements and keeps mutable materials and shared reflections independent", async () => {
    const { Texture } =
      await import("@babylonjs/core/Materials/Textures/texture");
    const { vi } = await import("vitest");
    const engine = new NullEngine(),
      scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const fetch = vi.fn(async () => bytes());
    const flush = vi.spyOn(scene, "markAllMaterialsAsDirty");
    const load = (id: string, x = 0) =>
      loadAuthoredStudy(
        scene,
        [piece],
        [placement(id, x)],
        palette,
        [0, 0],
        fetch,
        { reuseSources: true },
      );
    try {
      const a = await load("old-visit");
      const baseline = a.meshes.map((m) => [...m.getVerticesData("position")!]);
      const b = await load("new-visit", 3);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(
        b.report.placementRanges.every((row) => row.object === "new-visit"),
      ).toBe(true);
      expect(
        b.meshes.map((m) => [...m.getVerticesData("position")!]),
      ).not.toEqual(baseline);
      const ma = a.meshes[0].material as PBRMaterial,
        mb = b.meshes[0].material as PBRMaterial;
      expect(ma).not.toBe(mb);
      // Targeted texture changes are allowed. No scene-wide flush.
      expect(flush.mock.calls.filter(([, filter]) => !filter)).toHaveLength(0);
      expect(ma.blockDirtyMechanism || mb.blockDirtyMechanism).toBe(false);
      const original = mb.albedoColor.clone();
      ma.albedoColor.set(1, 0, 0);
      ma.directIntensity = 0.01;
      expect(mb.albedoColor).toEqual(original);
      expect(mb.directIntensity).not.toBe(0.01);
      const studio = new Texture(null, scene);
      const disposeStudio = vi.spyOn(studio, "dispose");
      ma.reflectionTexture = mb.reflectionTexture = studio;
      a.dispose();
      a.dispose();
      expect(disposeStudio).not.toHaveBeenCalled();
      expect(b.meshes.every((m) => !m.isDisposed())).toBe(true);
      const c = await load("third-visit");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(c.meshes.map((m) => [...m.getVerticesData("position")!])).toEqual(
        baseline,
      );
      expect((c.meshes[0].material as PBRMaterial).albedoColor).toEqual(
        original,
      );
      c.dispose();
      b.dispose();
      expect(disposeStudio).not.toHaveBeenCalled();
      scene.dispose();
      expect(disposeStudio).toHaveBeenCalledTimes(1);
      expect(scene.meshes).toHaveLength(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
  it("a revoked private consumer cannot cancel or retain private data in a shared public import", async () => {
    const { vi } = await import("vitest");
    const engine = new NullEngine(),
      scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    let finish!: (bytes: Uint8Array) => void;
    const fetch = vi.fn(
      () => new Promise<Uint8Array>((resolve) => (finish = resolve)),
    );
    const owner = new TransformNode("revoked-owner", scene);
    const load = loadAuthoredStudy(
      scene,
      [piece],
      [placement("revoked-private")],
      palette,
      [0, 0],
      fetch,
      { reuseSources: true, parent: owner },
    );
    owner.dispose();
    finish(bytes());
    try {
      await expect(load).rejects.toThrow("load cancelled");
      expect(scene.meshes).toHaveLength(0);
      const fresh = await loadAuthoredStudy(
        scene,
        [piece],
        [placement("fresh-private")],
        palette,
        [0, 0],
        fetch,
        { reuseSources: true },
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(
        fresh.report.placementRanges.every(
          (row) => row.object === "fresh-private",
        ),
      ).toBe(true);
      fresh.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
  it("evicts a failed source so a verified retry can recover", async () => {
    const { vi } = await import("vitest");
    const engine = new NullEngine(),
      scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Uint8Array.of(1))
      .mockResolvedValueOnce(bytes());
    const load = () =>
      loadAuthoredStudy(
        scene,
        [piece],
        [placement("current")],
        palette,
        [0, 0],
        fetch,
        { reuseSources: true },
      );
    try {
      await expect(load()).rejects.toThrow("hash mismatch");
      const good = await load();
      expect(fetch).toHaveBeenCalledTimes(2);
      good.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

it("batches inset lenses only on one illuminated straight hull edge at a time", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  configureShipGlass(scene);
  const bytes = new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/ship-study/template-authored-r001/hull.straight.c.glb",
        import.meta.url,
      ),
    ),
  );
  const objects = [
    "hull:edge1:0:0:flight",
    "hull:edge1:1:0:flight",
    "hull:edge1:2:0:flight",
    "hull:edge2:0:0:flight",
    "hull:edge1:0:0:loop1:flight",
  ];
  try {
    const candidate = await loadAuthoredStudy(
      scene,
      [
        {
          id: "hull.straight.c",
          file: "hull.straight.c.glb",
          frame: "piece-local",
          sha256:
            "5b2facadb4bbba237472ca61c624c92a19b559841a0d31cdd716b2a7fc8a169f",
          triangles: 6918,
        },
      ],
      objects.map((object, i) => ({
        object,
        piece: "hull.straight.c",
        role: "hull",
        matrix: identity.map((row, k) =>
          row.map((v, j) => (k === 0 && j === 3 ? i : v)),
        ),
      })),
      {
        secondary: { family: "plastic-dark" },
        dark: { family: "plastic-dark" },
        trim: { family: "plastic-dark" },
        primary: { family: "plastic-light" },
        glass_dark: { family: "glass" },
        emit_a: { family: "emissive" },
        emit_b: { family: "emissive" },
        "scr_blue@mid": { family: "emissive" },
      },
      [0, 0],
      async () => bytes,
      {
        reuseSources: true,
        paintKit: new Map(),
        batchRegions: new Map([[objects[2], "other"]]),
      },
    );
    const panes = candidate.meshes.filter(
      (m) => m.material?.name === "glass_dark",
    );
    expect(panes.map((m) => m.getTotalIndices())).toEqual([72, 36, 36, 36]);
    expect(panes[0].metadata.authoredStudy.placementRanges).toMatchObject([
      { object: objects[0], indexStart: 0, indexCount: 36 },
      { object: objects[1], indexStart: 36, indexCount: 36 },
    ]);
    candidate.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("groups sofa paints per light region without moving a pick range or dimming the lamp", async () => {
  const { fleetAsset } = await import("./fleet-test-assets");
  const { fixtureModel, fleetUrl } = await import("./fleet-components");
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  try {
    const pin = fixtureModel("prop.props_lounge.sofa_l")!;
    const bytes = new Uint8Array(
      await fleetAsset(fleetUrl(pin.sha256)).arrayBuffer(),
    );
    const seats = ["left", "right", "other"];
    const load = (mergeFurniture: boolean) =>
      loadAuthoredStudy(
        scene,
        [{ ...pin, file: "", frame: "piece-local" }],
        seats.map((object, i) => ({
          object,
          piece: pin.id,
          role: "room-content",
          matrix: identity.map((r, k) =>
            r.map((v, j) => (k === 0 && j === 3 ? i * 5 : v)),
          ),
        })),
        {},
        [0, 0],
        async () => bytes,
        {
          reuseSources: true,
          mergeFurniture,
          batchRegions: new Map(
            seats.map((s) => [s, s === "other" ? "rest" : "lounge"]),
          ),
        },
      );
    const before = await load(false),
      after = await load(true);
    expect(before.meshes.length).toBe(30);
    expect(after.meshes.length).toBe(16);
    expect(after.report.placedTriangles).toBe(before.report.placedTriangles);
    const witness = (study: typeof before) =>
      study.meshes
        .flatMap((mesh) => {
          expect(mesh.isVerticesDataPresent("color")).toBe(false);
          const pos = mesh.getVerticesData("position")!,
            indices = mesh.getIndices()!;
          const material = mesh.material as PBRMaterial;
          return (
            mesh.metadata.authoredStudy
              .placementRanges as import("./wayfarer-authored-study").AuthoredRange[]
          ).map((r) => {
            const points = Array.from(
              indices.slice(r.indexStart, r.indexStart + r.indexCount),
              (i) => Array.from(pos.slice(i * 3, i * 3 + 3)),
            );
            return JSON.stringify([
              mesh.metadata.authoredStudy.receiverRegion,
              r.object,
              r.material,
              points,
              material.albedoColor.asArray(),
              material.roughness,
              material.metallic,
              material.emissiveColor.asArray(),
            ]);
          });
        })
        .sort();
    expect(witness(after)).toEqual(witness(before));
    before.dispose();
    after.dispose();
  } finally {
    engine.dispose();
  }
});
