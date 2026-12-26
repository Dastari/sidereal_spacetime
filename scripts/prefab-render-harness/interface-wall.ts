/** Hangs a glass with a page of the interface in a scene of a review page, such as
 * `station-people.html`: only for pictures. The game hangs them from
 * packages/render/src/world-screens. */
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Scene } from "@babylonjs/core/scene";
import {
  screenPixels,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import { createScreenPage } from "../../packages/canvas-ui/src/screens";
import {
  SAMPLE_SIZES,
  sampleIdle,
  sampleScreen,
  sampleView,
} from "../../packages/canvas-ui/src/screens/samples";

export function hang(
  scene: Scene,
  p: {
    size: string;
    page: string;
    theme: WorldScreen["theme"];
    viewer?: WorldScreen["viewer"];
    /** Scene coordinates of the middle, and the turn about the vertical. */
    at: [number, number, number];
    turnY?: number;
    lean?: number;
  },
) {
  const size = SAMPLE_SIZES.find((s) => s.id === p.size)!,
    screen = sampleScreen(size, p.theme, p.page, p.viewer),
    pixels = screenPixels(screen);
  const frame = CreateBox(
      "interface wall frame",
      { width: size.widthM + 0.1, height: size.heightM + 0.1, depth: 0.08 },
      scene,
    ),
    dark = new StandardMaterial("interface wall frame", scene);
  dark.diffuseColor = Color3.FromHexString("#23272f");
  dark.specularColor = Color3.Black();
  frame.material = dark;
  frame.position.set(...p.at);
  frame.rotation.set(p.lean ?? 0, p.turnY ?? 0, 0);
  const plane = CreatePlane(
    "interface wall glass",
    { width: size.widthM, height: size.heightM },
    scene,
  );
  plane.parent = frame;
  plane.position.z = -0.045;
  const texture = new DynamicTexture("interface wall", pixels, scene, true),
    lit = new StandardMaterial("interface wall glass", scene);
  texture.anisotropicFilteringLevel = 8;
  lit.disableLighting = true;
  lit.emissiveTexture = texture;
  lit.emissiveColor = Color3.Black();
  lit.specularColor = Color3.Black();
  lit.fogEnabled = false;
  plane.material = lit;
  for (const mesh of [frame, plane]) mesh.alwaysSelectAsActiveMesh = true;
  const host = createScreenPage({
    view: () => sampleView(p.page, { invalidate: () => host.ui?.invalidate() }),
    idle: () => sampleIdle(p.page),
    reducedMotion: () => true,
  });
  const g = texture.getContext() as unknown as CanvasRenderingContext2D;
  return {
    host,
    paint(viewer = screen.viewer) {
      screen.viewer = viewer;
      host.ui?.invalidate();
      host.paint(g, pixels, screen, 0);
      texture.update();
    },
    dispose() {
      host.dispose?.();
      frame.dispose(false, true);
      texture.dispose();
    },
  };
}
