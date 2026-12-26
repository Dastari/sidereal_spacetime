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
  /** Metres, where it is not one of the sizes. */
  glass?: [widthM: number, heightM: number];
}
export function hang(scene: Scene, floorM: number, screens: readonly Hung[]) {
  let used: string | undefined,
    /** Used from where the player stands. */
    live: string | undefined;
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
      h.id === used || h.id === live ? "own" : (h.viewer ?? "nobody"),
    ),
    ...{ id: h.id, at: h.at, facingDeg: h.facingDeg },
    ...{ leanDeg: h.leanDeg ?? 0, mount: h.mount },
    ...(h.glass && { widthM: h.glass[0], heightM: h.glass[1] }),
    ...(h.id === live &&
      h.id !== used && { highPx: glass.high(h.id) * innerHeight }),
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
    live: (id?: string) => (live = id),
    /** The player's pointer, in pixels of the picture: what the page makes of it. */
    pointer(id: string, kind: "move" | "down" | "up", x: number, y: number) {
      const at = glass.point(x / innerWidth, y / innerHeight, id),
        host = hosts.get(id);
      if (at) host?.input?.({ kind, x: at.x, y: at.y, button: 0 });
      return { ...at, cursor: host?.cursor() };
    },
    /** Where the picture shows a control of the page. */
    seen(id: string, control: string) {
      const ui = hosts.get(id)!.ui!,
        hit = [...ui.hits].reverse().find((h) => h.id === control);
      if (!hit) return undefined;
      const X = (hit.rect.x + hit.rect.w / 2) * ui.scale,
        Y = (hit.rect.y + hit.rect.h / 2) * ui.scale;
      let best = { x: 0, y: 0, off: Infinity };
      for (
        let step = 16, span = Infinity;
        step >= 1;
        span = step * 2, step /= 4
      ) {
        const { x, y, off } = best,
          [x0, y0] = off < Infinity ? [x - span, y - span] : [0, 0],
          [x1, y1] =
            off < Infinity ? [x + span, y + span] : [innerWidth, innerHeight];
        for (let py = y0; py <= y1; py += step)
          for (let px = x0; px <= x1; px += step) {
            const p = glass.point(px / innerWidth, py / innerHeight, id),
              away = p ? Math.hypot(p.x - X, p.y - Y) : Infinity;
            if (away < best.off) best = { x: px, y: py, off: away };
          }
      }
      return best;
    },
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
