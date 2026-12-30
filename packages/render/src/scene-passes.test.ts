import { expect, test } from "vitest";
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from "node:fs";
import { join } from "node:path";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import { configureShipGlass, prepareShipGlass } from "./prefab-ship/ship-glass";

/**
 * Everything that makes the game draw a second picture, or a part of one twice (#766).
 *
 * The clear ice of a planet and one window of the Wayfarer once asked for a second drawing of the whole scene
 * in every picture, and nobody noticed. So each such place stands here, with what it draws and when. A new one
 * fails this test: give it a list of its own (`renderList`, `addIncludedOnlyMesh`, `addShadowCaster`) with only
 * what it needs, let it rest while nothing changed, and add it here.
 */
const PASSES: Readonly<Record<string, string>> = {
  // In the game, sheets: one picture is worked over, the scene is not drawn again.
  "antialiasing-pipeline.ts TAARenderingPipeline":
    "Sheets. The distances it needs are written by the same drawing. Only with temporal smoothing.",
  "contact-shading.ts SSAO2RenderingPipeline":
    "Sheets. The distances it needs are written by the same drawing. Only on ultra.",
  "environment/fog-flow.ts RenderTargetTexture":
    "Sheets. While fog or plasma is around the ship.",
  "environment/baked-sky.ts RenderTargetTexture":
    "The sky alone, on one ball, when its colours change.",
  // In the game, a part of the scene.
  "construction-instance.ts ShadowGenerator":
    "People in the room and the parts of a Wayfarer. Inside a ship or a station, in every picture in which somebody moves.",
  "environment/planet-shadows.ts ShadowGenerator":
    "The nearest planet on itself. Drawn again when it or the sun turned.",
  "environment/planet-shadow-preparation.ts ShadowGenerator":
    "Nothing: it only gets the shaders of a planet ready, once.",
  "environment/reviewed-native/planet-ice-copy.ts RenderTargetTexture":
    "Planets and the sky behind clear ice. While icy ground is in view, every thirtieth picture at rest.",
  "environment/index.ts GlowLayer":
    "Glowing ground of a near planet, and that planet in black.",
  "index.ts GlowLayer":
    "Small lamps inside, and what stands before them in black.",
  "prefab-ship-presentation.ts ShipGlowLayer":
    "Lamps of the own ship, and its hull in black. Every second or third picture.",
  "object-outline.ts RenderTargetTexture":
    "The thing under the pointer and what stands before it. Only while something is outlined.",
  "selection-silhouette.ts RenderTargetTexture":
    "All objects of the ship, to find the edge of one. Only while an object is selected.",
  "sensor-ping/index.ts RenderTargetTexture":
    "What answers a ping. Only while the ping runs.",
  "target-view.ts RenderTargetTexture":
    "The chosen target alone, once (a station) to thirty times (a ship) a second. Only while its window is open.",
  "world-screens/feeds.ts RenderTargetTexture":
    "The room of a security camera, two to four times a second. Only while a screen with it is in view.",
  // A small scene of their own: the game's world is not in it.
  "character-stage.ts GlowLayer": "The figure when a character is chosen.",
  "character-stage.ts MirrorTexture": "The figure when a character is chosen.",
  "character-stage.ts RenderTargetTexture": "Portraits of the crew list.",
  "character-stage.ts ShadowGenerator":
    "The figure when a character is chosen.",
  "holographic-disc.ts GlowLayer": "The figure in a window.",
  "holographic-disc.ts MirrorTexture": "The figure in a window.",
  // Not in the game.
  "atlas.ts GlowLayer": "Dashboard.",
  "conveyor/stage.ts ShadowGenerator": "Review page.",
  "environment/reviewed-native-preview.ts GlowLayer": "Dashboard.",
  "prefab-ship/orbital-lighting.ts DefaultRenderingPipeline": "Dashboard.",
};
/** Switches of a paint or of the scene that draw something twice or start such a pass. */
const SWITCHES: Readonly<Record<string, string>> = {
  "build-hologram.ts needDepthPrePass":
    "The hologram twice, so that it does not show its own inside.",
  "station-factory/plan.ts needDepthPrePass":
    "The light of a planned machine twice.",
  "environment/reviewed-native/planet_reference_transmission.ts refractionTexture":
    "The ice of a planet reads its own small picture.",
};

const SRC = join(__dirname),
  KINDS =
    /\bnew ((?:RenderTarget|Mirror|Refraction)Texture|MultiRenderTarget|ReflectionProbe|DepthRenderer|(?:Cascaded)?ShadowGenerator|(?:Glow|ShipGlow|ThinGlow|Highlight|SelectionOutline|ThinSelectionOutline)Layer|UtilityLayerRenderer|TransmissionHelper|FrameGraph|ProceduralTexture|\w+RenderingPipeline|VolumetricLightScatteringPostProcess)\b/g,
  MATERIAL =
    /\b(isRefractionEnabled|isScatteringEnabled|needDepthPrePass|separateCullingPass|useOrderIndependentTransparency)\s*=\s*true\b|\b(refractionTexture)\s*=(?!\s*null\b|=)|\.(enableDepthRenderer|enableGeometryBufferRenderer|enablePrePassRenderer|enableFluidRenderer)\(/g;

/** The code without comments, with its tests left out. */
const sources = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (it) =>
        it.isFile() &&
        /\.tsx?$/.test(it.name) &&
        !/\.(test|d)\.tsx?$/.test(it.name),
    )
    .map((it) => join(it.parentPath, it.name))
    .map((path) => ({
      name: path.slice(dir.length + 1),
      code: readFileSync(path, "utf8").replace(
        /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,
        "",
      ),
    }));
