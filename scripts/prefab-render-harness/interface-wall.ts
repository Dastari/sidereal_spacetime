/** Hangs screens with a page of the interface in the scene of a review page such as
 * `station-people.html`, with sample data: for pictures and films. */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { WorldScreen } from "@sidereal/content/world-screens";
import {
  createScreenPage,
  createSheetView,
  type ScreenPageHost,
} from "../../packages/canvas-ui/src/screens";
import {
  SAMPLE_SIZES,
  sampleScreen,
  sampleSource,
} from "../../packages/canvas-ui/src/screens/samples";
import {
  attachPageScreens,
  type PageScreen,
} from "../../packages/render/src/world-screens/page-screens";

export interface Hung {
  id: string;
  size: string;
  page: string;
  theme: WorldScreen["theme"];
  mount: PageScreen["mount"];
  at: [number, number, number];
  facingDeg: number;
  leanDeg?: number;
  viewer?: WorldScreen["viewer"];
}
export function hang(scene: Scene, floorM: number, screens: readonly Hung[]) {
  let used: string | undefined;
  const hosts = new Map<string, ScreenPageHost>(),
    glass = attachPageScreens(scene, new TransformNode("interface", scene), {
      elevationM: () => floorM,
      drawing({ id }) {
        const { page } = screens.find((s) => s.id === id)!,
          source = sampleSource(page, () => host.ui?.invalidate()),
          host = createScreenPage({
            view: () => createSheetView(source, () => (used = undefined)),
            room: () => source.room(),
          });
        hosts.set(id, host);
        return host;
      },
    });
  const own = (h: Hung): PageScreen => ({
    ...sampleScreen(
      SAMPLE_SIZES.find((s) => s.id === h.size)!,
      h.theme,
      h.page,
      h.id === used ? "own" : (h.viewer ?? "nobody"),
    ),
    ...{ id: h.id, at: h.at, facingDeg: h.facingDeg },
    ...{ leanDeg: h.leanDeg ?? 0, mount: h.mount },
  });
  const camera = () => scene.activeCamera as ArcRotateCamera;
  let last = 0;
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now(),
      dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    const clearM = glass.aim(camera(), dt);
    if (clearM) camera().minZ = Math.max(0.1, clearM);
    camera().getViewMatrix(true);
    glass.frame({
      ...{ list: screens.map(own), used, camera: camera() },
      ...{ nowMs: now, inView: () => true },
    });
  });
  return {
    glass,
    use: (id?: string) => (used = id),
    hits: (id: string) => hosts.get(id)?.ui?.hits.map((h) => h.id),
    /** The pointer goes to a control of the page: its place in pixels. */
    find(id: string, control: string) {
      const ui = hosts.get(id)!.ui!,
        { rect } = [...ui.hits].reverse().find((h) => h.id === control)!;
      return {
        x: (rect.x + rect.w / 2) * ui.scale,
        y: (rect.y + rect.h / 2) * ui.scale,
      };
    },
    input: (
      id: string,
      kind: "move" | "down" | "up",
      at: { x: number; y: number },
    ) => hosts.get(id)!.input!({ kind, ...at, button: 0 }),
  };
}
