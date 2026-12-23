import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { CONSTRUCTION_INSET_VISUAL_PIN } from "@sidereal/content/construction-inset-visuals";
import { emptyLayout, stampTile } from "@sidereal/content/ship-layout";
import { compileLayout } from "@sidereal/sim/layout-compiler";
import { bindConstructionLayout } from "@sidereal/sim/construction-layout";
import { loadConstructionInstance } from "./construction-instance";
import { INSET_VISUAL_PARTS } from "./inset-visual-registry";

// The pieces are not in every checkout: a piece is its own address here, with the checksum of its pin.
vi.mock("./asset-digest", async (original) => ({
  ...(await original<typeof import("./asset-digest")>()),
  assetSha256: async (bytes: Uint8Array) => {
    const url = new TextDecoder().decode(bytes);
    return INSET_VISUAL_PARTS.find((part) => part.url === url)?.sha256;
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** One 4 m room with the inset boundary kit. */
function insetRoom() {
  const layout = emptyLayout("inset", "main");
  layout.decks[0].ceiling = 102;
  layout.tiles = [0, 64].flatMap((x) =>
    [0, 64].map((y) => {
      const tile = stampTile(`tile-${x}-${y}`, "main", "rectangle", [0, 0]);
      tile.vertices = [
        [x, y],
        [x + 64, y],
        [x + 64, y + 64],
        [x, y + 64],
      ];
      return tile;
    }),
  );
  layout.structure = {
    schema: "sidereal.layout-structure.v2",
    wallConvention: "inset250-v1",
    grid: 16,
    hull: {
      id: "test",
      name: "test",
      revision: "1",
      width: 128,
      length: 128,
      height: 112,
      origin: [0, 0, 0],
    },
    tileStyles: {},
    wallFaces: {},
    armor: [],
    navigationReservations: [],
    deckProfiles: [
      {
        deckId: "main",
        floorThickness: 6,
        clearHeight: 96,
        roofThickness: 4,
        serviceVoid: 6,
        pitch: 112,
      },
    ],
    boundaryTreatments: [],
  };
  const wall = compileLayout(layout).walls.find(
    (w) => w.source === "perimeter",
  )!;
  layout.structure.boundaryTreatments.push({
    id: "exterior",
    deckId: "main",
    source: "perimeter",
    sourceAnchorId: wall.anchorId,
    a: wall.a,
    b: wall.b,
    treatment: "auto",
  });
  const { document } = bindConstructionLayout(layout);
  document.boundaryKit = { ...CONSTRUCTION_INSET_VISUAL_PIN };
  return document;
}

it("loads the walls and roof of an inset layout when one appears, and hides the roof inside", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () => ({ entries: [] }),
      arrayBuffer: async () => new TextEncoder().encode(url).buffer,
    })),
  );
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    async () => {
      const container = new AssetContainer(scene),
        box = CreateBox("native", {}, scene);
      box.material = new PBRMaterial("native", scene);
      container.meshes.push(box);
      container.materials.push(box.material);
      container.removeAllFromScene();
      return container;
    },
  );
  try {
    const loaded = await loadConstructionInstance(
      scene,
      new TransformNode("ship", scene),
      {
        instanceId: "inset",
        deckId: "main",
        documentJson: JSON.stringify(insetRoom()),
      },
    );
    const of = (role: string) =>
      loaded.placements.filter((p) => p.node.metadata?.role === role);
    expect(of("wall").length).toBeGreaterThan(0);
    expect(of("roof").length).toBeGreaterThan(0);
    const camera = new Vector3(0, 20, 20);
    loaded.setView(camera, true);
    expect(of("roof").some((p) => p.node.isEnabled())).toBe(false);
    loaded.setView(camera, false);
    expect(of("roof").every((p) => p.node.isEnabled())).toBe(true);
    loaded.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