const found = (dir: string, pattern: RegExp) => [
  ...new Set(
    sources(dir).flatMap(({ name, code }) =>
      [...code.matchAll(pattern)].map(
        (m) => `${name} ${m.slice(1).find(Boolean)}`,
      ),
    ),
  ),
];

test("each second drawing of the scene, or of a part of it, is known", () => {
  expect(found(SRC, KINDS).sort()).toEqual(Object.keys(PASSES).sort());
  expect(found(SRC, MATERIAL).sort()).toEqual(Object.keys(SWITCHES).sort());
});

test("every auxiliary RenderTargetTexture and MirrorTexture opts out of PrePassRenderer (#3264)", () => {
  const rttCtor = /\bnew (?:RenderTarget|Mirror)Texture\b/g;
  const unguarded: string[] = [];
  for (const { name, code } of sources(SRC)) {
    for (const match of code.matchAll(rttCtor)) {
      const before = code.slice(Math.max(0, match.index - 40), match.index);
      if (!before.includes("disablePrePassOnTarget(")) {
        unguarded.push(`${name}: ${match[0]}`);
      }
    }
  }
  expect(unguarded).toEqual([]);
});

test.each(["canvas-ui/src", "../apps/client/src"])(
  "%s leaves every drawing to the renderer",
  (dir) => {
    const at = join(SRC, "../..", dir);
    expect([...found(at, KINDS), ...found(at, MATERIAL)]).toEqual([]);
  },
);

interface GlassPaint {
  name?: string;
  alphaMode?: string;
  pbrMetallicRoughness?: { baseColorFactor?: number[] };
  extensions?: Record<string, { transmissionTexture?: unknown }>;
}
/** Whether the game shows the scene through this paint without a copy of it. */
function isThinPane(paint: GlassPaint) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    configureShipGlass(scene);
    const glass = new PBRMaterial(paint.name ?? "", scene);
    glass.alpha = paint.pbrMetallicRoughness?.baseColorFactor?.[3] ?? 1;
    if (paint.alphaMode === "BLEND")
      glass.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    glass.subSurface.isRefractionEnabled = true;
    glass.subSurface.minimumThickness = 0;
    glass.subSurface.maximumThickness = paint.extensions?.KHR_materials_volume
      ? 1
      : 0;
    if (paint.extensions?.KHR_materials_transmission?.transmissionTexture)
      glass.subSurface.refractionIntensityTexture = new Texture(null, scene);
    prepareShipGlass(glass);
    return !glass.subSurface.isRefractionEnabled;
  } finally {
    engine.dispose();
  }
}

/** Glass that bends the light asks the loader for a copy of the whole scene in every picture. `ship-glass.ts`
 * lets the thin panes of a ship show the scene itself. */
const ASKS =
  /^KHR_materials_(transmission|volume|diffuse_transmission|dispersion|subsurface)$/;
/** Only the pictures of items are made from these. */
const NOT_LOADED = /^crew\/components\//;

test("no published model but the thin panes of a ship asks for a copy of the whole scene", () => {
  const root = join(SRC, "../../../assets/runtime"),
    [, listed] = readFileSync(
      join(SRC, "../../../scripts/prepare_app.py"),
      "utf8",
    ).match(/^PUBLISHED_RUNTIME = \(\n([\s\S]*?)^\)/m)!,
    published = [...listed!.matchAll(/^\s+"([^"]+)"/gm)].map((m) => m[1]!),
    isPublished = (name: string) =>
      published.some((path) => name === path || name.startsWith(path + "/"));
  expect(published.length).toBeGreaterThan(50);
  let read = 0;
  const asking: string[] = [];
  for (const it of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(it.parentPath, it.name),
      name = path.slice(root.length + 1);
    if (!/\.glb$/.test(name) || !isPublished(name) || NOT_LOADED.test(name))
      continue;
    const file = openSync(path, "r");
    try {
      const head = Buffer.alloc(20);
      readSync(file, head, 0, 20, 0);
      // A file that git left as a pointer.
      if (head.toString("latin1", 0, 4) !== "glTF") continue;
      const text = Buffer.alloc(head.readUInt32LE(12));
      readSync(file, text, 0, text.length, 20);
      read++;
      if (!text.includes("KHR_materials_")) continue;
      const { materials = [] } = JSON.parse(text.toString()) as {
        materials?: GlassPaint[];
      };
      for (const paint of materials)
        if (
          Object.keys(paint.extensions ?? {}).some((key) => ASKS.test(key)) &&
          !isThinPane(paint)
        )
          asking.push(`${name}: ${paint.name}`);
    } finally {
      closeSync(file);
    }
  }
  expect(read).toBeGreaterThan(1000);
  expect(asking).toEqual([]);
});
