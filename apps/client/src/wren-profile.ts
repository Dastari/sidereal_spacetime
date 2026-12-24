import { createWorld } from "@sidereal/render";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { mountCanvasOverlay } from "@sidereal/canvas-ui/canvas-overlay";
import { createWrenProfileHud } from "@sidereal/canvas-ui/training";

/** A repeatable on-deck sample of the world renderer. No account or network session. */
export function startPractice(parent: HTMLElement) {
  document.title = "Teal performance test · Sidereal";
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;display:block";
  parent.appendChild(canvas);
  const hud = mountCanvasOverlay("Teal performance test");
  const load = new AbortController();
  let world: Awaited<ReturnType<typeof createWorld>> | undefined;
  const ui = createWrenProfileHud(
    hud.canvas,
    () => world,
    () => location.assign(location.pathname),
    () => location.reload(),
  );
  async function start() {
    const doc = prefabConstructionDocument(
      prefabById("fed.s.wren-plan")!,
      defaultPrefabComponentCatalog(),
    );
    const view = await createWorld(canvas, () => {}, {
      signal: load.signal,
      construction: {
        instanceId: doc.layout.id,
        deckId: "deck-0",
        documentJson: JSON.stringify(doc),
      },
      onLoadStage: (stage) => ui.status("Loading " + stage + "…"),
      blocksCameraInput: () => true,
      blocksObjectSelection: () => true,
      onFrameCamera(camera) {
        camera.target.set(0, 1.2, 0);
        camera.alpha = 2.02;
        camera.beta = 0.955;
        camera.radius = 29;
      },
    });
    if (load.signal.aborted) {
      view.dispose();
      return;
    }
    world = view;
    world.update({
      x: 0,
      y: 0,
      heading: 0,
      localX: 0.6,
      localY: 3.05,
      crewAppearance: {
        bodyType: "male",
        hairStyle: "hair.spiky",
        weapon: "none",
        backpack: true,
        equippedComponents: {
          chest: "wardrobe-t2-chest",
          shoulders: "wardrobe-t2-shoulders",
          gloves: "wardrobe-t2-gloves",
          belt: "wardrobe-t2-belt",
          legs: "wardrobe-t2-legs",
          boots: "wardrobe-t2-boots",
          back: "wardrobe-t2-back",
        },
      },
      interior: true,
      inspect: false,
      grid: false,
    });
    ui.ready();
  }
  void start().catch(() => {
    if (!load.signal.aborted) ui.failed();
  });
  return {
    dispose() {
      load.abort();
      ui.dispose();
      world?.dispose();
      hud.dispose();
      canvas.remove();
    },
  };
}
