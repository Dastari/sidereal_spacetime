/**
 * Lamps on helmets and guns aboard a ship without power, in the game's own renderer. No server and no
 * sign-in; time stands still for a picture. For asset-sheet-capture.mjs:
 *   window.__lamps.show({ at, angle, hand, lamps, power, zoom, cam, mates })
 */
import type { SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { BodyLampKind } from "@sidereal/content/body-lamps";

const q = new URLSearchParams(location.search);
let clock = 1000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  for (const run of waiting.splice(0)) run(clock);
}

interface Body {
  at: [x: number, y: number];
  /** Where they look and aim: 0 ahead in the ship, clockwise. */
  angle?: number;
  /** An item of the inventory, with a look after `~` for a gun. */
  hand?: string;
  lamps?: BodyLampKind[];
}
interface Take extends Body {
  /** `out` is a ship without power. */
  power?: "normal" | "out";
  zoom?: number;
  /** Look at a place from an angle: turn, tilt and distance. */
  cam?: { at: [number, number]; up?: number; view: [number, number, number] };
  mates?: Body[];
  settleMs?: number;
}

async function main() {
  const { createWorld } = await import("@sidereal/render");
  const { characterEquipmentFromInventory, INVENTORY_DEFINITIONS } =
    await import("@sidereal/content/inventory");
  const { prefabConstructionDocument } =
    await import("@sidereal/sim/prefab-construction");
  const { prefabById } = await import("@sidereal/content/prefabs");
  const { defaultPrefabComponentCatalog } =
    await import("@sidereal/content/ship-prefab-catalog");
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  canvas.width = Number(q.get("w") ?? 960);
  canvas.height = Number(q.get("h") ?? 540);
  canvas.style.cssText = `width:${canvas.width}px;height:${canvas.height}px;display:block`;
  const built = prefabConstructionDocument(
    prefabById(q.get("ship") ?? "fed.m.wayfarer-plan")!,
    defaultPrefabComponentCatalog(),
  )!;
  let scene: Scene | undefined,
    zooming = false,
    zoomed = 1,
    cam: Take["cam"],
    failed = "";
  const pump = setInterval(() => tick(16), 4);
  const world = await createWorld(canvas, () => {}, {
    construction: {
      instanceId: built.layout.id,
      documentJson: JSON.stringify(built),
      deckId: "deck-0",
    },
    blocksCameraInput: () => !zooming,
    onLoadError: (m) => (failed = m),
    onScene: (s) => (scene = s),
  });
  clearInterval(pump);
  if (failed) throw Error(failed);
  scene!.onBeforeRenderObservable.add(() => {
    const camera = scene!.activeCamera as ArcRotateCamera | null;
    if (!cam || !camera || !("alpha" in camera)) return;
    [camera.alpha, camera.beta, camera.radius] = cam.view;
    camera.target.set(cam.at[0], cam.up ?? 1, -cam.at[1]);
  });
  const worn = characterEquipmentFromInventory(
    ["helmet", "chest", "legs", "boots", "gloves", "belt"].map((part) => ({
      definitionId: `crew-marine-${part}`,
      equipmentSlot: INVENTORY_DEFINITIONS.find(
        (d) => d.id === `crew-marine-${part}`,
      )?.equipSlot,
    })) as never,
  );
  const held = (hand = "") =>
    INVENTORY_DEFINITIONS.find((d) => d.id === hand.split("~")[0]);
  const dressed = ({ lamps = [], hand }: Body) => ({
    crewAppearance: {
      bodyType: "male",
      weapon: held(hand)?.pose ?? "none",
      equippedComponents: worn,
      ...(lamps.length && { lamps }),
    } as never,
    heldItem: hand ?? null,
  });
  function zoomTo(part: number) {
    zooming = true;
    for (let left = Math.log(part / zoomed) * 1000; Math.abs(left) > 1;) {
      const deltaY = Math.max(-300, Math.min(300, left));
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY }));
      left -= deltaY;
    }
    zoomed = part;
    zooming = false;
  }
  const stateOf = (t: Take): SceneState => ({
    ...{ heading: 0, x: 0, y: 0, localX: t.at[0], localY: t.at[1] },
    ...{ interior: true, inspect: false, grid: false },
    ...{ sprinting: false, seated: false, selfCharacterId: "self" },
    ...dressed(t),
    combat: {
      drawn: !!t.hand,
      active: !!t.hand,
      angle: t.angle ?? 0,
      range: 30,
    } as SceneState["combat"],
    constructionDeckId: "deck-0",
    shipSystems: {
      shipId: "review",
      revision: 1n,
      lights: t.power ?? "normal",
    },
    crewmates: (t.mates ?? []).map((m, i) => {
      const { crewAppearance, heldItem } = dressed(m);
      return {
        ...{ id: `mate-${i}`, name: "", localX: m.at[0], localY: m.at[1] },
        ...{ elevation: 0, connected: true, sprinting: false, seated: false },
        ...{ dead: false, aimActive: !!m.hand, aimAngle: m.angle ?? 0 },
        ...{ shotSequence: 0n, appearance: crewAppearance, heldItem },
      };
    }) as never,
  });
  const lamps = {
    world,
    scene: () => scene!,
    async show(t: Take) {
      cam = t.cam;
      zoomTo(t.zoom ?? 1);
      const from = Date.now(),
        engine = scene!.getEngine(),
        people = () =>
          scene!.meshes.filter((m) => m.metadata?.role === "crew").length;
      // Software draws slowly: small until the end.
      engine.setSize(160, 90);
      const late = () => Date.now() - from;
      let drawn = 0;
      // One frame, drawn to its end: software falls behind without it.
      const draw = async () => {
        world.update(stateOf(t));
        tick(33);
        await engine.readPixels(0, 0, 1, 1);
        Object.assign(window, { __drawn: [++drawn, late(), people()] });
      };
      // Models and shaders arrive in real time.
      do {
        await draw();
        await new Promise((r) => setTimeout(r, 200));
      } while (
        late() < (t.settleMs ?? 9000) ||
        (people() < 2 && late() < 90_000)
      );
      for (let i = 0; i < 25; i++) await draw();
      engine.setSize(canvas.clientWidth, canvas.clientHeight);
      for (let i = 0; i < 2; i++) await draw();
      // The page is pictured later; what was drawn last must still be there.
      await new Promise((r) => setTimeout(r, 50));
      return [people(), late()];
    },
  };
  Object.assign(window, { __lamps: lamps, __ready: true });
}
main().catch((e) => {
  console.error(e);
  Object.assign(window, { __error: String(e?.stack ?? e) });
});
